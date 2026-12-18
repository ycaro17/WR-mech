/**
 * Testes de unidade da Etapa 1. Rodam em Node, sem navegador:
 *
 *   node --test tests/*.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ARENA,
  CHARACTERS,
  DIFFICULTY_PRESETS,
  MIN_PHASE_MS,
  SETTINGS_SCHEMA,
  defaultSettings,
  resolveAttackTiming,
  resolveGameplayParams,
  sanitizeSettings,
} from '../js/config/balance.js';
import { Store, STORAGE_VERSION, loadSettings, saveSettings } from '../js/core/storage.js';
import { Game } from '../js/core/game.js';
import { SceneManager } from '../js/core/scene-manager.js';
import { Renderer } from '../js/render/renderer.js';

/* ------------------------------------------------------------------ */
/* Configuração e ajustes                                              */
/* ------------------------------------------------------------------ */

test('ajustes: valores padrão são completos e válidos', () => {
  const d = defaultSettings();
  assert.deepEqual(Object.keys(d).sort(), Object.keys(SETTINGS_SCHEMA).sort());
  assert.deepEqual(sanitizeSettings(d), d);
  assert.equal(d.attackMode, 'traditional'); // opção A como padrão
});

test('ajustes: lixo vira padrão, números são limitados, chaves extras caem', () => {
  const out = sanitizeSettings({
    attackMode: 'inexistente',
    difficulty: 42,
    characterSpeed: 99,
    targetSpeed: -5,
    enemySkillFrequency: 'rápido',
    windupOverrideMs: 5,
    backswingOverrideMs: null,
    soundVolume: NaN,
    vibration: 'sim',
    hack: true,
  });
  assert.equal(out.attackMode, 'traditional');
  assert.equal(out.difficulty, 'normal');
  assert.equal(out.characterSpeed, SETTINGS_SCHEMA.characterSpeed.max);
  assert.equal(out.targetSpeed, SETTINGS_SCHEMA.targetSpeed.min);
  assert.equal(out.enemySkillFrequency, 1);
  assert.equal(out.windupOverrideMs, SETTINGS_SCHEMA.windupOverrideMs.min);
  assert.equal(out.backswingOverrideMs, null);
  assert.equal(out.soundVolume, 0.7);
  assert.equal(out.vibration, true);
  assert.equal('hack' in out, false);
});

test('ajustes: entrada que não é objeto resulta nos padrões', () => {
  for (const bad of [null, undefined, 'x', 12, []]) {
    assert.deepEqual(sanitizeSettings(bad), defaultSettings());
  }
});

test('ataque: cada personagem tem cadência própria', () => {
  const cycles = Object.values(CHARACTERS).map((c) => resolveAttackTiming(c).cycleMs);
  assert.equal(new Set(cycles).size, Object.keys(CHARACTERS).length);
  const marksman = resolveAttackTiming(CHARACTERS.marksman);
  assert.equal(marksman.windupMs, 240);
  assert.equal(marksman.backswingMs, 360);
  assert.equal(marksman.cycleMs, 600);
});

test('ataque: overrides do jogador e attackSpeed são aplicados', () => {
  const c = CHARACTERS.marksman;
  const o = resolveAttackTiming(c, { windupOverrideMs: 100, backswingOverrideMs: 200 });
  assert.equal(o.windupMs, 100);
  assert.equal(o.backswingMs, 200);

  const fast = resolveAttackTiming(c, {}, 2);
  assert.equal(fast.windupMs, 120);
  assert.equal(fast.backswingMs, 180);

  const floor = resolveAttackTiming(c, { windupOverrideMs: 50 }, 10);
  assert.equal(floor.windupMs, MIN_PHASE_MS);
});

test('ataque: override nulo usa o valor do personagem', () => {
  const t = resolveAttackTiming(CHARACTERS.artillery, { windupOverrideMs: null, backswingOverrideMs: null });
  assert.equal(t.windupMs, CHARACTERS.artillery.windupMs);
  assert.equal(t.backswingMs, CHARACTERS.artillery.backswingMs);
});

