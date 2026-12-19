/**
 * Testes de unidade do layout dos controles (Etapa 2):
 * destro/canhoto, tamanho, transparência e ajustes por controle.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveControlsLayout } from '../js/ui/controls-layout.js';
import { defaultSettings, sanitizeSettings, sanitizeOverrides } from '../js/config/balance.js';

const SCREENS = [
  [740, 360],
  [800, 360],
  [844, 390],
  [932, 430],
  [1024, 768],
  [1366, 768],
  [1920, 1080],
];
const settings = (patch = {}) => sanitizeSettings({ ...defaultSettings(), ...patch });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const ids = ['attack', 'skill1', 'skill2', 'skill3', 'target', 'cancel'];

test('layout destro: ações à direita, joystick à esquerda', () => {
  for (const [w, h] of SCREENS) {
    const L = resolveControlsLayout({ width: w, height: h }, settings());
    assert.equal(L.actionSide, 'right');
    assert.equal(L.moveSide, 'left');
    for (const id of ids) assert.ok(L.controls[id].cx > w / 2, `${w}x${h}: ${id} na metade direita`);
    assert.ok(L.zone.x === 0 && near(L.zone.w, w / 2));
    assert.ok(L.joystick.restX < w / 2);
  }
});

test('layout canhoto: espelho exato do destro (botões, joystick e zona)', () => {
  for (const [w, h] of SCREENS) {
    const R = resolveControlsLayout({ width: w, height: h }, settings({ handedness: 'right' }));
    const Lf = resolveControlsLayout({ width: w, height: h }, settings({ handedness: 'left' }));
    assert.equal(Lf.actionSide, 'left');
    for (const id of ids) {
      assert.ok(near(Lf.controls[id].cx, w - R.controls[id].cx), `${w}x${h} ${id}: cx espelhado`);
      assert.ok(near(Lf.controls[id].cy, R.controls[id].cy), `${id}: cy igual`);
      assert.ok(near(Lf.controls[id].size, R.controls[id].size), `${id}: mesmo tamanho`);
    }
    assert.ok(near(Lf.joystick.restX, w - R.joystick.restX));
    assert.ok(near(Lf.zone.x, w - R.zone.x - R.zone.w));
    assert.ok(near(Lf.joystick.radius, R.joystick.radius));
  }
});

test('layout: espelhar respeita áreas seguras diferentes de cada lado (notch)', () => {
  const safe = { top: 0, left: 47, right: 47, bottom: 21 };
  const R = resolveControlsLayout({ width: 932, height: 430, safe }, settings());
  const Lf = resolveControlsLayout({ width: 932, height: 430, safe }, settings({ handedness: 'left' }));
  for (const id of ids) {
    const c = R.controls[id];
    assert.ok(c.cx + c.size / 2 <= 932 - 47 + 1e-6, `${id} não invade a área segura direita`);
    assert.ok(c.cy + c.size / 2 <= 430 - 21 + 1e-6, `${id} não invade a barra de gestos`);
    assert.ok(Lf.controls[id].cx - Lf.controls[id].size / 2 >= 47 - 1e-6, `${id} (canhoto) respeita a esquerda`);
  }
});

test('layout: botões com pelo menos 46 px (ataque 56 px) em qualquer tela', () => {
  for (const [w, h] of SCREENS) {
    for (const hand of ['right', 'left']) {
      const L = resolveControlsLayout({ width: w, height: h }, settings({ handedness: hand }));
      assert.ok(L.controls.attack.size >= 56, `${w}x${h}: ataque ${L.controls.attack.size}`);
      for (const id of ['skill1', 'skill2', 'skill3', 'target', 'cancel']) {
        assert.ok(L.controls[id].size >= 46, `${w}x${h}: ${id} ${L.controls[id].size}`);
      }
    }
  }
});

test('layout: botões não se sobrepõem (tamanhos 70% a 120%)', () => {
  for (const [w, h] of SCREENS) {
    for (const scale of [0.7, 0.85, 1, 1.2]) {
      for (const hand of ['right', 'left']) {
        const L = resolveControlsLayout({ width: w, height: h }, settings({ controlsScale: scale, handedness: hand }));
        for (let i = 0; i < ids.length; i += 1) {
          for (let j = i + 1; j < ids.length; j += 1) {
            const a = L.controls[ids[i]];
            const b = L.controls[ids[j]];
            const gap = Math.hypot(a.cx - b.cx, a.cy - b.cy) - (a.size + b.size) / 2;
            assert.ok(gap >= 0, `${w}x${h} x${scale} ${hand}: ${ids[i]}/${ids[j]} sobrepostos (folga ${gap.toFixed(1)})`);
          }
        }
      }
    }
  }
});

test('layout: tudo dentro da tela, mesmo com tamanho 140% e ajustes extremos', () => {
  const overrides = {
    attack: { dx: 40, dy: -40, scale: 1.6 },
    skill1: { dx: -40, dy: 40 },
    cancel: { dx: 999, dy: 999 },
  };
  for (const [w, h] of SCREENS) {
    for (const hand of ['right', 'left']) {
      const L = resolveControlsLayout(
        { width: w, height: h },
        settings({ controlsScale: 1.4, handedness: hand, controlOverrides: overrides }),
      );
      for (const id of ids) {
        const c = L.controls[id];
        assert.ok(c.cx - c.size / 2 >= -1e-6 && c.cx + c.size / 2 <= w + 1e-6, `${w}x${h} ${id} horizontal`);
        assert.ok(c.cy - c.size / 2 >= -1e-6 && c.cy + c.size / 2 <= h + 1e-6, `${w}x${h} ${id} vertical`);
      }
    }
  }
});

test('layout: tamanho global escala os botões e o joystick', () => {
  const small = resolveControlsLayout({ width: 932, height: 430 }, settings({ controlsScale: 0.8 }));
  const big = resolveControlsLayout({ width: 932, height: 430 }, settings({ controlsScale: 1.3 }));
  assert.ok(big.controls.attack.size > small.controls.attack.size);
  assert.ok(big.controls.skill1.size > small.controls.skill1.size);
  assert.ok(big.joystick.radius > small.joystick.radius);
});

test('layout: transparência global e por controle se combinam e ficam entre 0,15 e 1', () => {
  const L = resolveControlsLayout(
    { width: 932, height: 430 },
    settings({ controlsOpacity: 0.8, controlOverrides: { skill1: { opacity: 0.5 }, joystick: { opacity: 0.25 } } }),
  );
  assert.ok(near(L.controls.attack.opacity, 0.8));
  assert.ok(near(L.controls.skill1.opacity, 0.4));
  assert.ok(near(L.joystick.opacity, 0.2));
  const low = resolveControlsLayout({ width: 932, height: 430 }, settings({ controlsOpacity: 0.3, controlOverrides: { attack: { opacity: 0.2 } } }));
  assert.ok(low.controls.attack.opacity >= 0.15);
});

test('layout: ajuste de posição move só aquele controle e espelha sozinho para canhotos', () => {
  const base = resolveControlsLayout({ width: 932, height: 430 }, settings());
  const moved = resolveControlsLayout(
    { width: 932, height: 430 },
    settings({ controlOverrides: { attack: { dx: 5, dy: 3 } } }),
  );
  assert.ok(moved.controls.attack.cx < base.controls.attack.cx, 'dx positivo = para dentro da tela');
  assert.ok(moved.controls.attack.cy < base.controls.attack.cy, 'dy positivo = para cima');
  assert.ok(near(moved.controls.skill1.cx, base.controls.skill1.cx), 'habilidades não acompanham');

  const leftBase = resolveControlsLayout({ width: 932, height: 430 }, settings({ handedness: 'left' }));
  const leftMoved = resolveControlsLayout(
    { width: 932, height: 430 },
    settings({ handedness: 'left', controlOverrides: { attack: { dx: 5, dy: 3 } } }),
  );
  assert.ok(leftMoved.controls.attack.cx > leftBase.controls.attack.cx, 'canhoto: para dentro é para a direita');
  assert.ok(near(leftMoved.controls.attack.cx - leftBase.controls.attack.cx, base.controls.attack.cx - moved.controls.attack.cx));
});

test('layout: ajuste de tamanho de um controle não altera os outros', () => {
  const base = resolveControlsLayout({ width: 932, height: 430 }, settings());
  const o = resolveControlsLayout({ width: 932, height: 430 }, settings({ controlOverrides: { skill2: { scale: 1.5 } } }));
  assert.ok(o.controls.skill2.size > base.controls.skill2.size);
  assert.ok(near(o.controls.skill1.size, base.controls.skill1.size));
});

test('layout: alcance da mira dentro dos limites e igual para destro e canhoto', () => {
  for (const [w, h] of SCREENS) {
    const a = resolveControlsLayout({ width: w, height: h }, settings());
    const b = resolveControlsLayout({ width: w, height: h }, settings({ handedness: 'left' }));
    assert.ok(a.aim.maxDrag >= 64 && a.aim.maxDrag <= 170);
    assert.equal(a.aim.maxDrag, b.aim.maxDrag);
  }
});

test('ajustes: novos campos de controles têm padrão e são validados', () => {
  const d = defaultSettings();
  assert.equal(d.handedness, 'right');
  assert.equal(d.touchControls, 'auto');
  assert.equal(d.controlsScale, 1);
  assert.deepEqual(d.controlOverrides, {});
  const bad = sanitizeSettings({ handedness: 'x', controlsScale: 9, controlsOpacity: -1, touchControls: 3 });
  assert.equal(bad.handedness, 'right');
  assert.equal(bad.controlsScale, 1.4);
  assert.equal(bad.controlsOpacity, 0.3);
  assert.equal(bad.touchControls, 'auto');
});

test('ajustes: defaultSettings devolve objetos independentes (sem estado compartilhado)', () => {
  const a = defaultSettings();
  a.controlOverrides.attack = { dx: 3 };
  assert.deepEqual(defaultSettings().controlOverrides, {});
});

test('ajustes: overrides inválidos são limpos e valores são limitados', () => {
  const clean = sanitizeOverrides({
    attack: { dx: 999, dy: -999, scale: 0.1, opacity: 5, lixo: 1 },
    desconhecido: { dx: 1 },
    skill1: 'texto',
    skill2: { dx: NaN, scale: '2' },
    skill3: { dx: 2 },
  });
  assert.deepEqual(clean.attack, { dx: 40, dy: -40, scale: 0.6, opacity: 1 });
  assert.equal('desconhecido' in clean, false);
  assert.equal('skill1' in clean, false);
  assert.equal('skill2' in clean, false);
  assert.deepEqual(clean.skill3, { dx: 2 });
  assert.deepEqual(sanitizeOverrides(null), {});
  assert.deepEqual(sanitizeOverrides([1, 2]), {});
});
