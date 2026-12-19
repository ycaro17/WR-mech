/**
 * Layout dos controles de toque, como função pura.
 *
 * Entrada: tamanho da tela (+ áreas seguras) e ajustes do jogador.
 * Saída: posição, tamanho e opacidade de cada controle em pixels CSS.
 *
 * Como o layout é só dados, ele é testável sem navegador e cobre sozinho:
 *  - destro/canhoto: espelha o lado inteiro (botões e joystick);
 *  - tamanho global (`controlsScale`) e transparência global (`controlsOpacity`);
 *  - ajustes por controle (`controlOverrides`): dx, dy, scale, opacity.
 *
 * Nada aqui toca o DOM nem o sistema de entrada. Espelhar os controles NÃO muda
 * o que o jogo recebe: o joystick continua produzindo o mesmo vetor de movimento.
 */

import { CONTROLS, SKILL_IDS } from '../config/balance.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/**
 * @param {{width:number,height:number,safe?:{top?:number,right?:number,bottom?:number,left?:number}}} view
 * @param {object} [settings] Ajustes já validados (sanitizeSettings).
 */
export function resolveControlsLayout(view, settings = {}) {
  const width = Math.max(1, view.width);
  const height = Math.max(1, view.height);
  const safe = { top: 0, right: 0, bottom: 0, left: 0, ...(view.safe || {}) };

  const left = settings.handedness === 'left';
  const scale = settings.controlsScale ?? 1;
  const baseOpacity = settings.controlsOpacity ?? 0.8;
  const overrides = settings.controlOverrides || {};

  const vmin = Math.min(width, height);
  const u = clamp(vmin / 100, CONTROLS.unit.min, CONTROLS.unit.max);
  const us = u * scale; // unidade já com a escala global

  // Lado das ações. Quem usa a mão esquerda tem as ações na esquerda e o
  // joystick na direita. `inwardSign` aponta "para dentro da tela" no eixo X.
  const actionSide = left ? 'left' : 'right';
  const moveSide = left ? 'right' : 'left';
  const inwardSign = left ? 1 : -1;
  const actionEdgeX = left ? safe.left : width - safe.right;
  const moveEdgeX = left ? width - safe.right : safe.left;
  const baseY = height - safe.bottom;

  const place = (inward, up) => ({
    x: actionEdgeX + inwardSign * inward * us,
    y: baseY - up * us,
  });

  const opacityOf = (o) => clamp(baseOpacity * (o.opacity ?? 1), 0.15, 1);

  const build = (id, center, sizeUnits, minPx, maxPx) => {
    const o = overrides[id] || {};
    const size = clamp(sizeUnits * us * (o.scale ?? 1), minPx, maxPx);
    const cx = clamp(center.x + inwardSign * (o.dx || 0) * us, size / 2, width - size / 2);
    const cy = clamp(center.y - (o.dy || 0) * us, size / 2, height - size / 2);
    return { id, cx, cy, size, opacity: opacityOf(o) };
  };

  const L = CONTROLS.layout;
  const controls = {};

  // Ataque: canto inferior do lado das ações.
  const attackCenter = place(L.attack.inward, L.attack.up);
  controls.attack = build('attack', attackCenter, L.attack.size, L.attack.minPx, L.attack.maxPx);

  // Habilidades: arco em volta da posição PADRÃO do ataque (assim mover o
  // botão de ataque não arrasta as habilidades junto). O raio do arco cresce
  // quando o tamanho mínimo dos botões deixaria dois deles encostados.
  const GAP = 4; // folga mínima entre botões, em px
  const skillSizes = SKILL_IDS.map((id) => {
    const o = overrides[id] || {};
    return clamp(L.skillArc.size * us * (o.scale ?? 1), L.skillArc.minPx, L.skillArc.maxPx);
  });
  const attackBase = clamp(L.attack.size * us, L.attack.minPx, L.attack.maxPx);
  const angles = L.skillArc.anglesDeg.map((d) => (d * Math.PI) / 180);
  const step = Math.min(...angles.slice(1).map((a, i) => a - angles[i]));
  const widest = Math.max(...skillSizes);
  const arcRadius = Math.max(
    L.skillArc.radius * us,
    (widest + GAP) / (2 * Math.sin(step / 2)), // vizinhas não encostam
    (attackBase + widest) / 2 + GAP, // e não encostam no ataque
  );
  SKILL_IDS.forEach((id, i) => {
    const center = {
      x: attackCenter.x + inwardSign * arcRadius * Math.cos(angles[i]),
      y: attackCenter.y - arcRadius * Math.sin(angles[i]),
    };
    controls[id] = build(id, center, L.skillArc.size, L.skillArc.minPx, L.skillArc.maxPx);
  });

  // Cancelar: acima das habilidades, só aparece durante a mira. Sobe o
  // necessário para não encostar em nenhuma habilidade.
  const cancelCenter = place(L.cancel.inward, L.cancel.up);
  const cancelProbe = build('cancel', cancelCenter, L.cancel.size, L.cancel.minPx, L.cancel.maxPx);
  for (let i = 0; i < 400; i += 1) {
    const clear = SKILL_IDS.every((id) => {
      const c = controls[id];
      return Math.hypot(c.cx - cancelCenter.x, c.cy - cancelCenter.y) >= (c.size + cancelProbe.size) / 2 + GAP;
    });
    if (clear) break;
    cancelCenter.y -= 2;
  }
  controls.cancel = build('cancel', cancelCenter, L.cancel.size, L.cancel.minPx, L.cancel.maxPx);
  controls.cancel.hitRadius = (controls.cancel.size / 2) * L.cancel.hitScale;

  // Alternar alvo: botão menor perto das habilidades. Sobe o necessário para
  // não encostar em nenhum outro botão.
  const targetCenter = place(L.target.inward, L.target.up);
  const targetProbe = build('target', targetCenter, L.target.size, L.target.minPx, L.target.maxPx);
  // Mantém o botão dentro da área segura (notch, barra de gestos).
  targetCenter.x = actionEdgeX + inwardSign * Math.max(L.target.inward * us, targetProbe.size / 2 + GAP);
  const others = ['attack', ...SKILL_IDS, 'cancel'].map((id) => controls[id]);
  for (let i = 0; i < 400; i += 1) {
    const clear = others.every(
      (c) => Math.hypot(c.cx - targetCenter.x, c.cy - targetCenter.y) >= (c.size + targetProbe.size) / 2 + GAP,
    );
    if (clear) break;
    targetCenter.y -= 2;
  }
  controls.target = build('target', targetCenter, L.target.size, L.target.minPx, L.target.maxPx);

  // Joystick: zona de toque ocupa a metade da tela do lado do movimento.
  const J = CONTROLS.joystick;
  const jo = overrides.joystick || {};
  const moveInwardSign = -inwardSign;
  const radius = clamp(J.radiusUnits * us * (jo.scale ?? 1), J.minRadiusPx, J.maxRadiusPx);
  const zoneW = width * J.zoneFraction;
  const joystick = {
    radius,
    opacity: opacityOf(jo),
    restX: clamp(moveEdgeX + moveInwardSign * (J.restInward + (jo.dx || 0)) * us, radius, width - radius),
    restY: clamp(baseY - (J.restUp + (jo.dy || 0)) * us, radius, height - radius),
  };
  const zone = { x: left ? width - zoneW : 0, y: 0, w: zoneW, h: height };

  // Alcance máximo do arraste de mira, em pixels.
  const A = CONTROLS.aim;
  const aim = {
    maxDrag: clamp(A.maxDragUnits * u, A.minDragPx, A.maxDragPx),
    tapDragPx: A.tapDragPx,
  };

  return { width, height, unit: u, scale, actionSide, moveSide, zone, joystick, controls, aim };
}
