/**
 * Testes da máquina de estados do ataque (kite / orb walking).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { AttackSystem, Phase } from '../js/systems/attack.js';
import { COMBAT } from '../js/config/balance.js';

const DT = 1000 / 60;
const TICK = DT + 0.5; // tolerância de um passo

function make({ mode = 'traditional', windupMs = 240, backswingMs = 360 } = {}) {
  const cfg = { mode, windupMs, backswingMs };
  const sys = new AttackSystem({
    getTiming: () => ({ windupMs: cfg.windupMs, backswingMs: cfg.backswingMs }),
    getMode: () => cfg.mode,
  });
  return { sys, cfg };
}

const ctx = (over = {}) => ({
  moveMagnitude: 0,
  held: false,
  pressed: false,
  resolved: { target: { id: 1 }, selected: null, outOfRange: false },
  isAlive: () => true,
  ...over,
});

/** Avança `n` passos; `fn(i, sys)` devolve o contexto parcial de cada passo. */
function run(sys, n, fn = () => ({})) {
  const log = [];
  for (let i = 0; i < n; i += 1) {
    for (const e of sys.update(DT, ctx(fn(i, sys)))) log.push(e);
  }
  return log;
}
const ofType = (log, type) => log.filter((e) => e.type === type);
const near = (a, b, eps = TICK) => Math.abs(a - b) <= eps;

test('ataque: parado, o dano sai no wind-up e o próximo só depois do ciclo completo', () => {
  const { sys } = make();
  const log = run(sys, 120, () => ({ held: true })); // 2 s
  const starts = ofType(log, 'attack-start');
  const fired = ofType(log, 'attack-fired');
  assert.ok(fired.length >= 3, `disparos = ${fired.length}`);
  assert.ok(near(fired[0].t - starts[0].t, 240), `wind-up = ${fired[0].t - starts[0].t}`);
  assert.ok(near(starts[1].t - starts[0].t, 600), `ciclo = ${starts[1].t - starts[0].t}`);
  assert.ok(near(fired[1].t - fired[0].t, 600));
});

test('ataque: cadência sem deriva em 10 ataques seguidos', () => {
  const { sys } = make();
  const log = run(sys, 60 * 7, () => ({ held: true }));
  const fired = ofType(log, 'attack-fired');
  assert.ok(fired.length >= 10, `disparos = ${fired.length}`);
  for (let i = 1; i < 10; i += 1) {
    assert.ok(near(fired[i].t - fired[0].t, i * 600, 20), `disparo ${i}: ${fired[i].t - fired[0].t} vs ${i * 600}`);
  }
});

test('ataque: mover no wind-up cancela, sem dano e sem gastar a recarga', () => {
  const { sys } = make();
  let log = run(sys, 4, () => ({ held: true })); // começa e prepara
  assert.equal(sys.phase, Phase.WINDUP);
  log = run(sys, 1, () => ({ held: true, moveMagnitude: 0.6 }));
  const cancelled = ofType(log, 'attack-cancelled');
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].reason, 'move');
  assert.ok(cancelled[0].remainingMs > 100, 'faltava bastante para o dano');
  assert.equal(sys.stats.fired, 0);
  assert.equal(sys.readyAt, 0, 'não gastou a recarga');
  // Parou: pode atacar de novo na hora.
  log = run(sys, 2, () => ({ held: true }));
  assert.equal(ofType(log, 'attack-start').length, 1);
});

test('ataque: movimento abaixo do limiar de intenção não cancela', () => {
  const { sys } = make();
  const log = run(sys, 30, (i) => ({ held: true, moveMagnitude: i > 3 ? COMBAT.moveIntentThreshold - 0.01 : 0 }));
  assert.equal(ofType(log, 'attack-cancelled').length, 0);
  assert.equal(ofType(log, 'attack-fired').length, 1);
});

test('ataque: movimento no limiar conta como intenção', () => {
  const { sys } = make();
  const log = run(sys, 10, (i) => ({ held: true, moveMagnitude: i > 3 ? COMBAT.moveIntentThreshold : 0 }));
  assert.equal(ofType(log, 'attack-cancelled').length, 1);
});

test('kite: mover depois do dano cancela a recuperação, e o ataque já tinha saído', () => {
  const { sys } = make();
  let log = run(sys, 17, () => ({ held: true })); // até depois do disparo (~267 ms)
  assert.equal(ofType(log, 'attack-fired').length, 1);
  assert.equal(sys.phase, Phase.BACKSWING);
  log = run(sys, 1, () => ({ held: true, moveMagnitude: 1 }));
  const bc = ofType(log, 'backswing-cancelled');
  assert.equal(bc.length, 1);
  assert.ok(bc[0].remainingMs > 250 && bc[0].remainingMs < 360, `restante = ${bc[0].remainingMs}`);
  assert.equal(sys.phase, Phase.IDLE);
  assert.equal(sys.stats.backswingCancelled, 1);
  assert.equal(sys.stats.cancelled, 0, 'não é ataque cancelado');
});

