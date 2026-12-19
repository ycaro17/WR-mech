/**
 * Testes de unidade do sistema de entrada (Etapa 2).
 *   node --test tests/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { Input, aimVector, analogStick } from '../js/core/input.js';
import { CONTROLS } from '../js/config/balance.js';

const R = 100; // raio de teste, em px
const J = CONTROLS.joystick;
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/* ------------------------------------------------------------------ */
/* Joystick analógico                                                  */
/* ------------------------------------------------------------------ */

test('analógico: dentro da zona morta não há movimento', () => {
  for (const d of [0, 1, 5, J.deadzone * R * 0.99]) {
    const r = analogStick(d, 0, R, J);
    assert.equal(r.magnitude, 0, `deslocamento ${d}`);
    assert.equal(r.x, 0);
    assert.equal(r.y, 0);
  }
});

test('analógico: velocidade máxima só com deslocamento completo', () => {
  assert.ok(near(analogStick(R, 0, R, J).magnitude, 1));
  assert.ok(near(analogStick(R * 3, 0, R, J).magnitude, 1)); // além do raio satura em 1
  for (const frac of [0.15, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
    const m = analogStick(R * frac, 0, R, J).magnitude;
    assert.ok(m < 1, `${frac * 100}% do raio não pode dar velocidade máxima (deu ${m})`);
  }
});

test('analógico: intensidade progressiva (estritamente crescente depois da zona morta)', () => {
  let prev = -1;
  for (let pct = 5; pct <= 100; pct += 5) {
    const m = analogStick((R * pct) / 100, 0, R, J).magnitude;
    assert.ok(m >= prev, `não pode diminuir: ${pct}% deu ${m} < ${prev}`);
    if (pct > J.deadzone * 100 + 1) assert.ok(m > prev, `deve crescer: ${pct}%`);
    prev = m;
  }
});

test('analógico: metade do raio dá bem menos que metade da velocidade (resposta fina perto do centro)', () => {
  const half = analogStick(R * 0.5, 0, R, J).magnitude;
  assert.ok(half > 0.1 && half < 0.4, `meia distância = ${half}`);
});

test('analógico: sem degrau ao sair da zona morta', () => {
  const just = analogStick(R * (J.deadzone + 0.005), 0, R, J).magnitude;
  assert.ok(just < 0.01, `logo depois da zona morta = ${just}`);
});

test('analógico: diagonais naturais (mesma intensidade de um movimento reto)', () => {
  for (const frac of [0.3, 0.5, 0.8, 1]) {
    const straight = analogStick(R * frac, 0, R, J).magnitude;
    const d = (R * frac) / Math.SQRT2;
    const diag = analogStick(d, d, R, J);
    assert.ok(near(diag.magnitude, straight), `diagonal ${frac}: ${diag.magnitude} vs ${straight}`);
    assert.ok(near(diag.x, diag.y), 'x e y iguais a 45°');
    assert.ok(near(Math.hypot(diag.x, diag.y), diag.magnitude));
  }
});

test('analógico: diagonal completa tem comprimento 1, nunca 1,41', () => {
  const r = analogStick(R, R, R, J);
  assert.ok(near(Math.hypot(r.x, r.y), 1));
  assert.ok(Math.abs(r.x) < 0.75 && Math.abs(r.y) < 0.75);
});

test('analógico: a direção segue o dedo em qualquer ângulo (sem encaixe em 8 direções)', () => {
  for (const deg of [0, 7, 22.5, 33, 45, 78, 90, 123, 180, 211, 270, 301, 359]) {
    const a = (deg * Math.PI) / 180;
    const r = analogStick(Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8, R, J);
    const ang = Math.atan2(r.y, r.x);
    const diff = Math.abs(Math.atan2(Math.sin(ang - a), Math.cos(ang - a)));
    assert.ok(diff < 1e-9, `${deg}°: erro de ${diff} rad`);
  }
});

test('analógico: zona morta é radial (um eixo pequeno não é cortado)', () => {
  // Dedo bem deslocado em X com um pouco de Y: Y não pode ser zerado.
  const r = analogStick(R * 0.9, R * 0.05, R, J);
  assert.ok(r.y > 0);
});

test('analógico: transborda além do raio e informa quanto (base segue o dedo)', () => {
  const r = analogStick(150, 0, R, J);
  assert.equal(r.overflow, 50);
  assert.equal(r.raw, 1);
});

test('analógico: raio inválido ou deslocamento zero não quebra', () => {
  for (const radius of [0, -5, NaN]) {
    assert.deepEqual(analogStick(10, 10, radius, J), { x: 0, y: 0, magnitude: 0, raw: 0, overflow: 0 });
  }
  assert.equal(analogStick(0, 0, R, J).magnitude, 0);
});

test('analógico: a sensibilidade (raio efetivo menor) chega ao máximo com menos deslocamento', () => {
  const normal = analogStick(60, 0, R, J).magnitude;
  const sensitive = analogStick(60, 0, R / 1.5, J).magnitude;
  assert.ok(sensitive > normal);
});

/* ------------------------------------------------------------------ */
/* Mira por arrasto                                                    */
/* ------------------------------------------------------------------ */

test('mira: direção normalizada e alcance proporcional ao arraste', () => {
  const a = aimVector(60, 80, 200, { sensitivity: 1, tapDragPx: 16 });
  assert.ok(near(a.dirX, 0.6) && near(a.dirY, 0.8));
  assert.ok(near(a.power, 0.5));
  assert.equal(a.isTap, false);
});

test('mira: arraste curto é toque (lançamento rápido)', () => {
  assert.equal(aimVector(5, 5, 200, { tapDragPx: 16 }).isTap, true);
  assert.equal(aimVector(0, 0, 200, { tapDragPx: 16 }).isTap, true);
  assert.equal(aimVector(20, 0, 200, { tapDragPx: 16 }).isTap, false);
});

test('mira: sensibilidade amplia o efeito do arraste e o alcance satura em 1', () => {
  const base = aimVector(50, 0, 200, { sensitivity: 1 }).power;
  const high = aimVector(50, 0, 200, { sensitivity: 2 }).power;
  assert.ok(near(high, base * 2));
  assert.equal(aimVector(900, 0, 200, { sensitivity: 1 }).power, 1);
});

/* ------------------------------------------------------------------ */
/* Estado de entrada                                                   */
/* ------------------------------------------------------------------ */

const mk = () => new Input({ now: () => 0 });

test('entrada: setStick guarda o vetor, a frente e limita o comprimento a 1', () => {
  const i = mk();
  i.setStick(0.3, -0.4, 10);
  assert.ok(near(i.move.magnitude, 0.5));
  assert.ok(near(i.facing.x, 0.6) && near(i.facing.y, -0.8));
  i.setStick(3, 4, 11);
  assert.ok(near(i.move.magnitude, 1));
  i.setStick(0, 0, 12);
  assert.equal(i.move.magnitude, 0);
  assert.ok(near(i.facing.x, 0.6), 'a frente não zera ao soltar');
});

test('entrada: toque curto (pressionar e soltar no mesmo passo) não se perde', () => {
  const i = mk();
  i.press('attack', 100);
  i.release('attack', 104);
  const ev = i.poll(116);
  assert.deepEqual(ev.map((e) => e.type), ['press', 'release']);
  assert.equal(i.counts.attack, 1);
  assert.equal(i.poll(133).length, 0, 'a fila é esvaziada');
});

test('entrada: pressionar duas vezes seguidas só vale uma', () => {
  const i = mk();
  assert.equal(i.press('attack', 1), true);
  assert.equal(i.press('attack', 2), false);
  assert.equal(i.poll(3).length, 1);
});

test('entrada: habilidade com mira lança na direção e alcance certos', () => {
  const i = mk();
  i.setStick(1, 0, 1);
  i.skillDown('skill1', 5, 'touch');
  i.skillAim('skill1', 0, -1, 0.7, { active: true, cancelling: false });
  assert.equal(i.getAim('skill1').active, true);
  const ev = i.skillUp('skill1', 9);
  assert.equal(ev.type, 'cast');
  assert.ok(near(ev.dirY, -1) && ev.power === 0.7 && ev.quick === false);
  assert.equal(i.counts.skill1, 1);
  assert.equal(i.held.skill1, false);
  assert.equal(i.getAim('skill1').active, false);
});

test('entrada: soltar sobre o cancelar não lança', () => {
  const i = mk();
  i.skillDown('skill2', 1, 'touch');
  i.skillAim('skill2', 1, 0, 0.9, { active: true, cancelling: true });
  const ev = i.skillUp('skill2', 2);
  assert.equal(ev.type, 'cancel');
  assert.equal(i.counts.skill2, 0);
  assert.equal(i.counts.cancel, 1);
});

test('entrada: toque rápido lança na última direção de movimento', () => {
  const i = mk();
  i.setStick(0, 0.8, 1); // andou para baixo
  i.setStick(0, 0, 2);
  i.skillDown('skill3', 3);
  const ev = i.skillUp('skill3', 4);
  assert.equal(ev.quick, true);
  assert.ok(near(ev.dirX, 0) && near(ev.dirY, 1));
  assert.equal(ev.power, 1);
});

test('entrada: o mesmo botão de habilidade não aceita dois dedos', () => {
  const i = mk();
  assert.equal(i.skillDown('skill1', 1), true);
  assert.equal(i.skillDown('skill1', 2), false);
});

test('entrada: cancelar a habilidade segurada (Esc) e depois soltar a tecla não lança', () => {
  const i = mk();
  i.skillDown('skill1', 1, 'keyboard');
  assert.equal(i.cancelAllSkills(2), true);
  assert.equal(i.skillUp('skill1', 3), null);
  const types = i.poll(4).map((e) => e.type);
  assert.deepEqual(types, ['skill-down', 'cancel']);
});

test('entrada: teclado usa o resolvedor de mira do mouse e cai no lançamento rápido sem ele', () => {
  const i = mk();
  i.aimResolver = () => ({ dirX: 0, dirY: 1, power: 0.5 });
  i.skillDown('skill1', 1, 'keyboard');
  assert.equal(i.getAim('skill1').active, true);
  const ev = i.skillUp('skill1', 2);
  assert.ok(ev.dirY === 1 && ev.power === 0.5 && ev.quick === false);

  i.aimResolver = null;
  i.skillDown('skill2', 3, 'keyboard');
  assert.equal(i.skillUp('skill2', 4).quick, true);
});

test('entrada: liberar tudo cancela habilidades (sem lançar), solta ataque e zera movimento', () => {
  const i = mk();
  i.setStick(0.5, 0.5, 1);
  i.press('attack', 2);
  i.skillDown('skill1', 3);
  i.skillAim('skill1', 1, 0, 1, { active: true });
  i.releaseAll(4);
  assert.equal(i.move.magnitude, 0);
  assert.equal(i.held.attack, false);
  assert.equal(i.held.skill1, false);
  const ev = i.poll(5);
  assert.ok(ev.some((e) => e.type === 'cancel' && e.id === 'skill1' && e.forced));
  assert.ok(ev.some((e) => e.type === 'release' && e.id === 'attack' && e.forced));
  assert.equal(ev.filter((e) => e.type === 'cast').length, 0);
  assert.equal(i.counts.cancel, 0, 'liberação forçada não conta como cancelamento do jogador');
});

test('entrada: latência mede do horário do evento até o passo de lógica', () => {
  const i = mk();
  i.press('attack', 100);
  i.release('attack', 110);
  i.poll(120);
  assert.equal(i.latency.samples, 2);
  assert.ok(near(i.latency.avg, 15));
  assert.equal(i.latency.max, 20);

  i.setStick(1, 0, 200);
  i.poll(212);
  assert.equal(i.latency.last, 12);
  assert.equal(i.latency.samples, 3);
});

test('entrada: latência interna mede da chegada ao jogo até o passo de lógica', () => {
  let clock = 0;
  const i = new Input({ now: () => clock });
  clock = 130; // o evento (horário 100) só chegou ao jogo em 130
  i.press('attack', 100);
  clock = 140;
  i.poll(140);
  assert.equal(i.latency.last, 40, 'total desde o horário original');
  assert.equal(i.latency.internal.last, 10, 'interna desde a chegada');
  clock = 200;
  i.setStick(1, 0, 150); // horário 150, chegou em 200
  clock = 212;
  i.poll(212);
  assert.equal(i.latency.last, 62);
  assert.equal(i.latency.internal.last, 12);
  assert.ok(i.latency.internal.avg < i.latency.avg);
});

test('entrada: latência nunca é negativa', () => {
  const i = mk();
  i.press('attack', 500);
  i.poll(400);
  assert.equal(i.latency.last, 0);
});

/* ------------------------------------------------------------------ */
/* Teclado                                                             */
/* ------------------------------------------------------------------ */

class FakeTarget {
  constructor() {
    this.map = new Map();
  }
  addEventListener(type, fn) {
    this.map.set(type, [...(this.map.get(type) || []), fn]);
  }
  removeEventListener(type, fn) {
    this.map.set(type, (this.map.get(type) || []).filter((f) => f !== fn));
  }
  fire(type, props = {}) {
    const ev = { type, timeStamp: props.timeStamp ?? 0, preventDefault() { ev.prevented = true; }, ...props };
    for (const fn of this.map.get(type) || []) fn(ev);
    return ev;
  }
}

test('teclado: setas movem, diagonal tem intensidade 1 (não 1,41)', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'ArrowRight' });
  assert.deepEqual([i.move.x, i.move.y], [1, 0]);
  t.fire('keydown', { code: 'ArrowDown' });
  assert.ok(near(i.move.magnitude, 1));
  assert.ok(near(i.move.x, Math.SQRT1_2) && near(i.move.y, Math.SQRT1_2));
  t.fire('keyup', { code: 'ArrowRight' });
  assert.deepEqual([i.move.x, i.move.y], [0, 1]);
  t.fire('keyup', { code: 'ArrowDown' });
  assert.equal(i.move.magnitude, 0);
});