test('parâmetros de jogo combinam ajustes e dificuldade', () => {
  const p = resolveGameplayParams({
    character: 'skirmisher',
    difficulty: 'hard',
    characterSpeed: 1.2,
    targetSpeed: 1.5,
    enemySkillFrequency: 2,
    attackMode: 'guided',
  });
  assert.equal(p.character.id, 'skirmisher');
  assert.equal(p.attackMode, 'guided');
  assert.ok(Math.abs(p.moveSpeed - CHARACTERS.skirmisher.moveSpeed * 1.2) < 1e-9);
  assert.ok(Math.abs(p.targetSpeedMultiplier - 1.5 * DIFFICULTY_PRESETS.hard.targetSpeed) < 1e-9);
  assert.ok(Math.abs(p.enemySkillFrequencyMultiplier - 2 * DIFFICULTY_PRESETS.hard.enemySkillFrequency) < 1e-9);
  assert.equal(p.attack.windupMs, CHARACTERS.skirmisher.windupMs);
});

test('dificuldades ficam ordenadas de fácil a extremo', () => {
  const order = ['easy', 'normal', 'hard', 'extreme'].map((k) => DIFFICULTY_PRESETS[k]);
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i].targetSpeed > order[i - 1].targetSpeed);
    assert.ok(order[i].enemySkillFrequency > order[i - 1].enemySkillFrequency);
    assert.ok(order[i].telegraphTime < order[i - 1].telegraphTime);
  }
});

/* ------------------------------------------------------------------ */
/* Armazenamento                                                       */
/* ------------------------------------------------------------------ */

