/**
 * Cena de teste da Etapa 3 (combate base).
 *
 * Personagem com ataque básico em fases (wind-up, ponto de dano, backswing) e
 * 3 bonecos de treino. A lógica mora em js/systems/ (CombatWorld); esta cena só
 * liga a entrada ao mundo e desenha:
 *   - anel de alcance, anel do alvo (automático ou mantido) e barra de vida;
 *   - barra do ataque sob o personagem: wind-up (dourado), backswing (roxo) e o
 *     ponto de dano marcado, para você VER o seu timing de kite;
 *   - projéteis, números de dano e um aviso do último resultado
 *     (ataque cancelado, recuperação cancelada, fora de alcance...).
 */

import { ARENA, ATTACK_MODES, CHARACTERS, PALETTE, SKILL_LABELS } from '../config/balance.js';
import { drawAimPreviews, drawCastEffects, makeCastEffect } from '../render/skill-fx.js';
import { CombatWorld } from '../systems/combat.js';
import { distance } from '../systems/collision.js';
import { InputTestScene } from './input-test-scene.js';

const PLAYER_RADIUS = 20;
const STOP_DISTANCE = 10;
const RAMP_DISTANCE = 70;
const CLICK_PAD = 12; // folga para clicar num boneco com o mouse
const RED = '#ff5d73';
const ORANGE = '#ffb14a';

const WINDUPS = [null, 120, 240, 360, 480];
const BACKSWINGS = [null, 200, 360, 520];
const PHASE_LABEL = { idle: 'livre', windup: 'preparando', backswing: 'recuperando' };
const BLOCKED_LABEL = {
  moving: 'solte o joystick para atacar',
  'out-of-range': 'fora de alcance',
  'no-target': 'sem alvo',
};
const BANNER_TEXT = {
  moving: 'Solte o joystick para começar o ataque',
  'out-of-range': 'Alvo fora de alcance',
  'no-target': 'Nenhum alvo ao alcance',
};

export function createCombatTestScene(app) {
  return new CombatTestScene(app);
}

class CombatTestScene extends InputTestScene {
  constructor(app) {
    super(app);
    this.world = new CombatWorld({ getParams: () => this._syncParams() });
    this.p = this.world.player; // a cena de controles usa `this.p` (mira por teclado)
    this.banner = { text: 'Segure o ataque. Ande depois do disparo.', color: PALETTE.text, age: 0, life: 4, prio: 0 };
    this._targetShown = null;
  }

  enter(params) {
    super.enter(params);
    const q = (id) => document.getElementById(id);
    Object.assign(this._el, {
      atk: q('d-atk'),
      target: q('d-target'),
      shots: q('d-shots'),
      backs: q('d-backs'),
      btnHero: q('btn-hero'),
      btnWindup: q('btn-windup'),
      btnBack: q('btn-backswing'),
      btnZero: q('btn-zero'),
    });
    const opts = { signal: this._abort.signal };
    const s = () => this.app.settings;
    const cycle = (list, current) => list[(list.findIndex((v) => v === current) + 1) % list.length];

    this._el.btnHero?.addEventListener(
      'click',
      () => {
        const ids = Object.keys(CHARACTERS);
        this.app.updateSettings({ character: ids[(ids.indexOf(s().character) + 1) % ids.length] });
        this._refreshDiag(true);
      },
      opts,
    );
    this._el.btnWindup?.addEventListener(
      'click',
      () => {
        this.app.updateSettings({ windupOverrideMs: cycle(WINDUPS, s().windupOverrideMs) });
        this._refreshDiag(true);
      },
      opts,
    );
    this._el.btnBack?.addEventListener(
      'click',
      () => {
        this.app.updateSettings({ backswingOverrideMs: cycle(BACKSWINGS, s().backswingOverrideMs) });
        this._refreshDiag(true);
      },
      opts,
    );
    this._el.btnZero?.addEventListener(
      'click',
      () => {
        this.world.reset();
        this.p = this.world.player;
        this.effects = [];
        this._say('Treino reiniciado', PALETTE.text, 0, 1.5);
        this._refreshDiag(true);
      },
      opts,
    );
  }

