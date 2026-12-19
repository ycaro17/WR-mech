/**
 * Mundo de combate da Etapa 3: personagem, bonecos de treino, projéteis,
 * seleção de alvo e ataque básico. Lógica pura (sem tela nem DOM), então roda
 * igual nos testes e no jogo.
 *
 * A cada passo fixo, na ordem:
 *   1. bonecos renascem        4. movimento (travado no modo guiado)
 *   2. comandos de alvo        5. projéteis (dano ao chegar)
 *   3. ataque (máquina de estados)   6. números de dano
 */

import { ARENA } from '../config/balance.js';
import { createDummies, createPlayer, createProjectile } from '../entities/entities.js';
import { AttackSystem } from './attack.js';
import { distance } from './collision.js';
import { stepMovement } from './movement.js';
import { TargetSelector } from './targets.js';

const FLOATER_LIFE = 0.8;
const HIT_FLASH = 0.12;

export class CombatWorld {
  /**
   * @param {object} opts
   * @param {()=>object} opts.getParams Parâmetros resolvidos (resolveGameplayParams).
   * @param {object} [opts.arena]
   */
  constructor({ getParams, arena = ARENA }) {
    this.getParams = getParams;
    this.arena = arena;
    this.selector = new TargetSelector();
    this.attack = new AttackSystem({
      getTiming: () => this.getParams().attack,
      getMode: () => this.getParams().attackMode,
    });
    this.reset();
  }

  reset() {
    this.time = 0;
    this.player = createPlayer();
    this.dummies = createDummies();
    this.projectiles = [];
    this.floaters = [];
    this.stats = { damageDealt: 0, kills: 0 };
    this.resolved = { target: null, selected: null, outOfRange: false };
    this.selector.clear();
    this.attack.reset();
  }

  dummy(id) {
    return this.dummies.find((d) => d.id === id) || null;
  }

  /**
   * @param {number} dt Segundos (passo fixo).
   * @param {object} frame Entrada do passo:
   *   move {x,y,magnitude}, attackHeld, attackPressed,
   *   selectId (número|null), targetCycle, targetClear
   * @returns {object[]} eventos do passo
   */
  update(dt, frame) {
    const dtMs = dt * 1000;
    this.time += dtMs;
    const params = this.getParams();
    const events = [];
    const p = this.player;

    // 1. Bonecos mortos renascem; o brilho de dano some.
    for (const d of this.dummies) {
      if (!d.alive && this.time >= d.respawnAt) {
        d.alive = true;
        d.hp = d.maxHp;
        events.push({ type: 'dummy-respawned', t: this.time, id: d.id });
      }
      if (d.hitFlash > 0) d.hitFlash = Math.max(0, d.hitFlash - dt);
    }

    // 2. Comandos de seleção de alvo.
    if (frame.selectId != null) this.selector.select(frame.selectId, this.dummies);
    if (frame.targetCycle) this.selector.cycle(p, this.dummies);
    if (frame.targetClear) this.selector.clear();

    // 3. Ataque.
    this.resolved = this.selector.resolve(p, this.dummies, params.character.attackRange);
    const attackEvents = this.attack.update(dtMs, {
      moveMagnitude: frame.move.magnitude,
      held: frame.attackHeld,
      pressed: frame.attackPressed,
      resolved: this.resolved,
      isAlive: (id) => Boolean(this.dummy(id)?.alive),
    });
    for (const e of attackEvents) {
      events.push(e);
      if (e.type === 'attack-start') this._faceTarget(e.targetId);
      else if (e.type === 'attack-fired') this._fire(e, params, events);
    }
    if (this.attack.phase === 'windup') this._faceTarget(this.attack.targetId);

    // 4. Movimento.
    stepMovement(p, frame.move, params.moveSpeed, dt, {
      locked: this.attack.movementLocked,
      arena: this.arena,
      solids: this.dummies.filter((d) => d.alive),
    });
    if (this.attack.phase === 'windup') this._faceTarget(this.attack.targetId);

    // 5. Projéteis (perseguem o alvo; dano ao chegar).
    this._updateProjectiles(dt, events);

    // 6. Números de dano.
    for (const f of this.floaters) f.age += dt;
    this.floaters = this.floaters.filter((f) => f.age < FLOATER_LIFE);

    return events;
  }

  _faceTarget(id) {
    const d = this.dummy(id);
    if (!d) return;
    const dx = d.x - this.player.x;
    const dy = d.y - this.player.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      this.player.facingX = dx / len;
      this.player.facingY = dy / len;
    }
  }

  _fire(e, params, events) {
    const target = this.dummy(e.targetId);
    if (!target) return;
    const { character } = params;
    if (character.projectileSpeed == null) {
      this._damage(target, character.attackDamage, events); // corpo a corpo: instantâneo
    } else {
      this.projectiles.push(
        createProjectile({
          x: this.player.x,
          y: this.player.y,
          targetId: target.id,
          speed: character.projectileSpeed,
          damage: character.attackDamage,
        }),
      );
    }
  }

  _updateProjectiles(dt, events) {
    const alive = [];
    for (const pr of this.projectiles) {
      const target = this.dummy(pr.targetId);
      if (!target || !target.alive) {
        events.push({ type: 'projectile-fizzled', t: this.time, targetId: pr.targetId });
        continue;
      }
      pr.px = pr.x;
      pr.py = pr.y;
      const dist = distance(pr.x, pr.y, target.x, target.y);
      const step = pr.speed * dt;
      if (dist - target.radius <= step) {
        this._damage(target, pr.damage, events);
        continue;
      }
      pr.x += ((target.x - pr.x) / dist) * step;
      pr.y += ((target.y - pr.y) / dist) * step;
      alive.push(pr);
    }
    this.projectiles = alive;
  }

  _damage(target, amount, events) {
    target.hp = Math.max(0, target.hp - amount);
    target.hitFlash = HIT_FLASH;
    this.stats.damageDealt += amount;
    this.floaters.push({ x: target.x, y: target.y - target.radius, amount, age: 0 });
    events.push({ type: 'damage', t: this.time, targetId: target.id, amount, hp: target.hp });
    if (target.hp <= 0) {
      target.alive = false;
      target.respawnAt = this.time + this.getParams().respawnMs;
      this.stats.kills += 1;
      if (this.selector.selectedId === target.id) this.selector.clear();
      events.push({ type: 'dummy-died', t: this.time, id: target.id });
    }
  }
}