function fakeBackend(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

const throwingBackend = {
  getItem() {
    throw new Error('bloqueado');
  },
  setItem() {
    throw new Error('bloqueado');
  },
  removeItem() {
    throw new Error('bloqueado');
  },
};

test('storage: grava e lê entre instâncias (persistência)', () => {
  const backend = fakeBackend();
  const a = new Store(backend);
  assert.equal(a.set('bootCount', 3), true);
  const b = new Store(backend);
  assert.equal(b.get('bootCount', 0), 3);
  assert.equal(b.persistent, true);
});

test('storage: backend bloqueado cai para memória sem lançar erro', () => {
  const s = new Store(throwingBackend);
  assert.equal(s.set('x', 1), false);
  assert.equal(s.get('x', 0), 1); // continua funcionando na sessão
  assert.equal(s.persistent, false);
  s.remove('x');
  assert.equal(s.get('x', 'vazio'), 'vazio');
});

test('storage: sem backend usa só memória', () => {
  const s = new Store(null);
  s.set('a', { n: 1 });
  assert.deepEqual(s.get('a'), { n: 1 });
  assert.equal(s.persistent, false);
});

test('storage: dado corrompido ou de versão futura volta ao fallback', () => {
  const backend = fakeBackend({
    'wrmt:ruim': '{nao é json',
    'wrmt:futuro': JSON.stringify({ v: STORAGE_VERSION + 5, d: 'novo' }),
    'wrmt:sem-envelope': JSON.stringify({ a: 1 }),
  });
  const s = new Store(backend);
  assert.equal(s.get('ruim', 'fb'), 'fb');
  assert.equal(s.get('futuro', 'fb'), 'fb');
  assert.equal(s.get('sem-envelope', 'fb'), 'fb');
});

test('storage: ajustes salvos são recarregados e validados', () => {
  const backend = fakeBackend();
  const s1 = new Store(backend);
  saveSettings(s1, { ...defaultSettings(), attackMode: 'guided', difficulty: 'hard', characterSpeed: 9 });
  const s2 = new Store(backend);
  const loaded = loadSettings(s2);
  assert.equal(loaded.attackMode, 'guided');
  assert.equal(loaded.difficulty, 'hard');
  assert.equal(loaded.characterSpeed, SETTINGS_SCHEMA.characterSpeed.max);
});

test('storage: ajustes corrompidos no disco viram padrões', () => {
  const backend = fakeBackend({ 'wrmt:settings': JSON.stringify({ v: 1, d: 'lixo' }) });
  assert.deepEqual(loadSettings(new Store(backend)), defaultSettings());
});

/* ------------------------------------------------------------------ */
/* Loop do jogo                                                        */
/* ------------------------------------------------------------------ */

function makeLoop() {
  let cb = null;
  let id = 0;
  return {
    raf: (f) => {
      cb = f;
      id += 1;
      return id;
    },
    caf: () => {
      cb = null;
    },
    get pending() {
      return cb !== null;
    },
    frame(ts) {
      const f = cb;
      cb = null;
      assert.ok(f, 'nenhum quadro agendado');
      f(ts);
    },
  };
}

function makeGame(overrides = {}) {
  const loop = makeLoop();
  const calls = { update: 0, render: 0, alphas: [] };
  const scenes = {
    update() {
      calls.update += 1;
    },
    render(_r, alpha) {
      calls.render += 1;
      calls.alphas.push(alpha);
    },
  };
  const game = new Game({ scenes, renderer: {}, raf: loop.raf, caf: loop.caf, ...overrides });
  return { game, loop, calls };
}

/** Roda `seconds` de relógio a `hz` quadros por segundo, a partir de t0. */
function run(loop, hz, seconds, t0 = 1000) {
  const step = 1000 / hz;
  const n = Math.round(seconds * hz);
  loop.frame(t0); // primeiro quadro só marca o relógio
  for (let i = 1; i <= n; i += 1) loop.frame(t0 + i * step);
  return t0 + n * step;
}

for (const hz of [30, 60, 90, 120, 144]) {
  test(`loop: 1 s a ${hz} Hz gera 60 ticks (±1)`, () => {
    const { game, loop, calls } = makeGame();
    game.start();
    run(loop, hz, 1);
    assert.ok(Math.abs(calls.update - 60) <= 1, `ticks = ${calls.update}`);
    assert.equal(game.stats.ticks, calls.update);
  });
}

test('loop: alpha de interpolação fica entre 0 e 1', () => {
  const { game, loop, calls } = makeGame();
  game.start();
  run(loop, 144, 1);
  assert.ok(calls.alphas.length > 0);
  for (const a of calls.alphas) assert.ok(a >= 0 && a < 1, `alpha = ${a}`);
});

test('loop: dt entregue às cenas é sempre 1/60', () => {
  const dts = [];
  const loop = makeLoop();
  const game = new Game({
    scenes: { update: (dt) => dts.push(dt), render() {} },
    renderer: {},
    raf: loop.raf,
    caf: loop.caf,
  });
  game.start();
  run(loop, 45, 1);
  assert.ok(dts.length > 0);
  for (const dt of dts) assert.equal(dt, 1 / 60);
});

test('loop: quadro enorme é limitado (sem espiral da morte)', () => {
  const { game, loop, calls } = makeGame({ maxCatchUpTicks: 5 });
  game.start();
  loop.frame(1000);
  loop.frame(1016.7);
  const before = calls.update;
  loop.frame(1016.7 + 5000); // 5 s de atraso
  assert.equal(calls.update - before, 5);
  assert.ok(game.stats.droppedTicks > 0);
  // Depois do descarte o acúmulo não passa de um passo.
  loop.frame(1016.7 + 5000 + 16.7);
  assert.ok(calls.update - before <= 6);
});

test('loop: pausar para o agendamento e retomar não compensa o tempo parado', () => {
  const { game, loop, calls } = makeGame();
  game.start();
  run(loop, 60, 0.5);
  const ticksBeforePause = calls.update;

  game.pause('visibility');
  assert.equal(loop.pending, false, 'pausa deve cancelar o requestAnimationFrame');
  assert.equal(game.paused, true);

  game.resume('visibility');
  assert.equal(loop.pending, true);
  // 10 minutos depois: o primeiro quadro só marca o relógio.
  const tResume = 1000 + 600000;
  loop.frame(tResume);
  assert.equal(calls.update, ticksBeforePause, 'não pode haver salto de ticks');
  loop.frame(tResume + 16.7);
  assert.ok(calls.update - ticksBeforePause <= 1);
});

test('loop: com vários motivos de pausa só retoma quando todos saem', () => {
  const { game, loop } = makeGame();
  game.start();
  game.pause('visibility');
  game.pause('orientation');
  game.resume('visibility');
  assert.equal(game.paused, true);
  assert.equal(loop.pending, false);
  game.resume('orientation');
  assert.equal(game.paused, false);
  assert.equal(loop.pending, true);
});

test('loop: iniciar já pausado não agenda quadros até retomar', () => {
  const { game, loop } = makeGame();
  game.pause('orientation');
  game.start();
  assert.equal(loop.pending, false);
  game.resume('orientation');
  assert.equal(loop.pending, true);
});

test('loop: onPauseChange informa motivo e estado', () => {
  const events = [];
  const { game } = makeGame({ onPauseChange: (r, p) => events.push([r, p]) });
  game.start();
  game.pause('manual');
  game.pause('manual'); // repetido: ignorado
  game.resume('manual');
  game.resume('manual'); // repetido: ignorado
  assert.deepEqual(events, [
    ['manual', true],
    ['manual', false],
  ]);
});

test('loop: maxFps limita a renderização sem afetar a lógica', () => {
  const { game, loop, calls } = makeGame({ maxFps: 60 });
  game.start();
  run(loop, 120, 1);
  assert.ok(Math.abs(calls.update - 60) <= 1);
  assert.ok(calls.render >= 55 && calls.render <= 65, `renders = ${calls.render}`);
});

test('loop: sem maxFps renderiza todo quadro', () => {
  const { game, loop, calls } = makeGame();
  game.start();
  run(loop, 120, 1);
  assert.ok(calls.render >= 118, `renders = ${calls.render}`);
});

test('loop: medidores de fps e tps', () => {
  const { game, loop } = makeGame();
  game.start();
  run(loop, 60, 2);
  assert.ok(Math.abs(game.stats.fps - 60) <= 2, `fps = ${game.stats.fps}`);
  assert.ok(Math.abs(game.stats.tps - 60) <= 2, `tps = ${game.stats.tps}`);
});

test('loop: erro em uma cena para o jogo e avisa onError', () => {
  const errors = [];
  const loop = makeLoop();
  const game = new Game({
    scenes: {
      update() {
        throw new Error('falha de teste');
      },
      render() {},
    },
    renderer: {},
    raf: loop.raf,
    caf: loop.caf,
    onError: (e) => errors.push(e),
  });
  game.start();
  loop.frame(1000);
  loop.frame(1020);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'falha de teste');
  assert.equal(game.running, false);
  assert.equal(loop.pending, false);
});

