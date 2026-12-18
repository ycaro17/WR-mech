/**
 * Renderizador Canvas 2D.
 *
 * - Ajusta o canvas ao tamanho real da tela, respeitando a densidade de
 *   pixels (DPR) com um teto para poupar bateria e GPU.
 * - A "câmera" encaixa a arena inteira na tela, centralizada, com uma folga
 *   em volta. Todo desenho dinâmico usa coordenadas de MUNDO (a arena tem
 *   ARENA.width x ARENA.height unidades); o renderizador converte para pixels.
 * - O fundo e a arena (parte estática) são desenhados uma única vez por
 *   redimensionamento em uma camada separada e só copiados a cada quadro.
 *   Isso mantém o custo por quadro baixo.
 */

import { ARENA, PALETTE } from '../config/balance.js';

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [opts]
   * @param {{width:number,height:number,margin:number}} [opts.arena]
   * @param {number} [opts.maxDpr] Teto da densidade de pixels usada.
   * @param {(w:number,h:number)=>HTMLCanvasElement} [opts.createLayer]
   * @param {()=>number} [opts.getDevicePixelRatio]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.arena = opts.arena || ARENA;
    this.maxDpr = opts.maxDpr ?? 2;
    this._createLayer =
      opts.createLayer ||
      ((w, h) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
      });
    this._getDpr = opts.getDevicePixelRatio || (() => globalThis.devicePixelRatio || 1);

    this.ctx = canvas.getContext('2d', { alpha: false });
    this._layer = null;

    // Tamanho da tela em pixels CSS e em pixels reais do canvas.
    this.cssWidth = 0;
    this.cssHeight = 0;
    this.pixelWidth = 0;
    this.pixelHeight = 0;

    this.deviceDpr = 1; // DPR do aparelho
    this.dpr = 1; // DPR efetivamente usado (limitado por maxDpr)

    // Câmera: pixels CSS por unidade de mundo e deslocamento da arena.
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    this.resize();
  }

  /** Multiplicador mundo -> pixel real do canvas. */
  get pixelScale() {
    return this.dpr * this.scale;
  }

  /**
   * Reajusta tudo ao tamanho atual da tela.
   * @returns {boolean} true se alguma dimensão mudou.
   */
  resize() {
    const cssW = Math.max(1, Math.floor(this.canvas.clientWidth));
    const cssH = Math.max(1, Math.floor(this.canvas.clientHeight));
    this.deviceDpr = this._getDpr() || 1;
    const dpr = Math.min(this.deviceDpr, this.maxDpr);
    const pw = Math.max(1, Math.round(cssW * dpr));
    const ph = Math.max(1, Math.round(cssH * dpr));

    const changed =
      pw !== this.pixelWidth || ph !== this.pixelHeight || cssW !== this.cssWidth || cssH !== this.cssHeight;

    this.cssWidth = cssW;
    this.cssHeight = cssH;
    this.dpr = dpr;
    if (pw !== this.canvas.width) this.canvas.width = pw;
    if (ph !== this.canvas.height) this.canvas.height = ph;
    this.pixelWidth = pw;
    this.pixelHeight = ph;

    const { width, height, margin } = this.arena;
    this.scale = Math.min(cssW / (width + margin * 2), cssH / (height + margin * 2));
    this.offsetX = (cssW - width * this.scale) / 2;
    this.offsetY = (cssH - height * this.scale) / 2;

    this._buildStaticLayer();
    return changed;
  }

  /** Mundo -> pixels CSS da tela. */
  worldToScreen(x, y) {
    return { x: this.offsetX + x * this.scale, y: this.offsetY + y * this.scale };
  }

  /** Pixels CSS da tela -> mundo. */
  screenToWorld(x, y) {
    return { x: (x - this.offsetX) / this.scale, y: (y - this.offsetY) / this.scale };
  }

  /** Limpa o quadro (copiando a camada estática) e liga as coordenadas de mundo. */
  beginFrame() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._layer, 0, 0);
    this._applyWorldTransform(ctx);
    return ctx;
  }

  /** Volta para coordenadas de tela (pixels reais). */
  endFrame() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _applyWorldTransform(ctx) {
    const k = this.pixelScale;
    ctx.setTransform(k, 0, 0, k, this.offsetX * this.dpr, this.offsetY * this.dpr);
  }

  _buildStaticLayer() {
    const layer = this._createLayer(this.pixelWidth, this.pixelHeight);
    if (layer.width !== this.pixelWidth) layer.width = this.pixelWidth;
    if (layer.height !== this.pixelHeight) layer.height = this.pixelHeight;
    this._layer = layer;

    const ctx = layer.getContext('2d');
    const { width: aw, height: ah } = this.arena;
    const px = 1 / this.scale; // 1 pixel CSS expresso em unidades de mundo

    // Fundo em coordenadas de tela.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = ctx.createRadialGradient(
      this.pixelWidth / 2,
      this.pixelHeight / 2,
      0,
      this.pixelWidth / 2,
      this.pixelHeight / 2,
      Math.hypot(this.pixelWidth, this.pixelHeight) / 2,
    );
    bg.addColorStop(0, '#0b1233');
    bg.addColorStop(1, PALETTE.bgDeep);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.pixelWidth, this.pixelHeight);

    // Arena em coordenadas de mundo.
    this._applyWorldTransform(ctx);

    const radius = 20;
    const roundRect = () => {
      ctx.beginPath();
      ctx.moveTo(radius, 0);
      ctx.lineTo(aw - radius, 0);
      ctx.quadraticCurveTo(aw, 0, aw, radius);
      ctx.lineTo(aw, ah - radius);
      ctx.quadraticCurveTo(aw, ah, aw - radius, ah);
      ctx.lineTo(radius, ah);
      ctx.quadraticCurveTo(0, ah, 0, ah - radius);
      ctx.lineTo(0, radius);
      ctx.quadraticCurveTo(0, 0, radius, 0);
      ctx.closePath();
    };

    // Brilho roxo externo.
    ctx.save();
    roundRect();
    ctx.lineWidth = 18 * px;
    ctx.strokeStyle = PALETTE.purpleSoft;
    ctx.globalAlpha = 0.25;
    ctx.stroke();
    ctx.lineWidth = 8 * px;
    ctx.globalAlpha = 0.4;
    ctx.stroke();
    ctx.restore();

    // Chão.
    const floor = ctx.createLinearGradient(0, 0, aw, ah);
    floor.addColorStop(0, PALETTE.floorLight);
    floor.addColorStop(1, PALETTE.floor);
    roundRect();
    ctx.fillStyle = floor;
    ctx.fill();

    ctx.save();
    roundRect();
    ctx.clip();

    // Luzes de canto: azul no topo-direito, roxo no canto inferior-esquerdo.
    const glowBlue = ctx.createRadialGradient(aw, 0, 0, aw, 0, 520);
    glowBlue.addColorStop(0, 'rgba(58,160,255,0.22)');
    glowBlue.addColorStop(1, 'rgba(58,160,255,0)');
    ctx.fillStyle = glowBlue;
    ctx.fillRect(0, 0, aw, ah);

    const glowPurple = ctx.createRadialGradient(0, ah, 0, 0, ah, 560);
    glowPurple.addColorStop(0, 'rgba(139,92,246,0.26)');
    glowPurple.addColorStop(1, 'rgba(139,92,246,0)');
    ctx.fillStyle = glowPurple;
    ctx.fillRect(0, 0, aw, ah);

    // Grade.
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = px;
    ctx.beginPath();
    for (let x = 80; x < aw; x += 80) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ah);
    }
    for (let y = 80; y < ah; y += 80) {
      ctx.moveTo(0, y);
      ctx.lineTo(aw, y);
    }
    ctx.stroke();

    // Marcação central: linha de meio, círculo e ponto dourado.
    ctx.strokeStyle = 'rgba(58,160,255,0.22)';
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.moveTo(aw / 2, 0);
    ctx.lineTo(aw / 2, ah);
    ctx.stroke();

    ctx.strokeStyle = PALETTE.blueSoft;
    ctx.lineWidth = 2.5 * px;
    ctx.beginPath();
    ctx.arc(aw / 2, ah / 2, 150, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = PALETTE.purpleSoft;
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.arc(aw / 2, ah / 2, 96, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = PALETTE.gold;
    ctx.beginPath();
    ctx.arc(aw / 2, ah / 2, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Borda dourada.
    roundRect();
    ctx.lineWidth = 2.5 * px;
    ctx.strokeStyle = PALETTE.gold;
    ctx.stroke();

    // Cantos reforçados.
    const inset = 12;
    const len = 44;
    ctx.lineWidth = 4 * px;
    ctx.lineCap = 'round';
    ctx.strokeStyle = PALETTE.gold;
    const corner = (cx, cy, dx, dy) => {
      ctx.beginPath();
      ctx.moveTo(cx + dx * len, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * len);
      ctx.stroke();
    };
    corner(inset, inset, 1, 1);
    corner(aw - inset, inset, -1, 1);
    corner(inset, ah - inset, 1, -1);
    corner(aw - inset, ah - inset, -1, -1);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
