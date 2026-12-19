/**
 * Testes do mundo de combate: projétil, dano, morte, movimento e os modos A e B.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { CombatWorld } from '../js/systems/combat.js';
import { stepMovement } from '../js/systems/movement.js';
import { pushOutOfCircle, circlesOverlap, distance } from '../js/systems/collision.js';
import { ARENA, CHARACTERS, COMBAT, defaultSettings, resolveGameplayParams } from '../js/config/balance.js';

const DT = 1 / 60;
const TICK_MS = 1000 / 60 + 0.5;

function makeWorld(patch = {}) {
  const settings = { ...defaultSettings(), ...patch };
  const world = new CombatWorld({ getParams: () => resolveGameplayParams(settings) });
  return { world, settings };
}
const idle = { move: { x: 0, y: 0, magnitude: 0 }, attackHeld: false, attackPressed: false };
const frame = (over = {}) => ({ ...idle, ...over });

function run(world, n, fn = () => ({})) {
  const log = [];
  for (let i = 0; i < n; i += 1) log.push(...world.update(DT, frame(fn(i, world))));
  return log;
}
const ofType = (log, type) => log.filter((e) => e.type === type);
const near = (a, b, eps = TICK_MS) => Math.abs(a - b) <= eps;

/** Coloca o personagem a `d` unidades do boneco 1, à esquerda dele. */
function placeNear(world, id = 1, d = 300) {
  const t = world.dummy(id);
  world.player.x = world.player.px = t.x - d;
  world.player.y = world.player.py = t.y;
}

test('combate: o mundo nasce com 3 bonecos vivos e o personagem na posição inicial', () => {
  const { world } = makeWorld();
  assert.equal(world.dummies.length, COMBAT.dummySpawns.length);
  assert.ok(world.dummies.every((d) => d.alive && d.hp === COMBAT.dummyHp));
  assert.equal(world.player.x, COMBAT.playerStart.x);
});

test('combate: projétil leva distância / velocidade para chegar e causa o dano do personagem', () => {
  const { world } = makeWorld();
  placeNear(world, 1, 300);
  const t = world.dummy(1);
  const log = run(world, 60, () => ({ attackHeld: true }));
  const fired = ofType(log, 'attack-fired')[0];
  const hit = ofType(log, 'damage')[0];
  assert.ok(fired && hit);
  const expected = ((distance(world.player.x, world.player.y, t.x, t.y) - t.radius) / CHARACTERS.marksman.projectileSpeed) * 1000;
  assert.ok(near(hit.t - fired.t, expected, 2 * TICK_MS), `voo = ${hit.t - fired.t}, esperado ${expected}`);
  assert.equal(hit.amount, CHARACTERS.marksman.attackDamage);
  assert.equal(t.hp, COMBAT.dummyHp - CHARACTERS.marksman.attackDamage * ofType(log, 'damage').length);
  assert.equal(world.stats.damageDealt, CHARACTERS.marksman.attackDamage * ofType(log, 'damage').length);
});

test('combate: corpo a corpo (sem projétil) causa dano na hora do disparo', () => {
  const { world } = makeWorld({ character: 'skirmisher' });
  placeNear(world, 1, 200);
  const log = run(world, 40, () => ({ attackHeld: true }));
  const fired = ofType(log, 'attack-fired')[0];
  const hit = ofType(log, 'damage')[0];
  assert.equal(hit.t, fired.t);
  assert.equal(hit.amount, CHARACTERS.skirmisher.attackDamage);
  assert.equal(world.projectiles.length, 0);
});

test('combate: o boneco morre, a seleção é limpa e ele renasce com a vida cheia', () => {
  const { world } = makeWorld();
  placeNear(world, 1, 300);
  world.selector.select(1, world.dummies);
  world.dummy(1).hp = CHARACTERS.marksman.attackDamage; // um golpe mata
  let log = run(world, 60, () => ({ attackHeld: true }));
  const died = ofType(log, 'dummy-died')[0];
  assert.ok(died, 'deveria morrer');
  assert.equal(world.dummy(1).alive, false);
  assert.equal(world.selector.selectedId, null);
  assert.equal(world.stats.kills, 1);

  // para de atacar e espera o renascimento
  log = run(world, 100, () => ({}));
  const back = ofType(log, 'dummy-respawned')[0];
  assert.ok(back, 'deveria renascer');
  assert.ok(near(back.t - died.t, COMBAT.dummyRespawnMs, 2 * TICK_MS), `renasceu após ${back.t - died.t}`);
  assert.equal(world.dummy(1).hp, COMBAT.dummyHp);
  assert.equal(world.dummy(1).alive, true);
});