test('teclado: teclas opostas se anulam', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'ArrowLeft' });
  t.fire('keydown', { code: 'ArrowRight' });
  assert.equal(i.move.magnitude, 0);
});

test('teclado: o joystick de toque tem prioridade sobre as setas', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'ArrowUp' });
  i.setStick(0.4, 0, 1);
  assert.ok(near(i.move.x, 0.4) && i.move.y === 0);
  i.setStick(0, 0, 2);
  assert.deepEqual([i.move.x, i.move.y], [0, -1]);
});

test('teclado: espaço ataca, Q/W/E lançam, Esc cancela, repetição automática é ignorada', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'Space' });
  t.fire('keydown', { code: 'Space', repeat: true });
  assert.equal(i.held.attack, true);
  t.fire('keyup', { code: 'Space' });
  assert.equal(i.counts.attack, 1);

  t.fire('keydown', { code: 'KeyQ' });
  assert.equal(i.held.skill1, true);
  t.fire('keyup', { code: 'KeyQ' });
  assert.equal(i.counts.skill1, 1);

  t.fire('keydown', { code: 'KeyW' });
  t.fire('keydown', { code: 'Escape' });
  t.fire('keyup', { code: 'KeyW' });
  assert.equal(i.counts.skill2, 0);
  assert.equal(i.counts.cancel, 1);
});

