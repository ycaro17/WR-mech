/**
 * Sistema de entrada.
 *
 * Esta camada NÃO conhece a tela, o DOM dos controles nem o lado (destro ou
 * canhoto). Toque e teclado/mouse entregam as mesmas coisas:
 *
 *   input.move      vetor de movimento; o comprimento é a intensidade (0..1)
 *   input.facing    última direção de movimento (usada em lançamento rápido)
 *   input.held      botões segurados (attack, skill1..3)
 *   input.getAim(id) mira ao vivo de cada habilidade
 *   input.poll()    eventos desde o último passo de lógica
 *
 * Fluxo: os controles (toque, teclado, mouse) escrevem aqui no momento do
 * evento. A lógica do jogo lê tudo a cada passo fixo com `poll()`. A fila
 * garante que um toque mais curto que um quadro nunca se perde, e cada
 * evento carrega seu horário para medir a latência real.
 *
 * Eventos (todos com `t`, o horário do evento em ms):
 *   { type: 'press' | 'release', id: 'attack' }
 *   { type: 'skill-down', id, source }
 *   { type: 'cast', id, dirX, dirY, power, quick, source }
 *   { type: 'cancel', id, forced? }
 *   { type: 'target-cycle' } alternar alvo      { type: 'target-clear' } desmarcar alvo
 *   { type: 'pointer-down', x, y } clique do mouse (pixels CSS), para selecionar alvos
 */

import { BUTTON_IDS, CONTROLS, KEYMAP, SKILL_IDS } from '../config/balance.js';

const LATENCY_WINDOW = 120;

/**
 * Joystick analógico.
 *
 * Recebe o deslocamento do dedo em relação à origem e devolve um vetor cujo
 * comprimento cresce de forma PROGRESSIVA com o deslocamento:
 *   1. zona morta radial (sem efeito até `deadzone` do raio);
 *   2. o restante é reescalado para 0..1 (sem "degrau" ao sair da zona morta);
 *   3. curva de potência (`curve`): perto do centro o controle é fino, e a
 *      velocidade máxima só é atingida com o deslocamento completo.
 * A direção é a do dedo, sem encaixar em 4 ou 8 direções, e a intensidade só
 * depende da distância. Por isso as diagonais saem naturais: um deslocamento
 * a 45° tem a mesma intensidade de um reto de mesma distância.
 *
 * @returns {{x:number,y:number,magnitude:number,raw:number,overflow:number}}
 *   raw = deslocamento físico (0..1); overflow = pixels além do raio.
 */
export function analogStick(dx, dy, radius, { deadzone = 0.12, curve = 1.6 } = {}) {
  const dist = Math.hypot(dx, dy);
  if (!(radius > 0) || dist === 0) return { x: 0, y: 0, magnitude: 0, raw: 0, overflow: 0 };
  const raw = Math.min(1, dist / radius);
  const overflow = Math.max(0, dist - radius);
  let magnitude = 0;
  if (raw > deadzone) {
    const t = (raw - deadzone) / (1 - deadzone);
    magnitude = Math.pow(t, curve);
  }
  return { x: (dx / dist) * magnitude, y: (dy / dist) * magnitude, magnitude, raw, overflow };
}

/**
 * Mira por arrasto: vetor do centro do botão até o dedo.
 *  - direção: normalizada;
 *  - power: 0..1 (distância * sensibilidade / arraste máximo);
 *  - isTap: arraste menor que `tapDragPx` => lançamento rápido.
 */
export function aimVector(dx, dy, maxDrag, { sensitivity = 1, tapDragPx = CONTROLS.aim.tapDragPx } = {}) {
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { dirX: 0, dirY: 0, power: 0, isTap: true };
  return {
    dirX: dx / dist,
    dirY: dy / dist,
    power: Math.min(1, (dist * sensitivity) / Math.max(1, maxDrag)),
    isTap: dist < tapDragPx,
  };
}

function emptyAim() {
  return { active: false, dirX: 0, dirY: 0, power: 0, cancelling: false, source: null };
}

