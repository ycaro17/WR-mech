/**
 * Cena de teste da Etapa 2 (controles).
 *
 * Um marcador na arena responde a TODOS os controles, para você validar no
 * aparelho: joystick analógico (a velocidade segue a intensidade), botão de
 * ataque (anel), habilidades Q, W, E (prévia de mira ao arrastar, lançamento ao
 * soltar, cancelamento sobre o botão de cancelar) e teclado/mouse.
 *
 * Ainda não há combate: o ataque e as habilidades só desenham feedback.
 * O diagnóstico mostra movimento, latência e contagem de eventos.
 */

import { ARENA, PALETTE, SKILL_IDS, SKILL_LABELS } from '../config/balance.js';
import { BootScene } from './boot-scene.js';

const PLAYER_RADIUS = 20;
const STOP_DISTANCE = 10; // "ir até o mouse" para aqui
const RAMP_DISTANCE = 70; // e desacelera nesta faixa
const SKILL_RANGE = { skill1: 480, skill2: 420, skill3: 360 };
const SKILL_COLOR = { skill1: PALETTE.blue, skill2: PALETTE.purple, skill3: PALETTE.gold };
const CANCEL_COLOR = '#ff5d73';

const SIZES = [0.8, 1, 1.2, 1.4];
const OPACITIES = [0.5, 0.8, 1];

export function createInputTestScene(app) {
  return new InputTestScene(app);
}

class InputTestScene extends BootScene {
  constructor(app) {
    super(app);
    this.p = { x: ARENA.width / 2, y: ARENA.height / 2, px: ARENA.width / 2, py: ARENA.height / 2 };
    this.effects = [];
    this.params = null;
    this._paramsVersion = -1;
    this._mag = 0;
    this.lastText = 'Mova, ataque e lance habilidades';
  }

  enter(params) {
    super.enter(params);
    this.app.input.aimResolver = (id) => this._pointerAim(id);

    const opts = { signal: this._abort.signal };
    const el = this._el;
    const s = () => this.app.settings;
    if (el.btnHand) {
      el.btnHand.addEventListener(
        'click',
        () => {
          this.app.updateSettings({ handedness: s().handedness === 'left' ? 'right' : 'left' });
          this._refreshDiag(true);
        },
        opts,
      );
    }
    if (el.btnSize) {
      el.btnSize.addEventListener(
        'click',
        () => {
          const i = SIZES.findIndex((v) => Math.abs(v - s().controlsScale) < 1e-6);
          this.app.updateSettings({ controlsScale: SIZES[(i + 1) % SIZES.length] });
          this._refreshDiag(true);
        },
        opts,
      );
    }
    if (el.btnOpacity) {
      el.btnOpacity.addEventListener(
        'click',
        () => {
          const i = OPACITIES.findIndex((v) => Math.abs(v - s().controlsOpacity) < 1e-6);
          this.app.updateSettings({ controlsOpacity: OPACITIES[(i + 1) % OPACITIES.length] });
          this._refreshDiag(true);
        },
        opts,
      );
    }
  }

  exit() {
    this.app.input.aimResolver = null;
    super.exit();
  }

  /** Mira por teclado e mouse: do marcador até o ponteiro. */
  _pointerAim(id) {
    const input = this.app.input;
    if (!input.pointer.known) return null;
    const w = this.app.renderer.screenToWorld(input.pointer.x, input.pointer.y);
    const dx = w.x - this.p.x;
    const dy = w.y - this.p.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return null;
    return { dirX: dx / dist, dirY: dy / dist, power: Math.min(1, dist / SKILL_RANGE[id]) };
  }

  _onEvent(e) {
    const label = e.id ? SKILL_LABELS[e.id] : '';
    if (e.type === 'press' && e.id === 'attack') {
      this.effects.push({ kind: 'pulse', age: 0, life: 0.35 });
      this.lastText = 'Ataque';
    } else if (e.type === 'cast') {
      this.effects.push({
        kind: 'cast',
        id: e.id,
        x: this.p.x,
        y: this.p.y,
        dirX: e.dirX,
        dirY: e.dirY,
        len: Math.max(60, e.power * SKILL_RANGE[e.id]),
        age: 0,
        life: 0.45,
      });
      this.lastText = `${label} lançada${e.quick ? ' (rápida)' : ''}, mira ${Math.round(e.power * 100)}%`;
    } else if (e.type === 'cancel') {
      this.lastText = e.forced ? `${label} liberada` : `${label} cancelada`;
    }
  }

  update(dt) {
    const { app } = this;
    const input = app.input;
    if (app.settingsVersion !== this._paramsVersion) {
      this.params = app.params();
      this._paramsVersion = app.settingsVersion;
    }

    for (const e of input.poll()) this._onEvent(e);

    // Movimento: o vetor do joystick já traz a intensidade (0..1).
    let mx = input.move.x;
    let my = input.move.y;
    if (input.move.magnitude === 0 && input.moveToPointer && input.pointer.known) {
      const w = app.renderer.screenToWorld(input.pointer.x, input.pointer.y);
      const dx = w.x - this.p.x;
      const dy = w.y - this.p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > STOP_DISTANCE) {
        const k = Math.min(1, (dist - STOP_DISTANCE) / RAMP_DISTANCE);
        mx = (dx / dist) * k;
        my = (dy / dist) * k;
        input.setFacing(dx, dy);
      }
    }
    this._mag = Math.hypot(mx, my);