test('kite: cancelar a recuperação NÃO adianta o próximo ataque', () => {
  const { sys } = make();
  run(sys, 17, () => ({ held: true }));
  const startOfFirst = sys.startT;
  // anda um pouco e para, com o ataque segurado
  const log = run(sys, 40, (i) => ({ held: true, moveMagnitude: i < 3 ? 1 : 0 }));
  const starts = ofType(log, 'attack-start');
  assert.equal(starts.length, 1, 'só o segundo ataque cabe nessa janela');
  assert.ok(starts[0].t >= startOfFirst + 600 - 0.01, `começou em ${starts[0].t}, antes do ciclo (${startOfFirst + 600})`);
  assert.ok(near(starts[0].t, startOfFirst + 600), 'e logo que o ciclo acaba');
});

test('kite: ficar parado a recuperação inteira conta como tempo perdido', () => {
  const { sys } = make();
  const log = run(sys, 45, () => ({ held: false, pressed: false })); // nada acontece
  assert.equal(ofType(log, 'backswing-completed').length, 0);
  const { sys: s2 } = make();
  run(s2, 1, () => ({ pressed: true }));
  const log2 = run(s2, 45, () => ({}));
  assert.equal(ofType(log2, 'attack-fired').length, 1);
  assert.equal(ofType(log2, 'backswing-completed').length, 1);
  assert.equal(s2.stats.backswingCompleted, 1);
});

test('kite perfeito: andar na recuperação e parar para atacar mantém a cadência do ciclo', () => {
  const { sys } = make();
  const log = run(sys, 60 * 4, (i, s) => {
    // anda enquanto recupera, para quando está pronto
    const walking = s.phase === Phase.BACKSWING || (s.phase === Phase.IDLE && s.cooldownRemainingMs > 40);
    return { held: true, moveMagnitude: walking ? 1 : 0 };
  });
  const fired = ofType(log, 'attack-fired');
  assert.ok(fired.length >= 6, `disparos = ${fired.length}`);
  assert.ok(near(fired[3].t - fired[2].t, 600, 40));
  assert.ok(sys.stats.backswingCancelled >= 5);
  assert.equal(sys.stats.cancelled, 0);
});

test('ataque: o dano tem prioridade se o movimento chega no passo do ponto de dano', () => {
  const { sys } = make();
  let fired = false;
  let cancelledAttack = false;
  let backswingCancelled = false;
  for (let i = 0; i < 40; i += 1) {
    const willFire = sys.phase === Phase.WINDUP && sys.t + DT >= sys.fireAt;
    const evs = sys.update(DT, ctx({ held: true, moveMagnitude: willFire ? 1 : 0 }));
    for (const e of evs) {
      if (e.type === 'attack-fired') fired = true;
      if (e.type === 'attack-cancelled') cancelledAttack = true;
      if (e.type === 'backswing-cancelled') backswingCancelled = true;
    }
    if (fired) break;
  }
  assert.equal(fired, true);
  assert.equal(cancelledAttack, false);
  assert.equal(backswingCancelled, true);
});

test('modo A: com o joystick empurrado o ataque não começa; ao soltar, começa', () => {
  const { sys } = make();
  let log = run(sys, 10, () => ({ held: true, moveMagnitude: 1 }));
  assert.equal(ofType(log, 'attack-start').length, 0);
  assert.equal(sys.blocked, 'moving');
  log = run(sys, 3, () => ({ held: true }));
  assert.equal(ofType(log, 'attack-start').length, 1);
});

test('modo B (guiado): o movimento durante o wind-up fica em buffer e o ataque não cancela', () => {
  const { sys } = make({ mode: 'guided' });
  const log = run(sys, 14, () => ({ held: true, moveMagnitude: 1 })); // empurrando desde o começo
  assert.equal(ofType(log, 'attack-start').length, 1, 'no modo B começa mesmo com o joystick empurrado');
  assert.equal(sys.phase, Phase.WINDUP);
  assert.equal(sys.movementLocked, true, 'parado durante o wind-up');
  assert.equal(ofType(log, 'attack-cancelled').length, 0);
});

test('modo B: no instante do dano o movimento começa (recuperação cancelada no mesmo passo)', () => {
  const { sys } = make({ mode: 'guided' });
  const log = run(sys, 25, () => ({ held: true, moveMagnitude: 1 }));
  const fired = ofType(log, 'attack-fired');
  const bc = ofType(log, 'backswing-cancelled');
  assert.equal(fired.length, 1);
  assert.equal(fired[0].wasBuffered, true);
  assert.equal(bc.length, 1);
  assert.equal(bc[0].t, fired[0].t, 'mesmo passo');
  assert.equal(sys.movementLocked, false);
});

test('modo B: soltar o joystick antes do dano descarta o movimento guardado', () => {
  const { sys } = make({ mode: 'guided' });
  const log = run(sys, 40, (i) => ({ held: true, moveMagnitude: i >= 2 && i < 8 ? 1 : 0 }));
  const fired = ofType(log, 'attack-fired');
  assert.equal(fired.length >= 1, true);
  assert.equal(ofType(log, 'backswing-cancelled').length, 0, 'não andou: soltou antes');
  assert.ok(ofType(log, 'backswing-completed').length >= 1);
});