export class Input {
  /** @param {{now?:()=>number}} [opts] Fonte de tempo (ms); padrão performance.now. */
  constructor({ now = () => performance.now() } = {}) {
    this._now = now;

    this.stick = { x: 0, y: 0 }; // analógico de toque
    this._keys = new Set(); // ações de movimento por teclado
    this.move = { x: 0, y: 0, magnitude: 0 };
    this.facing = { x: 1, y: 0 };

    this.held = {};
    for (const id of BUTTON_IDS) this.held[id] = false;
    this.aims = {};
    for (const id of SKILL_IDS) this.aims[id] = emptyAim();

    // Mouse (pixels CSS) e movimento "ir até o ponteiro" (botão direito).
    this.pointer = { x: 0, y: 0, known: false };
    this.moveToPointer = false;
    /** Definido pela cena: (id) => { dirX, dirY, power } a partir do mouse. */
    this.aimResolver = null;

    this.counts = { attack: 0, skill1: 0, skill2: 0, skill3: 0, cancel: 0 };
    this.lastEvent = null;

    this._queue = [];
    this._moveStamp = null; // horário do evento de movimento (do navegador)
    this._moveRecv = null; // quando ele chegou aqui
    this._samples = [];
    this._internal = [];
    /**
     * total: do horário original do toque até o passo de lógica que o usa.
     * internal: da chegada do evento ao jogo até esse passo (a parte que o jogo controla).
     */
    this.latency = {
      last: 0,
      avg: 0,
      max: 0,
      samples: 0,
      internal: { last: 0, avg: 0, max: 0 },
    };

    this._actionByCode = new Map();
    for (const [action, codes] of Object.entries(KEYMAP)) {
      for (const code of codes) this._actionByCode.set(code, action);
    }
  }

  /* ---------------------------- movimento ---------------------------- */

  /** Joystick analógico (vetor com comprimento 0..1). */
  setStick(x, y, t = this._now()) {
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.stick.x = x;
    this.stick.y = y;
    this._recomputeMove(t);
  }

  /** Atualiza a direção de frente sem mexer no movimento (ex.: ir até o mouse). */
  setFacing(x, y) {
    const len = Math.hypot(x, y);
    if (len > 0) {
      this.facing.x = x / len;
      this.facing.y = y / len;
    }
  }

  _keyboardVector() {
    const k = this._keys;
    const dx = (k.has('moveRight') ? 1 : 0) - (k.has('moveLeft') ? 1 : 0);
    const dy = (k.has('moveDown') ? 1 : 0) - (k.has('moveUp') ? 1 : 0);
    if (dx === 0 && dy === 0) return { x: 0, y: 0 };
    const len = Math.hypot(dx, dy); // diagonal normalizada: não anda mais rápido
    return { x: dx / len, y: dy / len };
  }

  _recomputeMove(t) {
    const stickLen = Math.hypot(this.stick.x, this.stick.y);
    const v = stickLen > 0 ? this.stick : this._keyboardVector();
    const mag = Math.hypot(v.x, v.y);
    const changed = v.x !== this.move.x || v.y !== this.move.y;
    this.move.x = v.x;
    this.move.y = v.y;
    this.move.magnitude = mag;
    if (mag > 0) {
      this.facing.x = v.x / mag;
      this.facing.y = v.y / mag;
    }
    if (changed) {
      this._moveStamp = t;
      this._moveRecv = this._now();
    }
  }

  /* ------------------------------ ataque ----------------------------- */

  press(id, t = this._now()) {
    if (this.held[id]) return false;
    this.held[id] = true;
    this._push({ type: 'press', id, t });
    return true;
  }

  release(id, t = this._now(), forced = false) {
    if (!this.held[id]) return false;
    this.held[id] = false;
    this._push({ type: 'release', id, t, forced });
    return true;
  }

  /* ---------------------------- habilidades -------------------------- */

  /** @param {'touch'|'keyboard'} source */
  skillDown(id, t = this._now(), source = 'touch') {
    if (this.held[id]) return false;
    this.held[id] = true;
    this.aims[id] = { ...emptyAim(), source };
    this._push({ type: 'skill-down', id, t, source });
    return true;
  }