test('combate: projétil sem alvo vivo some sem causar dano', () => {
  const { world } = makeWorld();
  placeNear(world, 1, 400);
  run(world, 20, () => ({ attackHeld: true }));
  assert.ok(world.projectiles.length >= 1);
  const hpBefore = world.dummy(1).hp;
  world.dummy(1).alive = false;
  world.dummy(1).respawnAt = Infinity;
  const log = run(world, 5);
  assert.equal(ofType(log, 'projectile-fizzled').length >= 1, true);
  assert.equal(world.projectiles.length, 0);
  assert.equal(world.dummy(1).hp, hpBefore);
});

test('modo A: mover no wind-up cancela o ataque e o personagem anda na hora', () => {
  const { world } = makeWorld();
  placeNear(world, 1, 300);
  run(world, 4, () => ({ attackHeld: true }));
  assert.equal(world.attack.phase, 'windup');
  const x0 = world.player.x;
  const log = run(world, 3, () => ({ attackHeld: true, move: { x: -1, y: 0, magnitude: 1 } }));
  assert.equal(ofType(log, 'attack-cancelled').length, 1);
  assert.equal(world.projectiles.length, 0);
  assert.ok(world.player.x < x0 - 10, 'andou');
  assert.equal(world.stats.damageDealt, 0);
});

test('modo B: no wind-up o personagem fica parado e anda no instante do dano', () => {
  const { world } = makeWorld({ attackMode: 'guided' });
  placeNear(world, 1, 300);
  const x0 = world.player.x;
  const push = { attackHeld: true, move: { x: -1, y: 0, magnitude: 1 } };
  let moved = false;
  let firedAtTick = -1;
  for (let i = 0; i < 40; i += 1) {
    const evs = world.update(DT, frame(push));
    if (evs.some((e) => e.type === 'attack-fired')) firedAtTick = i;
    if (firedAtTick < 0 && world.player.x !== x0) moved = true;
  }
  assert.equal(moved, false, 'parado durante todo o wind-up');
  assert.ok(firedAtTick > 10, `disparou no passo ${firedAtTick}`);
  assert.ok(world.player.x < x0 - 20, 'andou depois do dano');
  assert.equal(world.stats.damageDealt > 0 || world.projectiles.length > 0, true, 'o ataque não foi cancelado');
});

test('movimento: a velocidade é proporcional à intensidade do joystick', () => {
  const { world } = makeWorld();
  world.player.x = world.player.px = 300;
  world.player.y = world.player.py = 360;
  run(world, 30, () => ({ move: { x: 1, y: 0, magnitude: 1 } }));
  const full = world.player.x - 300;
  world.player.x = world.player.px = 300;
  run(world, 30, () => ({ move: { x: 0.5, y: 0, magnitude: 0.5 } }));
  const half = world.player.x - 300;
  assert.ok(Math.abs(half / full - 0.5) < 0.02, `razão = ${half / full}`);
  assert.ok(Math.abs(full - CHARACTERS.marksman.moveSpeed * 0.5) < 3);
});

test('movimento: diagonal com intensidade 1 anda na mesma velocidade que reta', () => {
  const p1 = { x: 100, y: 100, px: 0, py: 0, radius: 20, facingX: 1, facingY: 0 };
  const p2 = { ...p1 };
  stepMovement(p1, { x: 1, y: 0, magnitude: 1 }, 300, 0.1);
  const d = Math.SQRT1_2;
  stepMovement(p2, { x: d, y: d, magnitude: 1 }, 300, 0.1);
  assert.ok(Math.abs(distance(100, 100, p1.x, p1.y) - distance(100, 100, p2.x, p2.y)) < 1e-6);
});

test('movimento: fica dentro da arena e não atravessa bonecos', () => {
  const { world } = makeWorld();
  world.player.x = world.player.px = 40;
  run(world, 120, () => ({ move: { x: -1, y: 0, magnitude: 1 } }));
  assert.ok(world.player.x >= world.player.radius);
  run(world, 400, () => ({ move: { x: 0, y: -1, magnitude: 1 } }));
  assert.ok(world.player.y >= world.player.radius);

  placeNear(world, 1, 200);
  run(world, 200, () => ({ move: { x: 1, y: 0, magnitude: 1 } }));
  const t = world.dummy(1);
  assert.ok(!circlesOverlap(world.player.x, world.player.y, world.player.radius - 0.5, t.x, t.y, t.radius - 0.5), 'sem sobreposição');
});