/* ------------------------------------------------------------------ */
/* Cenas                                                               */
/* ------------------------------------------------------------------ */

test('cenas: ciclo de vida enter/exit na ordem certa', () => {
  const log = [];
  const mk = (name) => () => ({
    enter: (p) => log.push(`${name}:enter:${p.x ?? '-'}`),
    exit: () => log.push(`${name}:exit`),
    update: () => log.push(`${name}:update`),
    render: () => log.push(`${name}:render`),
  });
  const sm = new SceneManager({});
  sm.register('a', mk('a')).register('b', mk('b'));
  sm.change('a', { x: 1 });
  sm.update(1 / 60);
  sm.render({}, 0.5);
  sm.change('b');
  assert.deepEqual(log, ['a:enter:1', 'a:update', 'a:render', 'a:exit', 'b:enter:-']);
  assert.equal(sm.currentName, 'b');
});

test('cenas: nome desconhecido gera erro claro e mantém a cena atual', () => {
  const sm = new SceneManager({});
  sm.register('a', () => ({ update() {}, render() {} }));
  sm.change('a');
  assert.throws(() => sm.change('nao-existe'), /Cena desconhecida/);
  assert.equal(sm.currentName, 'a');
});

test('cenas: sem cena ativa update e render não quebram', () => {
  const sm = new SceneManager({});
  sm.update(1 / 60);
  sm.render({}, 0);
  sm.resize({});
});