    const p = this.p;
    p.px = p.x;
    p.py = p.y;
    const speed = this.params.moveSpeed;
    const pad = PLAYER_RADIUS + 6;
    p.x = Math.min(ARENA.width - pad, Math.max(pad, p.x + mx * speed * dt));
    p.y = Math.min(ARENA.height - pad, Math.max(pad, p.y + my * speed * dt));

    for (const fx of this.effects) fx.age += dt;
    this.effects = this.effects.filter((fx) => fx.age < fx.life);
  }

  render(r, alpha) {
    const ctx = r.beginFrame();
    const input = this.app.input;
    const p = this.p;
    const x = p.px + (p.x - p.px) * alpha;
    const y = p.py + (p.y - p.py) * alpha;

    ctx.lineCap = 'round';

    // Prévia de mira das habilidades seguradas.
    for (const id of SKILL_IDS) {
      const aim = input.getAim(id);
      if (!aim.active) continue;
      const range = SKILL_RANGE[id];
      const len = Math.max(30, aim.power * range);
      const color = aim.cancelling ? CANCEL_COLOR : SKILL_COLOR[id];

      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, range, 0, Math.PI * 2);
      ctx.stroke();

      const ex = x + aim.dirX * len;
      const ey = y + aim.dirY * len;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(ex, ey, 28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.text;
      ctx.font = '700 22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(SKILL_LABELS[id], ex, ey + 1);
    }
    ctx.globalAlpha = 1;

    // Efeitos: pulso de ataque e rastro de habilidade lançada.
    for (const fx of this.effects) {
      const t = fx.age / fx.life;
      if (fx.kind === 'pulse') {
        ctx.globalAlpha = 0.8 * (1 - t);
        ctx.strokeStyle = PALETTE.gold;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(x, y, PLAYER_RADIUS + 10 + t * 50, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const head = fx.len * Math.min(1, t * 2.2);
        const tail = Math.max(0, head - fx.len * 0.45);
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = SKILL_COLOR[fx.id];
        ctx.lineWidth = 14 * (1 - t * 0.6);
        ctx.beginPath();
        ctx.moveTo(fx.x + fx.dirX * tail, fx.y + fx.dirY * tail);
        ctx.lineTo(fx.x + fx.dirX * head, fx.y + fx.dirY * head);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Ataque segurado: anel dourado contínuo.
    if (input.held.attack) {
      ctx.strokeStyle = PALETTE.gold;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_RADIUS + 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Marcador do personagem, com a direção de frente.
    ctx.fillStyle = PALETTE.blue;
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, PLAYER_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const f = input.facing;
    ctx.fillStyle = PALETTE.text;
    ctx.beginPath();
    ctx.moveTo(x + f.x * (PLAYER_RADIUS + 9), y + f.y * (PLAYER_RADIUS + 9));
    ctx.lineTo(x + f.x * (PLAYER_RADIUS - 2) - f.y * 7, y + f.y * (PLAYER_RADIUS - 2) + f.x * 7);
    ctx.lineTo(x + f.x * (PLAYER_RADIUS - 2) + f.y * 7, y + f.y * (PLAYER_RADIUS - 2) - f.x * 7);
    ctx.closePath();
    ctx.fill();

    // Barra de velocidade sob o marcador: mostra a intensidade analógica.
    const bw = 48;
    ctx.fillStyle = 'rgba(6, 8, 24, 0.7)';
    ctx.fillRect(x - bw / 2, y + PLAYER_RADIUS + 12, bw, 6);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(x - bw / 2, y + PLAYER_RADIUS + 12, bw * Math.min(1, this._mag), 6);

    // Último evento, no topo da arena.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 24px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = PALETTE.text;
    ctx.fillText(this.lastText, ARENA.width / 2, 44);

    r.endFrame();
    this._refreshDiag(false);
  }

  _refreshExtra() {
    const { app } = this;
    const input = app.input;
    const m = input.move;
    const lat = input.latency;
    const c = input.counts;
    const s = app.settings;
    this._set('move', `${m.magnitude.toFixed(2)} (x ${m.x.toFixed(2)}, y ${m.y.toFixed(2)})`);
    this._set(
      'latency',
      lat.samples
        ? `${lat.avg.toFixed(0)} ms (interna ${lat.internal.avg.toFixed(0)}, máx ${lat.internal.max.toFixed(0)})`
        : 'sem toques ainda',
    );
    this._set('events', `atq ${c.attack} Q ${c.skill1} W ${c.skill2} E ${c.skill3} canc ${c.cancel}`);
    this._set(
      'layout',
      `${s.handedness === 'left' ? 'canhoto' : 'destro'}, ${Math.round(s.controlsScale * 100)}%, opac. ${Math.round(s.controlsOpacity * 100)}%`,
    );
  }
}
