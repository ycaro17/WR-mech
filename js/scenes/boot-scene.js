/**
 * Cena de teste da Etapa 1 (base).
 *
 * Serve para validar, no aparelho real:
 *  - o loop de lógica fixa (ticks por segundo) e a taxa de quadros;
 *  - a arena responsiva e a escala por densidade de pixels;
 *  - o salvamento de ajustes (modo de ataque, dificuldade, contador de aberturas);
 *  - a suavidade do movimento (um quadrado e uma esfera animados por lógica
 *    fixa e desenhados com interpolação).
 *
 * O painel de diagnóstico é temporário: será substituído pelo menu e pela tela
 * de ajustes nas etapas seguintes.
 */

import {
  ARENA,
  ATTACK_MODES,
  DIFFICULTY_PRESETS,
  PALETTE,
  resolveGameplayParams,
} from '../config/balance.js';

const ORBIT_RADIUS = 215;
const ORBIT_SPEED = 2.2; // rad/s
const BOX_SIZE = 44;
const BOX_SPEED = 460; // unidades/s
const DIAG_REFRESH_MS = 250;
const COMPACT_HEIGHT = 520; // abaixo disso o painel começa recolhido

export function createBootScene(app) {
  return new BootScene(app);
}

export class BootScene {
  constructor(app) {
    this.app = app;
    this.angle = 0;
    this.prevAngle = 0;
    this.boxX = ARENA.width * 0.2;
    this.prevBoxX = this.boxX;
    this.boxDir = 1;
    this._abort = null;
    this._lastDiag = 0;
    this._diagCache = {};
    this._el = {};
  }

  enter() {
    const q = (id) => document.getElementById(id);
    this._el = {
      panel: q('diag'),
      toggle: q('diag-toggle'),
      body: q('diag-body'),
      perf: q('d-perf'),
      screen: q('d-screen'),
      storage: q('d-storage'),
      boots: q('d-boots'),
      mode: q('d-mode'),
      diff: q('d-diff'),
      timing: q('d-timing'),
      page: q('diag-page'),
      move: q('d-move'),
      latency: q('d-latency'),
      events: q('d-events'),
      layout: q('d-layout'),
      btnHand: q('btn-hand'),
      btnSize: q('btn-size'),
      btnOpacity: q('btn-opacity'),
      btnMode: q('btn-mode'),
      btnDiff: q('btn-diff'),
      btnReset: q('btn-reset'),
    };

    // Contador de aberturas: prova que o armazenamento persiste.
    const previous = this.app.store.get('bootCount', 0);
    this.boots = (Number.isInteger(previous) ? previous : 0) + 1;
    this.app.store.set('bootCount', this.boots);

    this._abort = new AbortController();
    const opts = { signal: this._abort.signal };
    const el = this._el;
    if (el.toggle) {
      el.toggle.addEventListener('click', () => this._setExpanded(el.body.hidden), opts);
    }
    this._page = 1;
    this._pageCount = document.querySelectorAll('[data-diag-page]').length || 1;
    if (el.page) {
      el.page.addEventListener('click', () => this._setPage((this._page % this._pageCount) + 1), opts);
    }
    this._setPage(1);
    if (el.btnMode) el.btnMode.addEventListener('click', () => this._cycleMode(), opts);
    if (el.btnDiff) el.btnDiff.addEventListener('click', () => this._cycleDifficulty(), opts);
    if (el.btnReset) {
      el.btnReset.addEventListener(
        'click',
        () => {
          this.app.resetSettings();
          this._refreshDiag(true);
        },
        opts,
      );
    }
    if (el.panel) el.panel.hidden = false;
    // Em telas baixas (celular em paisagem) o painel começa recolhido para
    // não cobrir a arena. O jogador abre quando quiser.
    this._setExpanded(window.innerHeight >= COMPACT_HEIGHT);
    this._refreshDiag(true);
  }

  _setPage(n) {
    this._page = n;
    for (const section of document.querySelectorAll('[data-diag-page]')) {
      section.hidden = section.dataset.diagPage !== String(n);
    }
    if (this._el.page) this._el.page.textContent = `${n}/${this._pageCount}`;
  }

  _setExpanded(expanded) {
    const el = this._el;
    if (!el.body || !el.toggle) return;
    el.body.hidden = !expanded;
    if (el.panel) el.panel.classList.toggle('collapsed', !expanded);
    el.toggle.setAttribute('aria-expanded', String(expanded));
    el.toggle.textContent = expanded ? 'Ocultar' : 'Diagnóstico';
  }