/* ------------------------------------------------------------------ */
/* Renderizador / câmera                                               */
/* ------------------------------------------------------------------ */

function fakeCtx() {
  const noop = () => {};
  const gradient = { addColorStop: noop };
  return new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => gradient;
        return noop;
      },
      set: () => true,
    },
  );
}

function fakeCanvas(w, h) {
  return { clientWidth: w, clientHeight: h, width: 0, height: 0, getContext: () => fakeCtx() };
}

function makeRenderer(w, h, dpr = 1, maxDpr = 2) {
  const canvas = fakeCanvas(w, h);
  const renderer = new Renderer(canvas, {
    maxDpr,
    getDevicePixelRatio: () => dpr,
    createLayer: (pw, ph) => ({ width: pw, height: ph, getContext: () => fakeCtx() }),
  });
  return { canvas, renderer };
}

const FULL_W = ARENA.width + ARENA.margin * 2;
const FULL_H = ARENA.height + ARENA.margin * 2;

test('renderizador: arena 16:9 cabe inteira e fica centralizada em várias telas', () => {
  const screens = [
    [844, 390], // iPhone paisagem
    [915, 412], // Android grande
    [740, 360], // Android compacto
    [1366, 768], // notebook
    [1920, 1080], // desktop
    [1024, 768], // tablet 4:3
  ];
  for (const [w, h] of screens) {
    const { renderer: r } = makeRenderer(w, h);
    const left = r.worldToScreen(0, 0);
    const right = r.worldToScreen(ARENA.width, ARENA.height);
    assert.ok(left.x >= -0.001 && left.y >= -0.001, `${w}x${h}: início fora da tela`);
    assert.ok(right.x <= w + 0.001 && right.y <= h + 0.001, `${w}x${h}: fim fora da tela`);
    // centralizada
    assert.ok(Math.abs(left.x - (w - right.x)) < 0.01);
    assert.ok(Math.abs(left.y - (h - right.y)) < 0.01);
    // escala = a mais restritiva
    assert.ok(Math.abs(r.scale - Math.min(w / FULL_W, h / FULL_H)) < 1e-9);
  }
});

test('renderizador: mundo e tela são conversões inversas', () => {
  const { renderer: r } = makeRenderer(844, 390, 3);
  for (const [x, y] of [[0, 0], [640, 360], [1280, 720], [123.4, 567.8]]) {
    const s = r.worldToScreen(x, y);
    const w = r.screenToWorld(s.x, s.y);
    assert.ok(Math.abs(w.x - x) < 1e-9 && Math.abs(w.y - y) < 1e-9);
  }
});

test('renderizador: densidade de pixels é limitada pelo teto', () => {
  const { canvas, renderer } = makeRenderer(844, 390, 3, 2);
  assert.equal(renderer.deviceDpr, 3);
  assert.equal(renderer.dpr, 2);
  assert.equal(canvas.width, 844 * 2);
  assert.equal(canvas.height, 390 * 2);

  const low = makeRenderer(844, 390, 1, 2);
  assert.equal(low.renderer.dpr, 1);
  assert.equal(low.canvas.width, 844);
});

test('renderizador: resize detecta mudança e recalcula', () => {
  const { canvas, renderer } = makeRenderer(800, 400);
  assert.equal(renderer.resize(), false); // nada mudou
  canvas.clientWidth = 1000;
  canvas.clientHeight = 500;
  assert.equal(renderer.resize(), true);
  assert.equal(canvas.width, 1000);
  assert.ok(Math.abs(renderer.scale - Math.min(1000 / FULL_W, 500 / FULL_H)) < 1e-9);
});

test('renderizador: tela com tamanho zero não quebra', () => {
  const { renderer } = makeRenderer(0, 0);
  assert.ok(renderer.scale > 0);
  assert.ok(Number.isFinite(renderer.offsetX));
});
