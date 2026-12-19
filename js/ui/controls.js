/**
 * Controles de toque (joystick flutuante, ataque, habilidades, cancelar).
 *
 * Feitos em HTML/CSS com Pointer Events: o navegador faz o teste de toque e o
 * feedback visual usa só `transform`/`opacity` (composto pela GPU), sem pesar o
 * loop do jogo. Cada dedo é um `pointerId` com captura, então vários dedos
 * funcionam ao mesmo tempo e um dedo continua no seu controle mesmo ao deslizar
 * por cima de outro.
 *
 * Este módulo só traduz toques em chamadas ao `Input`. Posição, tamanho e lado
 * (destro/canhoto) vêm de `resolveControlsLayout`; nada aqui sabe qual lado é.
 */

import { CONTROLS, COMBAT, SKILL_IDS, SKILL_LABELS } from '../config/balance.js';
import { aimVector, analogStick } from '../core/input.js';
import { resolveControlsLayout } from './controls-layout.js';

const ICON_ATTACK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4 9 15"/><path d="m7 13 4 4"/><path d="m7 17-3 3"/></svg>';
const ICON_CANCEL =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

const ICON_TARGET =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';

const ARIA = {
  target: 'Alternar alvo (toque longo desmarca)',
  attack: 'Ataque básico',
  skill1: 'Habilidade Q',
  skill2: 'Habilidade W',
  skill3: 'Habilidade E',
  cancel: 'Cancelar habilidade',
};

export class TouchControls {
  /**
   * @param {object} opts
   * @param {HTMLElement} opts.container
   * @param {import('../core/input.js').Input} opts.input
   * @param {() => object} opts.getSettings Ajustes atuais (validados).
   */
  constructor({ container, input, getSettings, win = window, doc = document }) {
    this.container = container;
    this.input = input;
    this.getSettings = getSettings;
    this.win = win;
    this.doc = doc;

    this.el = {};
    this._layout = null;
    this._visible = false;
    this._stick = null; // { id, ox, oy, radius }
    this._buttons = new Map(); // pointerId -> { kind, id, el, cx, cy, maxDrag }
    this._aiming = 0;
    this._probe = null;
  }

  get visible() {
    return this._visible;
  }

  getLayout() {
    return this._layout;
  }

  mount() {
    const { doc, container } = this;
    container.replaceChildren();

    const make = (tag, cls, parent = container) => {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      parent.appendChild(node);
      return node;
    };

    // Zona do joystick (invisível) + dica de repouso + base flutuante.
    this.el.zone = make('div', 'ctl-zone');
    this.el.zone.dataset.control = 'joystick-zone';
    this.el.hint = make('div', 'ctl-hint');
    this.el.stick = make('div', 'ctl-stick');
    this.el.knob = make('div', 'ctl-knob', this.el.stick);

    // Botões.
    const button = (id, className = '') => {
      const outer = make('div', `ctl-btn ${className}`.trim());
      outer.dataset.control = id;
      outer.setAttribute('role', 'button');
      outer.setAttribute('aria-label', ARIA[id]);
      const face = make('div', 'ctl-face', outer);
      this.el[id] = outer;
      return { outer, face };
    };

    const attack = button('attack', 'ctl-attack');
    attack.face.innerHTML = ICON_ATTACK;

    for (const id of SKILL_IDS) {
      const { outer, face } = button(id, 'ctl-skill');
      face.textContent = SKILL_LABELS[id];
      make('div', 'ctl-aim-dot', outer);
    }

    const target = button('target', 'ctl-target');
    target.face.innerHTML = ICON_TARGET;

    const cancel = button('cancel', 'ctl-cancel');
    cancel.face.innerHTML = ICON_CANCEL;

    // Sonda para ler as áreas seguras (notch, barra de gestos) em pixels.
    this._probe = make('div', 'ctl-probe');

    this._bind();
    this.applyLayout();
  }

  /* ------------------------------ layout ------------------------------ */

  _readSafeInsets() {
    const cs = this.win.getComputedStyle(this._probe);
    const px = (v) => Number.parseFloat(v) || 0;
    return {
      top: px(cs.paddingTop),
      right: px(cs.paddingRight),
      bottom: px(cs.paddingBottom),
      left: px(cs.paddingLeft),
    };
  }

