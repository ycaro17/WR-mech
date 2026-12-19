/**
 * Movimento do personagem.
 *
 * O vetor de entrada já traz a intensidade (0..1), então a velocidade é
 * `vetor * velocidade`: um joystick pela metade anda mais devagar. No modo
 * guiado, durante a preparação do ataque (`locked`), o personagem fica parado.
 */

import { ARENA } from '../config/balance.js';
import { clamp, pushOutOfCircle } from './collision.js';

const EDGE_PAD = 6;

/**
 * @param {object} player { x, y, px, py, radius, facingX, facingY }
 * @param {{x:number,y:number,magnitude:number}} move
 * @param {number} speed Velocidade máxima, em unidades por segundo.
 * @param {number} dt Segundos.
 * @param {{locked?:boolean, arena?:object, solids?:object[]}} [opts]
 * @returns {boolean} true se o personagem se mexeu.
 */
export function stepMovement(player, move, speed, dt, { locked = false, arena = ARENA, solids = [] } = {}) {
  player.px = player.x;
  player.py = player.y;
  if (locked || move.magnitude === 0) return false;

  player.x += move.x * speed * dt;
  player.y += move.y * speed * dt;

  const pad = player.radius + EDGE_PAD;
  player.x = clamp(player.x, pad, arena.width - pad);
  player.y = clamp(player.y, pad, arena.height - pad);
  for (const s of solids) pushOutOfCircle(player, s);

  player.facingX = move.x / move.magnitude;
  player.facingY = move.y / move.magnitude;
  return true;
}
