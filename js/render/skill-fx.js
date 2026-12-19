/**
 * Efeitos visuais das habilidades (prévia de mira e rastro do lançamento).
 * Compartilhado entre as cenas de teste. Ainda não há dano de habilidade: isto
 * só confirma direção e alcance (Etapa 5 traz as habilidades de verdade).
 */

import { PALETTE, SKILL_IDS, SKILL_LABELS } from '../config/balance.js';

export const SKILL_RANGE = Object.freeze({ skill1: 480, skill2: 420, skill3: 360 });
export const SKILL_COLOR = Object.freeze({ skill1: PALETTE.blue, skill2: PALETTE.purple, skill3: PALETTE.gold });
export const CANCEL_COLOR = '#ff5d73';

/** Efeito do lançamento: um rastro que corre na direção da mira. */
export function makeCastEffect(e, x, y) {
  return {
    kind: 'cast',
    id: e.id,
    x,
    y,
    dirX: e.dirX,
    dirY: e.dirY,
    len: Math.max(60, e.power * SKILL_RANGE[e.id]),
    age: 0,
    life: 0.45,
  };
}

/** Prévia de mira das habilidades seguradas, saindo de (x, y). */
export function drawAimPreviews(ctx, input, x, y) {
  ctx.lineCap = 'round';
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
}

/** Rastros dos lançamentos já feitos. Ignora efeitos de outro tipo. */
export function drawCastEffects(ctx, effects) {
  ctx.lineCap = 'round';
  for (const fx of effects) {
    if (fx.kind !== 'cast') continue;
    const t = fx.age / fx.life;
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
  ctx.globalAlpha = 1;
}