  /** Atualiza a mira ao vivo (arraste por toque). */
  skillAim(id, dirX, dirY, power, { active = true, cancelling = false } = {}) {
    if (!this.held[id]) return;
    Object.assign(this.aims[id], { active, dirX, dirY, power, cancelling });
  }

  /** Soltou o botão: lança (ou cancela, se soltou sobre o botão cancelar). */
  skillUp(id, t = this._now()) {
    if (!this.held[id]) return null;
    const aim = this.aims[id];
    this.held[id] = false;
    this.aims[id] = emptyAim();

    let event;
    if (aim.cancelling) {
      event = { type: 'cancel', id, t, forced: false };
    } else {
      let dirX = aim.dirX;
      let dirY = aim.dirY;
      let power = aim.power;
      let quick = false;
      if (aim.source === 'keyboard') {
        const r = this.aimResolver ? this.aimResolver(id) : null;
        if (r && (r.dirX || r.dirY)) ({ dirX, dirY, power } = r);
        else quick = true;
      } else if (!aim.active) {
        quick = true;
      }
      if (quick) {
        dirX = this.facing.x;
        dirY = this.facing.y;
        power = 1;
      }
      event = { type: 'cast', id, t, dirX, dirY, power, quick, source: aim.source };
    }
    this._push(event);
    return event;
  }

  /** Cancela a habilidade segurada (Esc, botão direito, sistema). */
  skillCancel(id, t = this._now(), forced = false) {
    if (!this.held[id]) return false;
    this.held[id] = false;
    this.aims[id] = emptyAim();
    this._push({ type: 'cancel', id, t, forced });
    return true;
  }

  cancelAllSkills(t = this._now()) {
    let any = false;
    for (const id of SKILL_IDS) any = this.skillCancel(id, t) || any;
    return any;
  }

  /** Mira atual de uma habilidade. Pelo teclado, vem do ponteiro do mouse. */
  getAim(id) {
    const aim = this.aims[id];
    if (aim.source === 'keyboard' && this.held[id]) {
      const r = this.aimResolver ? this.aimResolver(id) : null;
      if (r && (r.dirX || r.dirY)) {
        return { active: true, dirX: r.dirX, dirY: r.dirY, power: r.power, cancelling: false, source: 'keyboard' };
      }
      return { ...aim, active: false };
    }
    return aim;
  }

  /* ------------------------------- alvos ----------------------------- */

  /** Alternar alvo (botão Alvo, Tab). */
  targetCycle(t = this._now()) {
    this._push({ type: 'target-cycle', t });
  }

  /** Desmarcar o alvo (toque longo no botão Alvo, Esc sem habilidade em mira). */
  targetClear(t = this._now()) {
    this._push({ type: 'target-clear', t });
  }

  /* ------------------------------ geral ------------------------------ */

  /**
   * Solta tudo (pausa, perda de foco, troca de aba). Habilidades seguradas são
   * canceladas, nunca lançadas.
   */
  releaseAll(t = this._now()) {
    this.stick.x = 0;
    this.stick.y = 0;
    this._keys.clear();
    this.moveToPointer = false;
    this._recomputeMove(t);
    for (const id of BUTTON_IDS) {
      if (!this.held[id]) continue;
      if (id === 'attack') this.release(id, t, true);
      else this.skillCancel(id, t, true);
    }
  }

  _push(event) {
    if (event.type === 'press' && event.id === 'attack') this.counts.attack += 1;
    else if (event.type === 'cast') this.counts[event.id] += 1;
    else if (event.type === 'cancel' && !event.forced) this.counts.cancel += 1;
    event.rt = this._now();
    this._queue.push(event);
  }

  /**
   * Entrega os eventos acumulados desde a última chamada e mede a latência
   * (horário do evento até este passo de lógica).
   */
  poll(t = this._now()) {
    const events = this._queue;
    this._queue = [];
    for (const e of events) this._sample(t - e.t, t - e.rt);
    if (this._moveStamp !== null) {
      this._sample(t - this._moveStamp, t - this._moveRecv);
      this._moveStamp = null;
      this._moveRecv = null;
    }
    if (events.length) this.lastEvent = events[events.length - 1];
    return events;
  }

