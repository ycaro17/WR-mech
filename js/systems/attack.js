/**
 * Ataque básico: máquina de estados do orb walking.
 *
 *   ocioso ──início──▶ PREPARAÇÃO (wind-up) ──ponto de dano──▶ RECUPERAÇÃO (backswing) ──▶ ocioso
 *
 * Resultados possíveis, todos registrados como eventos:
 *   attack-cancelled      mover durante a preparação (modo A) ou alvo perdido.
 *                         Não sai dano e NÃO gasta o tempo de recarga.
 *   attack-fired          a preparação terminou: o ataque saiu.
 *   backswing-cancelled   mover durante a recuperação: é o orb walking correto.
 *                         O personagem anda, mas o PRÓXIMO ataque continua
 *                         dependendo do ciclo completo.
 *   backswing-completed   ficou parado a recuperação inteira (tempo perdido).
 *
 * O ciclo (preparação + recuperação) conta do INÍCIO do ataque. Cancelar a
 * recuperação libera o movimento, mas não adianta o próximo ataque.
 *
 * Modos da preparação:
 *   traditional (A): intenção de movimento cancela o ataque.
 *   guided (B): o movimento fica em buffer. O personagem não sai do lugar e
 *               o ataque não é cancelado; o movimento começa no instante do dano.
 *
 * A lógica usa milissegundos acumulados, não contagem de passos: o ponto de
 * dano não fica preso à grade de 60 Hz (erro máximo de um passo).
 */

import { COMBAT } from '../config/balance.js';

export const Phase = Object.freeze({ IDLE: 'idle', WINDUP: 'windup', BACKSWING: 'backswing' });

export class AttackSystem {
  /**
   * @param {object} opts
   * @param {()=>{windupMs:number,backswingMs:number}} opts.getTiming
   * @param {()=>('traditional'|'guided')} opts.getMode
   * @param {number} [opts.moveIntentThreshold]
   * @param {number} [opts.bufferMs]
   */
  constructor({
    getTiming,
    getMode,
    moveIntentThreshold = COMBAT.moveIntentThreshold,
    bufferMs = COMBAT.attackBufferMs,
  }) {
    this.getTiming = getTiming;
    this.getMode = getMode;
    this.moveIntentThreshold = moveIntentThreshold;
    this.bufferMs = bufferMs;
    this.reset();
  }

  reset() {
    this.t = 0; // relógio do combate (ms)
    this.phase = Phase.IDLE;
    this.readyAt = 0; // instante em que o próximo ataque pode começar
    this.startT = 0;
    this.fireAt = 0;
    this.firedAt = 0;
    this.timing = { windupMs: 0, backswingMs: 0, cycleMs: 0 };
    this.targetId = null;
    this.mode = 'traditional'; // modo do ataque em andamento
    this.bufferedMove = false;
    this.blocked = null; // por que o ataque não começa: 'moving' | 'out-of-range' | 'no-target' | null
    this._bufferUntil = -Infinity;
    this.stats = { started: 0, fired: 0, cancelled: 0, backswingCancelled: 0, backswingCompleted: 0, idleMs: 0 };
  }

  /** Durante a preparação do modo guiado o personagem fica parado. */
  get movementLocked() {
    return this.phase === Phase.WINDUP && this.mode === 'guided';
  }

  /** Fração do ciclo decorrida (0..1) desde o início do último ataque; 1 = pronto. */
  get cycleProgress() {
    if (this.phase === Phase.WINDUP) return Math.min(1, (this.t - this.startT) / this.timing.cycleMs);
    if (this.timing.cycleMs === 0 || this.t >= this.readyAt) return 1;
    return Math.min(1, (this.t - this.startT) / this.timing.cycleMs);
  }

  get cooldownRemainingMs() {
    return Math.max(0, this.readyAt - this.t);
  }

