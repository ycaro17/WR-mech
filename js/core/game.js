/**
 * Loop principal.
 *
 * - A lógica roda em passos fixos (padrão 60 Hz), independente da taxa de
 *   atualização da tela. Isso mantém o comportamento idêntico em telas de
 *   60, 90, 120 ou 144 Hz e deixa as métricas de tempo justas.
 * - A renderização acontece a cada quadro do navegador, com um fator de
 *   interpolação (alpha) para movimento suave entre dois passos de lógica.
 * - A pausa aceita vários motivos ao mesmo tempo (aba oculta, celular em
 *   retrato, pausa manual). O jogo só retoma quando todos os motivos saem.
 * - Ao retomar, o relógio é zerado: nunca há "salto" para compensar o tempo
 *   em que o jogo ficou parado.
 */

import { TICK_RATE } from '../config/balance.js';

export class Game {
  /**
   * @param {object} opts
   * @param {{update(dt:number):void, render(r:any, alpha:number):void}} opts.scenes
   * @param {any} opts.renderer
   * @param {number} [opts.tickRate]
   * @param {number} [opts.maxCatchUpTicks] Limite de passos por quadro; o
   *   excedente é descartado para evitar a "espiral da morte".
   * @param {number|null} [opts.maxFps] Limite de quadros por segundo da
   *   renderização (null = sem limite). Útil para economizar bateria.
   * @param {(cb:FrameRequestCallback)=>number} [opts.raf]
   * @param {(id:number)=>void} [opts.caf]
   * @param {(reason:string, paused:boolean)=>void} [opts.onPauseChange]
   * @param {(err:unknown)=>void} [opts.onError]
   */
  constructor({
    scenes,
    renderer,
    tickRate = TICK_RATE,
    maxCatchUpTicks = 5,
    maxFps = null,
    raf = (cb) => requestAnimationFrame(cb),
    caf = (id) => cancelAnimationFrame(id),
    onPauseChange = null,
    onError = null,
  }) {
    this.scenes = scenes;
    this.renderer = renderer;
    this.tickRate = tickRate;
    this.stepMs = 1000 / tickRate;
    this.stepSec = 1 / tickRate;
    this.maxCatchUpTicks = maxCatchUpTicks;
    this.maxFps = maxFps;

    this._raf = raf;
    this._caf = caf;
    this._onPauseChange = onPauseChange;
    this._onError = onError;

    this._running = false;
    this._rafId = null;
    this._pauseReasons = new Set();
    this._last = null;
    this._lastRender = null;
    this._acc = 0;
    this._boundFrame = (ts) => this._frame(ts);

    // Janela de medição de FPS e ticks/s (500 ms).
    this._meterStart = null;
    this._meterFrames = 0;
    this._meterTicks = 0;

    this.stats = {
      ticks: 0, // total de passos de lógica desde o início
      frames: 0, // total de quadros renderizados
      fps: 0, // quadros por segundo medidos
      tps: 0, // passos de lógica por segundo medidos
      droppedTicks: 0, // passos descartados por quadros muito lentos
    };
  }

  get running() {
    return this._running;
  }

  get paused() {
    return this._pauseReasons.size > 0;
  }

  /** Inicia o loop (se não houver motivo de pausa ativo). */
  start() {
    if (this._running) return;
    this._running = true;
    this._schedule();
  }

  /** Para o loop definitivamente. */
  stop() {
    this._running = false;
    this._cancel();
  }

  pause(reason = 'manual') {
    if (this._pauseReasons.has(reason)) return;
    this._pauseReasons.add(reason);
    this._cancel();
    this._emitPause(reason, true);
  }

  resume(reason = 'manual') {
    if (!this._pauseReasons.delete(reason)) return;
    this._emitPause(reason, false);
    if (this._pauseReasons.size === 0 && this._running) {
      // Relógio zerado: nenhum tempo do período parado é compensado.
      this._last = null;
      this._lastRender = null;
      this._meterStart = null;
      this._acc = 0;
      this._schedule();
    }
  }

  /** Desenha um quadro sem avançar a lógica (ex.: após redimensionar). */
  renderOnce() {
    try {
      this.scenes.render(this.renderer, this._acc / this.stepMs);
    } catch (err) {
      this._fail(err);
    }
  }

  _emitPause(reason, paused) {
    if (this._onPauseChange) this._onPauseChange(reason, paused);
  }

  _schedule() {
    if (this._rafId === null && this._running && !this.paused) {
      this._rafId = this._raf(this._boundFrame);
    }
  }

  _cancel() {
    if (this._rafId !== null) {
      this._caf(this._rafId);
      this._rafId = null;
    }
  }

  _fail(err) {
    this.stop();
    if (this._onError) this._onError(err);
    else console.error(err);
  }

  _frame(ts) {
    this._rafId = null;
    if (!this._running || this.paused) return;
    // Agenda o próximo quadro primeiro: um erro abaixo não deixa o loop órfão
    // sem que _fail() decida parar de propósito.
    this._rafId = this._raf(this._boundFrame);

    if (this._last === null) {
      // Primeiro quadro (ou primeiro depois de retomar): só marca o relógio.
      this._last = ts;
      this._meterStart = ts;
      return;
    }

    const delta = Math.max(0, ts - this._last);
    this._last = ts;
    this._acc += delta;

    try {
      let steps = 0;
      while (this._acc >= this.stepMs && steps < this.maxCatchUpTicks) {
        this.scenes.update(this.stepSec);
        this._acc -= this.stepMs;
        steps += 1;
      }
      this.stats.ticks += steps;
      this._meterTicks += steps;

      if (this._acc >= this.stepMs) {
        // Quadro muito lento: descarta o atraso em vez de tentar alcançá-lo.
        this.stats.droppedTicks += Math.floor(this._acc / this.stepMs);
        this._acc %= this.stepMs;
      }

      if (this._shouldRender(ts)) {
        this._lastRender = ts;
        this.scenes.render(this.renderer, this._acc / this.stepMs);
        this.stats.frames += 1;
        this._meterFrames += 1;
      }
    } catch (err) {
      this._fail(err);
      return;
    }

    this._updateMeter(ts);
  }

  _shouldRender(ts) {
    if (!this.maxFps || this._lastRender === null) return true;
    // 1 ms de tolerância para o jitter do relógio de quadros.
    return ts - this._lastRender >= 1000 / this.maxFps - 1;
  }

  _updateMeter(ts) {
    const elapsed = ts - this._meterStart;
    if (elapsed >= 500) {
      this.stats.fps = Math.round((this._meterFrames * 1000) / elapsed);
      this.stats.tps = Math.round((this._meterTicks * 1000) / elapsed);
      this._meterStart = ts;
      this._meterFrames = 0;
      this._meterTicks = 0;
    }
  }
}