  /** Parâmetros resolvidos, recalculados só quando os ajustes mudam. */
  _syncParams() {
    if (this.app.settingsVersion !== this._paramsVersion || !this.params) {
      this.params = this.app.params();
      this._paramsVersion = this.app.settingsVersion;
    }
    return this.params;
  }

  _say(text, color, prio = 1, life = 1.1) {
    const b = this.banner;
    if (b.age < b.life && prio < b.prio) return; // não atropela um aviso mais importante
    this.banner = { text, color, age: 0, life, prio };
  }

  _moveVector() {
    const { app } = this;
    const input = app.input;
    let { x, y, magnitude } = input.move;
    if (magnitude === 0 && input.moveToPointer && input.pointer.known) {
      const w = app.renderer.screenToWorld(input.pointer.x, input.pointer.y);
      const dx = w.x - this.p.x;
      const dy = w.y - this.p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > STOP_DISTANCE) {
        const k = Math.min(1, (dist - STOP_DISTANCE) / RAMP_DISTANCE);
        x = (dx / dist) * k;
        y = (dy / dist) * k;
        magnitude = k;
        input.setFacing(dx, dy);
      }
    }
    return { x, y, magnitude };
  }

  update(dt) {
    const { app } = this;
    const input = app.input;
    const world = this.world;
    this._syncParams();

    const frame = { attackPressed: false, targetCycle: false, targetClear: false, selectId: null };
    for (const e of input.poll()) {
      if (e.type === 'press' && e.id === 'attack') frame.attackPressed = true;
      else if (e.type === 'target-cycle') frame.targetCycle = true;
      else if (e.type === 'target-clear') frame.targetClear = true;
      else if (e.type === 'pointer-down') {
        const w = app.renderer.screenToWorld(e.x, e.y);
        const hit = world.dummies.find((d) => d.alive && distance(w.x, w.y, d.x, d.y) <= d.radius + CLICK_PAD);
        if (hit) frame.selectId = hit.id;
      } else if (e.type === 'cast') {
        this.effects.push(makeCastEffect(e, this.p.x, this.p.y));
        this._say(`${SKILL_LABELS[e.id]} lançada${e.quick ? ' (rápida)' : ''}`, PALETTE.purple, 1);
      } else if (e.type === 'cancel') {
        this._say(e.forced ? 'Entrada liberada' : `${SKILL_LABELS[e.id]} cancelada`, ORANGE, 1);
      }
    }

    const move = this._moveVector();
    this._mag = move.magnitude;
    frame.move = move;
    frame.attackHeld = input.held.attack;

    for (const e of world.update(dt, frame)) this._onCombatEvent(e);

    // Mostra no botão Alvo se há alvo mantido e se ele está fora de alcance.
    const shown = `${world.selector.locked}|${world.resolved.outOfRange}`;
    if (shown !== this._targetShown && app.controls) {
      this._targetShown = shown;
      app.controls.setTargetState({ selected: world.selector.locked, outOfRange: world.resolved.outOfRange });
    }

    this.banner.age += dt;
    for (const fx of this.effects) fx.age += dt;
    this.effects = this.effects.filter((fx) => fx.age < fx.life);
  }

  _onCombatEvent(e) {
    switch (e.type) {
      case 'attack-fired':
        this._say(e.wasBuffered ? 'Ataque (movimento guardado)' : 'Ataque!', PALETTE.gold, 1, 0.6);
        break;
      case 'attack-cancelled':
        this._say(
          e.reason === 'move' ? 'Ataque cancelado: você andou antes do dano' : 'Ataque cancelado: alvo perdido',
          RED,
          3,
          1.4,
        );
        break;
      case 'backswing-cancelled':
        this._say(`Recuperação cancelada (faltavam ${Math.round(e.remainingMs)} ms)`, PALETTE.blue, 2, 1.1);
        break;
      case 'backswing-completed':
        this._say('Parado na recuperação: tempo perdido', '#9aa3d6', 0, 0.9);
        break;
      case 'attack-blocked':
        this._say(BANNER_TEXT[e.reason], ORANGE, 2, 1.2);
        break;
      case 'dummy-died':
        this._say(`Boneco ${e.id} derrotado`, PALETTE.gold, 2, 1.2);
        break;
      default:
    }
  }

  render(r, alpha) {
    const ctx = r.beginFrame();
    const { world } = this;
    const input = this.app.input;
    const p = world.player;
    const params = this._syncParams();
    const x = p.px + (p.x - p.px) * alpha;
    const y = p.py + (p.y - p.py) * alpha;
    ctx.lineCap = 'round';

    // Alcance do ataque.
    const held = input.held.attack;
    ctx.strokeStyle = world.resolved.outOfRange ? RED : PALETTE.gold;
    ctx.globalAlpha = held ? 0.4 : 0.13;
    ctx.lineWidth = held ? 3 : 2;
    ctx.beginPath();
    ctx.arc(x, y, params.character.attackRange, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;

    for (const d of world.dummies) this._drawDummy(ctx, d);

    drawAimPreviews(ctx, input, x, y);
    drawCastEffects(ctx, this.effects);

    // Projéteis.
    for (const pr of world.projectiles) {
      const px = pr.px + (pr.x - pr.px) * alpha;
      const py = pr.py + (pr.y - pr.py) * alpha;
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = PALETTE.gold;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(pr.px, pr.py);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.gold;
      ctx.beginPath();
      ctx.arc(px, py, pr.radius + 2, 0, Math.PI * 2);
      ctx.fill();
    }

    this._drawPlayer(ctx, x, y);
    this._drawAttackBar(ctx, x, y);

    // Números de dano.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 22px system-ui, sans-serif';
    for (const f of world.floaters) {
      ctx.globalAlpha = Math.max(0, 1 - f.age / 0.8);
      ctx.fillStyle = PALETTE.gold;
      ctx.fillText(`-${f.amount}`, f.x, f.y - 14 - f.age * 46);
    }
    ctx.globalAlpha = 1;

    // Aviso do último resultado, no topo da arena.
    const b = this.banner;
    ctx.globalAlpha = Math.max(0, Math.min(1, (b.life - b.age) * 3));
    ctx.fillStyle = b.color;
    ctx.font = '700 26px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(b.text, ARENA.width / 2, 44);
    ctx.globalAlpha = 1;

    r.endFrame();
    this._refreshDiag(false);
  }

  _drawDummy(ctx, d) {
    const { world } = this;
    if (!d.alive) {
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = PALETTE.text;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      return;
    }
    const selected = world.selector.selectedId === d.id;
    const willBeHit = world.resolved.target && world.resolved.target.id === d.id;

    if (selected) {
      const away = world.resolved.outOfRange;
      ctx.strokeStyle = away ? RED : PALETTE.blue;
      ctx.lineWidth = 4;
      if (away) ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.radius + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (willBeHit) {
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = PALETTE.gold;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.radius + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = d.hitFlash > 0 ? '#e9ecff' : '#2b2f73';
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PALETTE.text;
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(d.id), d.x, d.y + 1);

    // Barra de vida.
    const w = 64;
    const ratio = d.hp / d.maxHp;
    const bx = d.x - w / 2;
    const by = d.y - d.radius - 18;
    ctx.fillStyle = 'rgba(6, 8, 24, 0.8)';
    ctx.fillRect(bx - 2, by - 2, w + 4, 10);
    ctx.fillStyle = ratio > 0.5 ? PALETTE.blue : ratio > 0.25 ? PALETTE.gold : RED;
    ctx.fillRect(bx, by, w * ratio, 6);
  }

  _drawPlayer(ctx, x, y) {
    const { world } = this;
    const p = world.player;
    if (world.attack.movementLocked) {
      ctx.strokeStyle = PALETTE.text; // guiado: parado durante o wind-up
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_RADIUS + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = PALETTE.blue;
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, PLAYER_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const fx = p.facingX;
    const fy = p.facingY;
    ctx.fillStyle = PALETTE.text;
    ctx.beginPath();
    ctx.moveTo(x + fx * (PLAYER_RADIUS + 9), y + fy * (PLAYER_RADIUS + 9));
    ctx.lineTo(x + fx * (PLAYER_RADIUS - 2) - fy * 7, y + fy * (PLAYER_RADIUS - 2) + fx * 7);
    ctx.lineTo(x + fx * (PLAYER_RADIUS - 2) + fy * 7, y + fy * (PLAYER_RADIUS - 2) - fx * 7);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Barra do ataque: wind-up (dourado) e backswing (roxo), com o ponto de dano
   * marcado. Enche enquanto o ciclo corre, mesmo se você cancelar a
   * recuperação andando: o próximo ataque só fica pronto quando ela enche.
   */
  _drawAttackBar(ctx, x, y) {
    const a = this.world.attack;
    const timing = a.timing.cycleMs > 0 ? a.timing : this.params.attack;
    const W = 120;
    const H = 9;
    const bx = x - W / 2;
    const by = y + PLAYER_RADIUS + 20;
    const wf = timing.windupMs / timing.cycleMs;
    const prog = a.cycleProgress;

    ctx.fillStyle = 'rgba(6, 8, 24, 0.8)';
    ctx.fillRect(bx - 2, by - 2, W + 4, H + 4);
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(bx, by, W * wf, H);
    ctx.fillStyle = PALETTE.purple;
    ctx.fillRect(bx + W * wf, by, W * (1 - wf), H);
    ctx.globalAlpha = 1;

    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(bx, by, W * Math.min(prog, wf), H);
    if (prog > wf) {
      ctx.fillStyle = PALETTE.purple;
      ctx.fillRect(bx + W * wf, by, W * (prog - wf), H);
    }

    ctx.fillStyle = PALETTE.text; // ponto de dano
    ctx.fillRect(bx + W * wf - 1, by - 4, 2, H + 8);

    const ready = a.phase === 'idle' && prog >= 1;
    ctx.strokeStyle = ready ? PALETTE.gold : 'rgba(233, 236, 255, 0.35)';
    ctx.lineWidth = ready ? 2 : 1;
    ctx.strokeRect(bx - 2, by - 2, W + 4, H + 4);

    ctx.fillStyle = '#9aa3d6';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.params.attackMode === 'guided' ? 'B' : 'A', bx + W + 8, by + H / 2);
  }

  _refreshExtra() {
    super._refreshExtra();
    const { world } = this;
    const a = world.attack;
    const st = a.stats;
    const sel = world.selector;

    const blocked = a.blocked ? ` (${BLOCKED_LABEL[a.blocked]})` : '';
    this._set('atk', `${PHASE_LABEL[a.phase]}, recarga ${Math.round(a.cooldownRemainingMs)} ms${blocked}`);
    let target;
    if (sel.locked) {
      target = `#${sel.selectedId} mantido${world.resolved.outOfRange ? ', fora de alcance' : ''}`;
    } else if (world.resolved.target) {
      target = `automático (#${world.resolved.target.id})`;
    } else {
      target = 'automático (nenhum ao alcance)';
    }
    this._set('target', target);
    this._set('shots', `${st.fired} disparados, ${st.cancelled} cancelados`);
    this._set(
      'backs',
      `${st.backswingCancelled} canceladas, ${st.backswingCompleted} paradas, ocioso ${(st.idleMs / 1000).toFixed(1)} s`,
    );
    const mode = ATTACK_MODES[this.app.settings.attackMode];
    this._set('mode', mode.label);
  }
}