test('teclado: W é habilidade, nunca movimento', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'KeyW' });
  assert.equal(i.move.magnitude, 0);
  assert.equal(i.held.skill2, true);
});

test('teclado: atalhos do navegador (Ctrl, Alt, Cmd) são ignorados', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  const ev = t.fire('keydown', { code: 'KeyQ', ctrlKey: true });
  assert.equal(i.held.skill1, false);
  assert.equal(ev.prevented, undefined);
});

test('teclado: perder o foco da janela solta tudo', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'ArrowRight' });
  t.fire('keydown', { code: 'Space' });
  t.fire('blur');
  assert.equal(i.move.magnitude, 0);
  assert.equal(i.held.attack, false);
});

/* ------------------------------------------------------------------ */
/* Alvos e clique do mouse (Etapa 3)                                   */
/* ------------------------------------------------------------------ */

test('alvos: Tab alterna o alvo e a repetição automática é ignorada', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  const ev = t.fire('keydown', { code: 'Tab' });
  t.fire('keydown', { code: 'Tab', repeat: true });
  t.fire('keyup', { code: 'Tab' });
  assert.equal(ev.prevented, true, 'não deixa o Tab mover o foco da página');
  assert.deepEqual(i.poll(1).map((e) => e.type), ['target-cycle']);
});

