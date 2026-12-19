/**
 * Testes da seleção de alvos.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { TargetSelector, aliveByDistance, inRange } from '../js/systems/targets.js';

const player = { x: 0, y: 0 };
const dummy = (id, x, y, alive = true) => ({ id, x, y, radius: 26, alive });

test('alcance é medido até a borda do alvo', () => {
  const t = dummy(1, 500, 0);
  assert.equal(inRange(player, t, 474), true, 'exatamente na borda');
  assert.equal(inRange(player, t, 473), false);
});

test('automático: escolhe o mais próximo dentro do alcance', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 400, 0), dummy(2, 200, 0), dummy(3, 300, 0)];
  const r = s.resolve(player, ts, 520);
  assert.equal(r.target.id, 2);
  assert.equal(r.selected, null);
  assert.equal(r.outOfRange, false);
});

test('automático: ignora mortos e alvos fora do alcance; empate vai para o menor id', () => {
  const s = new TargetSelector();
  assert.equal(s.resolve(player, [dummy(1, 100, 0, false), dummy(2, 300, 0)], 520).target.id, 2);
  assert.equal(s.resolve(player, [dummy(1, 900, 0)], 520).target, null);
  assert.equal(s.resolve(player, [dummy(5, 0, 200), dummy(3, 200, 0)], 520).target.id, 3);
});

test('mantido: continua no alvo escolhido mesmo com outro mais perto', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 150, 0), dummy(2, 400, 0)];
  s.select(2, ts);
  assert.equal(s.locked, true);
  const r = s.resolve(player, ts, 520);
  assert.equal(r.target.id, 2);
  assert.equal(r.selected.id, 2);
});

test('mantido: fora do alcance não ataca, mas a seleção continua', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 150, 0), dummy(2, 900, 0)];
  s.select(2, ts);
  const r = s.resolve(player, ts, 520);
  assert.equal(r.target, null);
  assert.equal(r.outOfRange, true);
  assert.equal(r.selected.id, 2);
  assert.equal(s.selectedId, 2, 'não troca sozinho para o mais perto');
});

test('mantido: volta ao automático quando o alvo morre', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 150, 0), dummy(2, 400, 0)];
  s.select(2, ts);
  ts[1].alive = false;
  const r = s.resolve(player, ts, 520);
  assert.equal(s.selectedId, null);
  assert.equal(r.target.id, 1);
});

test('selecionar um alvo morto ou inexistente não seleciona nada', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 150, 0, false)];
  assert.equal(s.select(1, ts), null);
  assert.equal(s.select(99, ts), null);
  assert.equal(s.selectedId, null);
});

test('alternar: do mais próximo ao mais distante, voltando ao primeiro', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 700, 0), dummy(2, 200, 0), dummy(3, 450, 0)];
  assert.equal(s.cycle(player, ts).id, 2, 'primeiro toque: o mais próximo');
  assert.equal(s.cycle(player, ts).id, 3);
  assert.equal(s.cycle(player, ts).id, 1);
  assert.equal(s.cycle(player, ts).id, 2, 'volta ao início');
});

test('alternar: pula mortos e limpa quando não há alvos', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 200, 0), dummy(2, 300, 0, false), dummy(3, 400, 0)];
  assert.equal(s.cycle(player, ts).id, 1);
  assert.equal(s.cycle(player, ts).id, 3);
  ts[0].alive = false;
  ts[2].alive = false;
  assert.equal(s.cycle(player, ts), null);
  assert.equal(s.selectedId, null);
});

test('alternar funciona com alvo fora do alcance (para poder mantê-lo)', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 200, 0), dummy(2, 1000, 0)];
  s.cycle(player, ts);
  assert.equal(s.cycle(player, ts).id, 2);
});

test('limpar volta ao automático', () => {
  const s = new TargetSelector();
  const ts = [dummy(1, 200, 0)];
  s.select(1, ts);
  s.clear();
  assert.equal(s.locked, false);
  assert.equal(s.resolve(player, ts, 520).selected, null);
});

test('ordem por distância usa a posição atual do personagem', () => {
  const ts = [dummy(1, 100, 0), dummy(2, -300, 0)];
  assert.deepEqual(aliveByDistance({ x: 0, y: 0 }, ts).map((t) => t.id), [1, 2]);
  assert.deepEqual(aliveByDistance({ x: -400, y: 0 }, ts).map((t) => t.id), [2, 1]);
});