  /** Zera as medições de latência (ex.: antes de uma medição controlada). */
  resetLatency() {
    this._samples = [];
    this._internal = [];
    this.latency = { last: 0, avg: 0, max: 0, samples: 0, internal: { last: 0, avg: 0, max: 0 } };
  }

  _sample(total, internal) {
    const push = (arr, v) => {
      arr.push(Math.max(0, v));
      if (arr.length > LATENCY_WINDOW) arr.shift();
    };
    const stats = (arr) => {
      let sum = 0;
      let max = 0;
      for (const v of arr) {
        sum += v;
        if (v > max) max = v;
      }
      return { last: arr[arr.length - 1], avg: sum / arr.length, max };
    };
    push(this._samples, total);
    push(this._internal, internal);
    this.latency = { ...stats(this._samples), samples: this._samples.length, internal: stats(this._internal) };
  }

  /* ---------------------------- teclado e mouse ---------------------- */

  /** Liga o teclado. Devolve uma função para desligar. */
  attachKeyboard(target = globalThis.window) {
    const onDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const action = this._actionByCode.get(e.code);
      if (!action) return;
      e.preventDefault();
      if (e.repeat) return;
      const t = e.timeStamp;
      if (action.startsWith('move')) {
        this._keys.add(action);
        this._recomputeMove(t);
      } else if (action === 'attack') this.press('attack', t);
      else if (action === 'targetNext') this.targetCycle(t);
      else if (action === 'cancel') {
        // Esc cancela a habilidade em mira; sem nenhuma, desmarca o alvo.
        if (!this.cancelAllSkills(t)) this.targetClear(t);
      } else this.skillDown(action, t, 'keyboard');
    };
    const onUp = (e) => {
      const action = this._actionByCode.get(e.code);
      if (!action) return;
      const t = e.timeStamp;
      if (action.startsWith('move')) {
        this._keys.delete(action);
        this._recomputeMove(t);
      } else if (action === 'attack') this.release('attack', t);
      else if (action !== 'cancel' && action !== 'targetNext') this.skillUp(action, t);
    };
    const onBlur = () => this.releaseAll();
    target.addEventListener('keydown', onDown);
    target.addEventListener('keyup', onUp);
    target.addEventListener('blur', onBlur);
    return () => {
      target.removeEventListener('keydown', onDown);
      target.removeEventListener('keyup', onUp);
      target.removeEventListener('blur', onBlur);
    };
  }

  /**
   * Liga o mouse no elemento da arena.
   *  - botão esquerdo: ataque (segurar mantém);
   *  - botão direito: cancela a habilidade em mira, ou (segurando) move até o ponteiro.
   */
  attachMouse(el, win = globalThis.window) {
    const track = (e) => {
      if (e.pointerType !== 'mouse') return;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.known = true;
    };
    const onDown = (e) => {
      if (e.pointerType !== 'mouse') return;
      track(e);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* captura é opcional */
      }
      if (e.button === 0) {
        this._push({ type: 'pointer-down', t: e.timeStamp, x: e.clientX, y: e.clientY });
        this.press('attack', e.timeStamp);
      } else if (e.button === 2) {
        if (!this.cancelAllSkills(e.timeStamp)) {
          this.moveToPointer = true;
          this._moveStamp = e.timeStamp;
          this._moveRecv = this._now();
        }
      }
    };
    const onUp = (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.button === 0) this.release('attack', e.timeStamp);
      else if (e.button === 2) this.moveToPointer = false;
    };
    const onCancel = (e) => {
      if (e.pointerType !== 'mouse') return;
      this.release('attack', e.timeStamp, true);
      this.moveToPointer = false;
    };
    win.addEventListener('pointermove', track);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    return () => {
      win.removeEventListener('pointermove', track);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
    };
  }
}