  /** Recalcula e aplica posição, tamanho e opacidade (tela ou ajustes mudaram). */
  applyLayout() {
    if (!this._probe) return;
    const rect = this.container.getBoundingClientRect();
    const width = rect.width || this.win.innerWidth;
    const height = rect.height || this.win.innerHeight;
    const settings = this.getSettings();
    const layout = resolveControlsLayout({ width, height, safe: this._readSafeInsets() }, settings);
    this._layout = layout;

    const { zone, joystick } = layout;
    Object.assign(this.el.zone.style, {
      left: `${zone.x}px`,
      top: `${zone.y}px`,
      width: `${zone.w}px`,
      height: `${zone.h}px`,
    });

    // Dica do joystick no ponto de repouso. A base real só aparece ao tocar.
    const effRadius = joystick.radius / (settings.joystickSensitivity || 1);
    this.container.style.setProperty('--ctl-opacity', String(joystick.opacity));
    Object.assign(this.el.hint.style, {
      width: `${joystick.radius * 2}px`,
      height: `${joystick.radius * 2}px`,
      transform: `translate3d(${joystick.restX - joystick.radius}px, ${joystick.restY - joystick.radius}px, 0)`,
    });
    this._restRadius = effRadius;

    for (const [id, c] of Object.entries(layout.controls)) {
      const node = this.el[id];
      Object.assign(node.style, {
        left: `${c.cx - c.size / 2}px`,
        top: `${c.cy - c.size / 2}px`,
        width: `${c.size}px`,
        height: `${c.size}px`,
        fontSize: `${Math.round(c.size * 0.4)}px`,
      });
      node.style.setProperty('--ctl-opacity', String(c.opacity));
    }
  }

  setVisible(visible) {
    if (visible === this._visible) return;
    if (!visible) this.releaseAll();
    this._visible = visible;
    this.container.hidden = !visible;
    if (visible) this.applyLayout();
  }

  /* ------------------------------ eventos ----------------------------- */

  _bind() {
    const zone = this.el.zone;
    zone.addEventListener('pointerdown', (e) => this._stickDown(e));
    zone.addEventListener('pointermove', (e) => this._stickMove(e));
    zone.addEventListener('pointerup', (e) => this._stickEnd(e));
    zone.addEventListener('pointercancel', (e) => this._stickEnd(e));
    zone.addEventListener('lostpointercapture', (e) => this._stickEnd(e));

    const hook = (node, onDown) => {
      node.addEventListener('pointerdown', onDown);
      node.addEventListener('pointermove', (e) => this._buttonMove(e));
      node.addEventListener('pointerup', (e) => this._buttonEnd(e, false));
      node.addEventListener('pointercancel', (e) => this._buttonEnd(e, true));
      node.addEventListener('lostpointercapture', (e) => this._buttonEnd(e, true));
    };
    hook(this.el.attack, (e) => this._attackDown(e));
    hook(this.el.target, (e) => this._targetDown(e));
    for (const id of SKILL_IDS) hook(this.el[id], (e) => this._skillDown(id, e));
  }

  _vibrate() {
    if (this.getSettings().vibration && typeof navigator.vibrate === 'function') navigator.vibrate(8);
  }

  _capture(node, e) {
    e.preventDefault();
    try {
      node.setPointerCapture(e.pointerId);
    } catch {
      /* sem captura o toque ainda funciona dentro do elemento */
    }
  }

  /* ----------------------------- joystick ----------------------------- */