test('alvo mantido fora do alcance: não ataca; ao chegar perto, ataca', () => {
  const { world } = makeWorld();
  world.player.x = world.player.px = 400;
  world.player.y = world.player.py = 360;
  world.selector.select(3, world.dummies); // o boneco distante
  let log = run(world, 60, () => ({ attackHeld: true }));
  assert.equal(ofType(log, 'attack-start').length, 0);
  assert.equal(world.resolved.outOfRange, true);
  assert.equal(world.attack.blocked, 'out-of-range');
  assert.equal(world.selector.selectedId, 3, 'mantém a seleção');

  const t = world.dummy(3);
  world.player.x = world.player.px = t.x - 300;
  world.player.y = world.player.py = t.y;
  log = run(world, 30, () => ({ attackHeld: true }));
  assert.equal(ofType(log, 'attack-start')[0].targetId, 3);
});

test('automático: ataca o mais próximo e troca de alvo quando ele morre', () => {
  const { world } = makeWorld();
  world.player.x = world.player.px = 760;
  world.player.y = world.player.py = 330;
  const a = world.dummy(1);
  const b = world.dummy(2);
  const nearest = distance(760, 330, a.x, a.y) < distance(760, 330, b.x, b.y) ? a : b;
  const other = nearest === a ? b : a;
  const log = run(world, 40, () => ({ attackHeld: true }));
  assert.equal(ofType(log, 'attack-start')[0].targetId, nearest.id);
  nearest.hp = 1;
  const log2 = run(world, 200, () => ({ attackHeld: true }));
  assert.ok(ofType(log2, 'dummy-died').length >= 1);
  assert.ok(ofType(log2, 'attack-start').some((e) => e.targetId === other.id), 'passou a atacar o outro');
});

test('combate: comandos de alvo (alternar, selecionar, limpar) chegam pelo frame', () => {
  const { world } = makeWorld();
  world.update(DT, frame({ targetCycle: true }));
  const first = world.selector.selectedId;
  assert.ok(first);
  world.update(DT, frame({ targetCycle: true }));
  assert.notEqual(world.selector.selectedId, first);
  world.update(DT, frame({ selectId: 3 }));
  assert.equal(world.selector.selectedId, 3);
  world.update(DT, frame({ targetClear: true }));
  assert.equal(world.selector.selectedId, null);
});

test('combate: é determinístico (mesma entrada, mesmo resultado)', () => {
  const sim = () => {
    const { world } = makeWorld();
    placeNear(world, 1, 350);
    const log = run(world, 300, (i) => ({ attackHeld: true, move: i % 90 > 60 ? { x: -0.7, y: 0.2, magnitude: 0.73 } : { x: 0, y: 0, magnitude: 0 } }));
    return JSON.stringify({ log, hp: world.dummies.map((d) => d.hp), p: [world.player.x, world.player.y] });
  };
  assert.equal(sim(), sim());
});

test('combate: 6 s de ataque parado causam o dano esperado pela cadência', () => {
  const { world } = makeWorld();
  placeNear(world, 1, 300);
  const log = run(world, 360, () => ({ attackHeld: true }));
  const hits = ofType(log, 'damage').length;
  assert.ok(hits >= 9 && hits <= 10, `acertos = ${hits}`);
});

test('colisão: empurrar para fora de um círculo', () => {
  const m = { x: 10, y: 0, radius: 20 };
  assert.equal(pushOutOfCircle(m, { x: 0, y: 0, radius: 26 }), true);
  assert.ok(Math.abs(m.x - 46) < 1e-9);
  const far = { x: 200, y: 0, radius: 20 };
  assert.equal(pushOutOfCircle(far, { x: 0, y: 0, radius: 26 }), false);
});

test('arena: os bonecos iniciais estão dentro da arena e dois ao alcance do Atirador, um fora', () => {
  const { world } = makeWorld();
  for (const d of world.dummies) {
    assert.ok(d.x > d.radius && d.x < ARENA.width - d.radius && d.y > d.radius && d.y < ARENA.height - d.radius);
  }
  const start = world.player;
  const range = CHARACTERS.marksman.attackRange;
  const inside = world.dummies.filter((d) => distance(start.x, start.y, d.x, d.y) - d.radius <= range);
  assert.equal(inside.length, 2);
});