test('alvos: Esc sem habilidade em mira desmarca o alvo; com habilidade, só cancela a habilidade', () => {
  const i = mk();
  const t = new FakeTarget();
  i.attachKeyboard(t);
  t.fire('keydown', { code: 'Escape' });
  assert.deepEqual(i.poll(1).map((e) => e.type), ['target-clear']);

  t.fire('keydown', { code: 'KeyQ' });
  t.fire('keydown', { code: 'Escape' });
  t.fire('keyup', { code: 'KeyQ' });
  assert.deepEqual(i.poll(2).map((e) => e.type), ['skill-down', 'cancel']);
});

test('alvos: botão Alvo (alternar e limpar) gera eventos com horário', () => {
  const i = mk();
  i.targetCycle(10);
  i.targetClear(20);
  const ev = i.poll(30);
  assert.deepEqual(ev.map((e) => [e.type, e.t]), [['target-cycle', 10], ['target-clear', 20]]);
});

test('mouse: clique esquerdo registra a posição e ataca; direito não registra posição', () => {
  const i = mk();
  const win = new FakeTarget();
  const el = new FakeTarget();
  el.setPointerCapture = () => {};
  i.attachMouse(el, win);
  el.fire('pointerdown', { pointerType: 'mouse', button: 0, clientX: 321, clientY: 123, pointerId: 1 });
  const ev = i.poll(1);
  const click = ev.find((e) => e.type === 'pointer-down');
  assert.deepEqual([click.x, click.y], [321, 123]);
  assert.equal(i.held.attack, true);
  el.fire('pointerup', { pointerType: 'mouse', button: 0 });
  el.fire('pointerdown', { pointerType: 'mouse', button: 2, clientX: 5, clientY: 6, pointerId: 1 });
  assert.equal(i.poll(2).filter((e) => e.type === 'pointer-down').length, 0);
  assert.equal(i.moveToPointer, true);
});
