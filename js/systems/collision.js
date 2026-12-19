/**
 * Geometria de colisão (círculos). Sem dependências: usada por projéteis,
 * movimento e, nas próximas etapas, habilidades e áreas de dano.
 */

export function distance(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

/** Os dois círculos se tocam ou se sobrepõem? */
export function circlesOverlap(ax, ay, ar, bx, by, br) {
  return distance(ax, ay, bx, by) <= ar + br;
}

/**
 * Empurra o círculo `mover` (objeto com x, y, radius) para fora do círculo
 * `solid`. Devolve true se houve ajuste.
 */
export function pushOutOfCircle(mover, solid) {
  const dx = mover.x - solid.x;
  const dy = mover.y - solid.y;
  const dist = Math.hypot(dx, dy);
  const min = mover.radius + solid.radius;
  if (dist >= min) return false;
  if (dist === 0) {
    mover.x = solid.x + min; // sobrepostos exatamente: empurra para a direita
    return true;
  }
  mover.x = solid.x + (dx / dist) * min;
  mover.y = solid.y + (dy / dist) * min;
  return true;
}

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