test('modo B: movimento travado só durante o wind-up', () => {
  const { sys } = make({ mode: 'guided' });
  const flags = [];
  run(sys, 40, () => {
    flags.push(sys.movementLocked);
    return { held: true, moveMagnitude: 0 };
  });
  assert.ok(flags.some(Boolean));
  const idleLock = sys.phase !== Phase.WINDUP && sys.movementLocked;
  assert.equal(idleLock, false);
});

test('buffer: apertar um instante antes de ficar pronto ainda ataca', () => {
  const { sys } = make();
  run(sys, 17, () => ({ held: true })); // dispara
  const ready = sys.readyAt;
  // espera até faltarem ~70 ms e toca (sem segurar)
  while (sys.readyAt - sys.t > 70) sys.update(DT, ctx());
  sys.update(DT, ctx({ pressed: true }));
  let started = null;
  for (let i = 0; i < 12 && !started; i += 1) {
    started = sys.update(DT, ctx()).find((e) => e.type === 'attack-start');
  }
  assert.ok(started, 'o toque no buffer deve gerar um ataque');
  assert.ok(near(started.t, ready, 2 * TICK));
});

test('buffer: apertar cedo demais (além do buffer) é ignorado', () => {
  const { sys } = make();
  run(sys, 17, () => ({ held: true }));
  sys.update(DT, ctx({ pressed: true }));
  const log = run(sys, 25, () => ({})); // solta e espera
  assert.equal(ofType(log, 'attack-start').length, 0);
});

test('ataque: alvo perdido durante o wind-up cancela', () => {
  const { sys } = make();
  run(sys, 4, () => ({ held: true }));
  const log = run(sys, 1, () => ({ held: true, isAlive: () => false }));
  const c = ofType(log, 'attack-cancelled');
  assert.equal(c.length, 1);
  assert.equal(c[0].reason, 'target-lost');
});

test('ataque: sem alvo ou fora de alcance não começa e informa o motivo ao tocar', () => {
  const { sys } = make();
  let log = run(sys, 3, () => ({ pressed: true, held: true, resolved: { target: null, selected: null, outOfRange: false } }));
  assert.equal(ofType(log, 'attack-start').length, 0);
  assert.equal(sys.blocked, 'no-target');
  assert.equal(ofType(log, 'attack-blocked')[0].reason, 'no-target');

  log = run(sys, 3, () => ({ pressed: true, held: true, resolved: { target: null, selected: { id: 3 }, outOfRange: true } }));
  assert.equal(sys.blocked, 'out-of-range');
  assert.equal(ofType(log, 'attack-blocked')[0].reason, 'out-of-range');

  log = run(sys, 3, () => ({ held: true, resolved: { target: null, selected: null, outOfRange: false } }));
  assert.equal(ofType(log, 'attack-blocked').length, 0, 'segurar sem tocar não repete o aviso');
});

test('ataque: cada personagem tem a própria cadência; mudar os tempos vale só para o próximo ataque', () => {
  const fast = make({ windupMs: 150, backswingMs: 250 });
  const slow = make({ windupMs: 380, backswingMs: 520 });
  const f = ofType(run(fast.sys, 120, () => ({ held: true })), 'attack-fired');
  const s = ofType(run(slow.sys, 120, () => ({ held: true })), 'attack-fired');
  assert.ok(f.length > s.length);
  assert.ok(near(f[1].t - f[0].t, 400));
  assert.ok(near(s[1].t - s[0].t, 900));

  const { sys, cfg } = make();
  run(sys, 4, () => ({ held: true }));
  cfg.windupMs = 480; // muda no meio do ataque
  const fired = ofType(run(sys, 20, () => ({ held: true })), 'attack-fired')[0];
  assert.ok(near(fired.t - sys.startT, 240), 'o ataque em andamento usa o tempo com que começou');
});

test('ataque: tempo ocioso só conta fora do wind-up e sem intenção de mover', () => {
  const { sys } = make();
  run(sys, 60, () => ({})); // 1 s parado sem atacar
  assert.ok(near(sys.stats.idleMs, 1000, 20));
  const before = sys.stats.idleMs;
  run(sys, 30, () => ({ moveMagnitude: 1 }));
  assert.equal(sys.stats.idleMs, before, 'andando não é ocioso');
});

test('ataque: cancelAll interrompe a preparação', () => {
  const { sys } = make();
  run(sys, 4, () => ({ held: true }));
  sys.cancelAll('forced');
  assert.equal(sys.phase, Phase.IDLE);
  assert.equal(sys.stats.cancelled, 1);
});

test('ataque: progresso do ciclo e recarga restante', () => {
  const { sys } = make();
  assert.equal(sys.cycleProgress, 1);
  run(sys, 8, () => ({ held: true }));
  assert.ok(sys.cycleProgress > 0 && sys.cycleProgress < 0.5);
  run(sys, 60, () => ({}));
  assert.equal(sys.cycleProgress, 1);
  assert.equal(sys.cooldownRemainingMs, 0);
});