  _stickDown(e) {
    if (this._stick) return;
    this._capture(this.el.zone, e);
    const s = this.getSettings();
    const radius = this._layout.joystick.radius / (s.joystickSensitivity || 1);
    this._stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, radius };
    const st = this.el.stick.style;
    st.width = `${radius * 2}px`;
    st.height = `${radius * 2}px`;
    this.el.stick.classList.add('active');
    this.el.hint.classList.add('hidden');
    this._placeStick(0, 0);
    this.input.setStick(0, 0, e.timeStamp);
  }

  _stickMove(e) {
    const st = this._stick;
    if (!st || e.pointerId !== st.id) return;
    const J = CONTROLS.joystick;
    let dx = e.clientX - st.ox;
    let dy = e.clientY - st.oy;
    let res = analogStick(dx, dy, st.radius, J);

    // A base acompanha o dedo quando ele passa do raio: o polegar nunca
    // "foge" da base e a direção continua natural.
    if (J.follow && res.overflow > 0) {
      const dist = Math.hypot(dx, dy);
      st.ox += (dx / dist) * res.overflow;
      st.oy += (dy / dist) * res.overflow;
      dx = e.clientX - st.ox;
      dy = e.clientY - st.oy;
      res = analogStick(dx, dy, st.radius, J);
    }

    const dist = Math.hypot(dx, dy);
    const shown = Math.min(dist, st.radius);
    this._placeStick(dist ? (dx / dist) * shown : 0, dist ? (dy / dist) * shown : 0);
    this.input.setStick(res.x, res.y, e.timeStamp);
  }

  _stickEnd(e) {
    const st = this._stick;
    if (!st || e.pointerId !== st.id) return;
    this._stick = null;
    this.input.setStick(0, 0, e.timeStamp);
    this.el.stick.classList.remove('active');
    this.el.hint.classList.remove('hidden');
  }

  _placeStick(knobX, knobY) {
    const st = this._stick;
    this.el.stick.style.transform = `translate3d(${st.ox - st.radius}px, ${st.oy - st.radius}px, 0)`;
    this.el.knob.style.transform = `translate3d(${knobX}px, ${knobY}px, 0)`;
  }

  /* ------------------------------ botões ------------------------------ */

  _attackDown(e) {
    if (this.input.held.attack) return;
    this._capture(this.el.attack, e);
    this._buttons.set(e.pointerId, { kind: 'attack', id: 'attack', el: this.el.attack });
    this.el.attack.classList.add('pressed');
    this._vibrate();
    this.input.press('attack', e.timeStamp);
  }

  /** Toque alterna o alvo; toque longo desmarca. */
  _targetDown(e) {
    const node = this.el.target;
    this._capture(node, e);
    const b = { kind: 'target', id: 'target', el: node, long: false, timer: null };
    b.timer = setTimeout(() => {
      b.long = true;
      b.timer = null;
      this.input.targetClear();
      node.classList.add('long');
      if (this.getSettings().vibration && typeof navigator.vibrate === 'function') navigator.vibrate(20);
    }, COMBAT.targetLongPressMs);
    this._buttons.set(e.pointerId, b);
    node.classList.add('pressed');
    this._vibrate();
  }

  /** Mostra no botão Alvo se há alvo mantido e se ele está fora de alcance. */
  setTargetState({ selected = false, outOfRange = false } = {}) {
    if (!this.el.target) return;
    this.el.target.classList.toggle('selected', selected);
    this.el.target.classList.toggle('warn', selected && outOfRange);
  }

  _skillDown(id, e) {
    if (this.input.held[id]) return;
    const node = this.el[id];
    this._capture(node, e);
    const r = node.getBoundingClientRect();
    this._buttons.set(e.pointerId, {
      kind: 'skill',
      id,
      el: node,
      cx: r.left + r.width / 2,
      cy: r.top + r.height / 2,
      maxDrag: this._layout.aim.maxDrag,
      aiming: false,
    });
    node.classList.add('pressed');
    this._vibrate();
    this.input.skillDown(id, e.timeStamp, 'touch');
  }

  _overCancel(x, y) {
    const c = this._layout.controls.cancel;
    return Math.hypot(x - c.cx, y - c.cy) <= c.hitRadius;
  }

  _buttonMove(e) {
    const b = this._buttons.get(e.pointerId);
    if (!b || b.kind !== 'skill') return;
    const s = this.getSettings();
    const a = aimVector(e.clientX - b.cx, e.clientY - b.cy, b.maxDrag, {
      sensitivity: s.aimSensitivity || 1,
      tapDragPx: this._layout.aim.tapDragPx,
    });
    const active = !a.isTap;
    const cancelling = active && this._overCancel(e.clientX, e.clientY);
    this.input.skillAim(b.id, a.dirX, a.dirY, a.power, { active, cancelling });

    if (active !== b.aiming) {
      b.aiming = active;
      this._aiming += active ? 1 : -1;
      b.el.classList.toggle('aiming', active);
      this.el.cancel.classList.toggle('show', this._aiming > 0);
    }
    const dot = b.el.querySelector('.ctl-aim-dot');
    if (dot) {
      const reach = a.power * b.maxDrag;
      dot.style.transform = active
        ? `translate3d(${a.dirX * reach}px, ${a.dirY * reach}px, 0)`
        : 'translate3d(0, 0, 0)';
    }
    this.el.cancel.classList.toggle('hot', cancelling);
  }

  _buttonEnd(e, cancelled) {
    const b = this._buttons.get(e.pointerId);
    if (!b) return;
    this._buttons.delete(e.pointerId);
    b.el.classList.remove('pressed', 'aiming', 'long');
    if (b.kind === 'target') {
      if (b.timer) clearTimeout(b.timer);
      if (!cancelled && !b.long) this.input.targetCycle(e.timeStamp);
      return;
    }
    if (b.kind === 'attack') {
      this.input.release('attack', e.timeStamp, cancelled);
      return;
    }
    if (b.aiming) this._aiming = Math.max(0, this._aiming - 1);
    this.el.cancel.classList.toggle('show', this._aiming > 0);
    this.el.cancel.classList.remove('hot');
    const dot = b.el.querySelector('.ctl-aim-dot');
    if (dot) dot.style.transform = 'translate3d(0, 0, 0)';
    // O sistema roubou o toque (pointercancel): cancela, nunca lança.
    if (cancelled) this.input.skillCancel(b.id, e.timeStamp, true);
    else this.input.skillUp(b.id, e.timeStamp);
  }

  /* ------------------------------ geral ------------------------------- */

  /** Solta todos os toques (pausa, troca de aba, ocultar controles). */
  releaseAll() {
    this._stick = null;
    for (const b of this._buttons.values()) if (b.timer) clearTimeout(b.timer);
    this._buttons.clear();
    this._aiming = 0;
    if (!this.el.stick) return;
    this.el.stick.classList.remove('active');
    this.el.hint.classList.remove('hidden');
    for (const id of ['attack', 'target', ...SKILL_IDS]) this.el[id].classList.remove('pressed', 'aiming', 'long');
    this.el.cancel.classList.remove('show', 'hot');
    for (const dot of this.container.querySelectorAll('.ctl-aim-dot')) {
      dot.style.transform = 'translate3d(0, 0, 0)';
    }
    this.input.releaseAll();
  }
}
