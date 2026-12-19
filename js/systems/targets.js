/**
 * Seleção de alvos.
 *
 *  - Sem alvo selecionado: ataca o alvo vivo MAIS PRÓXIMO dentro do alcance.
 *  - Com alvo selecionado: só ataca esse alvo. Se ele sair do alcance, o
 *    ataque não sai, mas a seleção continua (você mantém o foco).
 *  - A seleção termina quando o alvo morre, quando você desmarca ou quando
 *    seleciona outro.
 *
 * O alcance é medido até a borda do alvo (distância entre centros menos o raio
 * do alvo), como no jogo.
 */

import { distance } from './collision.js';

/** Está ao alcance? `range` é o alcance do ataque, medido até a borda do alvo. */
export function inRange(player, target, range) {
  return distance(player.x, player.y, target.x, target.y) <= range + target.radius;
}

/** Alvos vivos ordenados do mais próximo ao mais distante (empate: menor id). */
export function aliveByDistance(player, targets) {
  return targets
    .filter((t) => t.alive)
    .map((t) => ({ t, d: distance(player.x, player.y, t.x, t.y) }))
    .sort((a, b) => a.d - b.d || a.t.id - b.t.id)
    .map((e) => e.t);
}

export class TargetSelector {
  constructor() {
    this.selectedId = null;
  }

  get locked() {
    return this.selectedId !== null;
  }

  select(id, targets) {
    const t = targets.find((x) => x.id === id && x.alive);
    this.selectedId = t ? t.id : null;
    return t || null;
  }

  clear() {
    this.selectedId = null;
  }

  /** Alterna: do mais próximo ao mais distante, voltando ao primeiro. */
  cycle(player, targets) {
    const list = aliveByDistance(player, targets);
    if (list.length === 0) {
      this.selectedId = null;
      return null;
    }
    const i = list.findIndex((t) => t.id === this.selectedId);
    const next = list[(i + 1) % list.length]; // i = -1 (nada selecionado) => primeiro
    this.selectedId = next.id;
    return next;
  }

  /**
   * Quem o ataque deve acertar agora.
   * @returns {{target:object|null, selected:object|null, outOfRange:boolean}}
   *   target: alvo atacável agora (ou null); selected: alvo mantido (ou null);
   *   outOfRange: há alvo mantido, mas fora do alcance.
   */
  resolve(player, targets, range) {
    if (this.selectedId !== null) {
      const sel = targets.find((t) => t.id === this.selectedId && t.alive);
      if (!sel) {
        this.selectedId = null; // morreu ou sumiu: volta ao automático
      } else if (inRange(player, sel, range)) {
        return { target: sel, selected: sel, outOfRange: false };
      } else {
        return { target: null, selected: sel, outOfRange: true };
      }
    }
    const nearest = aliveByDistance(player, targets).find((t) => inRange(player, t, range)) || null;
    return { target: nearest, selected: null, outOfRange: false };
  }
}