  /**
   * Avança o ataque `dtMs` milissegundos.
   * @param {number} dtMs
   * @param {object} c Contexto do passo:
   *   moveMagnitude  intensidade do movimento pedido (0..1)
   *   held           botão de ataque segurado
   *   pressed        o botão foi pressionado neste passo
   *   resolved       { target, selected, outOfRange } de TargetSelector.resolve
   *   isAlive        (id) => boolean, para validar o alvo durante a preparação
   * @returns {object[]} eventos do passo
   */
  update(dtMs, c) {
    this.t += dtMs;
    const t = this.t;
    const events = [];
    const intent = c.moveMagnitude >= this.moveIntentThreshold;

    if (c.pressed) this._bufferUntil = t + this.bufferMs;
    const wanted = c.held || t <= this._bufferUntil;

    if (!intent && this.phase !== Phase.WINDUP) this.stats.idleMs += dtMs;

    if (this.phase === Phase.WINDUP) this._updateWindup(t, intent, c, events);
    // Sem "else": se o dano saiu neste passo, a recuperação já avalia o movimento.
    if (this.phase === Phase.BACKSWING) this._updateBackswing(t, intent, events);
    if (this.phase === Phase.IDLE) this._tryStart(dtMs, t, intent, wanted, c, events);

    return events;
  }

  _updateWindup(t, intent, c, events) {
    if (!c.isAlive(this.targetId)) {
      this._cancel(t, 'target-lost', events);
    } else if (t >= this.fireAt) {
      // O dano tem prioridade: se o movimento chegou no mesmo passo do ponto de
      // dano, o ataque sai e é a recuperação que é cancelada.
      this.phase = Phase.BACKSWING;
      this.firedAt = t;
      this.readyAt = this.startT + this.timing.cycleMs;
      this.stats.fired += 1;
      events.push({ type: 'attack-fired', t, targetId: this.targetId, wasBuffered: this.bufferedMove });
      this.bufferedMove = false;
    } else if (this.mode === 'traditional') {
      if (intent) this._cancel(t, 'move', events);
    } else {
      this.bufferedMove = intent; // guiado: guarda a intenção, descarta se soltar
    }
  }

  _updateBackswing(t, intent, events) {
    if (intent) {
      this.stats.backswingCancelled += 1;
      events.push({
        type: 'backswing-cancelled',
        t,
        elapsedMs: t - this.firedAt,
        remainingMs: Math.max(0, this.readyAt - t),
      });
      this.phase = Phase.IDLE;
    } else if (t >= this.readyAt) {
      this.stats.backswingCompleted += 1;
      events.push({ type: 'backswing-completed', t, wastedMs: this.timing.backswingMs });
      this.phase = Phase.IDLE;
    }
  }

  _tryStart(dtMs, t, intent, wanted, c, events) {
    this.blocked = null;
    if (!wanted || t < this.readyAt) return;

    const mode = this.getMode();
    // No modo A só começa parado; no guiado pode começar com o joystick empurrado.
    if (mode === 'traditional' && intent) this.blocked = 'moving';
    else if (!c.resolved.target) this.blocked = c.resolved.outOfRange ? 'out-of-range' : 'no-target';

    if (this.blocked) {
      if (c.pressed) events.push({ type: 'attack-blocked', t, reason: this.blocked });
      return;
    }

    const { windupMs, backswingMs } = this.getTiming();
    // Se ficou pronto dentro deste mesmo passo, começa na hora exata (sem deriva
    // na cadência); se já estava pronto há mais tempo, começa agora.
    this.startT = this.readyAt > t - dtMs ? this.readyAt : t;
    this.timing = { windupMs, backswingMs, cycleMs: windupMs + backswingMs };
    this.fireAt = this.startT + windupMs;
    this.targetId = c.resolved.target.id;
    this.mode = mode;
    this.bufferedMove = mode === 'guided' && intent;
    this.phase = Phase.WINDUP;
    this._bufferUntil = -Infinity;
    this.stats.started += 1;
    events.push({ type: 'attack-start', t, targetId: this.targetId, windupMs, backswingMs });
  }

  _cancel(t, reason, events) {
    this.stats.cancelled += 1;
    events.push({
      type: 'attack-cancelled',
      t,
      reason,
      elapsedMs: t - this.startT,
      remainingMs: Math.max(0, this.fireAt - t),
    });
    this.phase = Phase.IDLE;
    this.bufferedMove = false;
    // readyAt não muda: cancelar a preparação não gasta o tempo de recarga.
  }

  /** Interrompe qualquer ataque em andamento (ex.: reinício do treino). */
  cancelAll(reason = 'forced') {
    if (this.phase === Phase.WINDUP) this._cancel(this.t, reason, []);
    this.phase = Phase.IDLE;
  }
}
