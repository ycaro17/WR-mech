/**
 * Entidades do combate: objetos simples (dados), sem lógica. Os sistemas em
 * js/systems/ é que agem sobre eles.
 */

import { COMBAT } from '../config/balance.js';

export function createPlayer(x = COMBAT.playerStart.x, y = COMBAT.playerStart.y) {
  return {
    x,
    y,
    px: x, // posição do passo anterior (interpolação de desenho)
    py: y,
    radius: COMBAT.playerRadius,
    facingX: 1,
    facingY: 0,
  };
}

export function createDummy(id, x, y, hp = COMBAT.dummyHp) {
  return {
    id,
    x,
    y,
    radius: COMBAT.dummyRadius,
    maxHp: hp,
    hp,
    alive: true,
    respawnAt: 0,
    hitFlash: 0, // segundos restantes do brilho de dano
  };
}

export function createDummies() {
  return COMBAT.dummySpawns.map((p, i) => createDummy(i + 1, p.x, p.y));
}

export function createProjectile({ x, y, targetId, speed, damage }) {
  return { x, y, targetId, speed, damage, px: x, py: y, radius: COMBAT.projectileRadius };
}