  exit() {
    if (this._abort) this._abort.abort();
    if (this._el.panel) this._el.panel.hidden = true;
  }

  _cycleMode() {
    const ids = Object.keys(ATTACK_MODES);
    const next = ids[(ids.indexOf(this.app.settings.attackMode) + 1) % ids.length];
    this.app.updateSettings({ attackMode: next });
    this._refreshDiag(true);
  }

  _cycleDifficulty() {
    const ids = Object.keys(DIFFICULTY_PRESETS);
    const next = ids[(ids.indexOf(this.app.settings.difficulty) + 1) % ids.length];
    this.app.updateSettings({ difficulty: next });
    this._refreshDiag(true);
  }

  update(dt) {
    this.prevAngle = this.angle;
    this.angle += ORBIT_SPEED * dt;

    this.prevBoxX = this.boxX;
    this.boxX += this.boxDir * BOX_SPEED * dt;
    const min = 40 + BOX_SIZE / 2;
    const max = ARENA.width - 40 - BOX_SIZE / 2;
    if (this.boxX > max || this.boxX < min) {
      this.boxX = Math.min(max, Math.max(min, this.boxX));
      this.boxDir *= -1;
      this.prevBoxX = this.boxX; // evita interpolar através da virada
    }
  }

  render(r, alpha) {
    const ctx = r.beginFrame();
    const cx = ARENA.width / 2;
    const cy = ARENA.height / 2;

    // Esfera em órbita, com rastro.
    const angle = this.prevAngle + (this.angle - this.prevAngle) * alpha;
    for (let i = 5; i >= 1; i -= 1) {
      const a = angle - i * 0.1;
      ctx.globalAlpha = 0.07 * (6 - i);
      ctx.fillStyle = PALETTE.blue;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * ORBIT_RADIUS, cy + Math.sin(a) * ORBIT_RADIUS, 12 - i, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = PALETTE.blue;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * ORBIT_RADIUS, cy + Math.sin(angle) * ORBIT_RADIUS, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.text;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Quadrado que vai e volta: expõe qualquer falta de suavidade do loop.
    const bx = this.prevBoxX + (this.boxX - this.prevBoxX) * alpha;
    const by = ARENA.height - 110;
    ctx.fillStyle = PALETTE.purple;
    ctx.fillRect(bx - BOX_SIZE / 2, by - BOX_SIZE / 2, BOX_SIZE, BOX_SIZE);
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 3;
    ctx.strokeRect(bx - BOX_SIZE / 2, by - BOX_SIZE / 2, BOX_SIZE, BOX_SIZE);

    // Título dentro da arena.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PALETTE.text;
    ctx.font = '700 40px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Wild Rift Mechanics Trainer', cx, 96);
    ctx.fillStyle = PALETTE.gold;
    ctx.font = '600 22px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Etapa 1: a base está rodando', cx, 140);

    r.endFrame();
    this._refreshDiag(false);
  }

  resize() {
    this._refreshDiag(true);
  }

  _refreshDiag(force) {
    const now = performance.now();
    if (!force && now - this._lastDiag < DIAG_REFRESH_MS) return;
    this._lastDiag = now;

    const { app } = this;
    const r = app.renderer;
    const params = resolveGameplayParams(app.settings);
    const timing = params.attack;
    const mode = ATTACK_MODES[app.settings.attackMode];
    const diff = DIFFICULTY_PRESETS[app.settings.difficulty];

    this._set('perf', `${app.game.stats.fps} fps, ${app.game.stats.tps} ticks/s`);
    this._set('screen', `${r.cssWidth}×${r.cssHeight} @${r.deviceDpr}x (usa ${r.dpr}x)`);
    this._set('storage', app.store.persistent ? 'persiste' : 'só memória');
    this._set('boots', `${this.boots}`);
    this._set('mode', mode.label);
    this._set('diff', diff.label);
    this._set(
      'timing',
      `${Math.round(timing.windupMs)} / ${Math.round(timing.backswingMs)}, ${params.character.name}`,
    );
    this._refreshExtra();
  }

  /** Gancho para cenas derivadas acrescentarem linhas ao diagnóstico. */
  _refreshExtra() {}

  /** Só mexe no DOM quando o texto realmente mudou. */
  _set(key, text) {
    const el = this._el[key];
    if (!el || this._diagCache[key] === text) return;
    this._diagCache[key] = text;
    el.textContent = text;
  }
}
