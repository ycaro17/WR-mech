/**
 * Ponto de entrada do Wild Rift Mechanics Trainer.
 *
 * Monta o "app" (renderizador, armazenamento, ajustes, cenas e loop), liga os
 * eventos do navegador (visibilidade, orientação, redimensionamento, tela cheia)
 * e inicia a primeira cena.
 */

import { Renderer } from './render/renderer.js';
import { Game } from './core/game.js';
import { SceneManager } from './core/scene-manager.js';
import { Store, loadSettings, saveSettings } from './core/storage.js';
import { defaultSettings, resolveGameplayParams } from './config/balance.js';
import { createBootScene } from './scenes/boot-scene.js';
import { createInputTestScene } from './scenes/input-test-scene.js';
import { createCombatTestScene } from './scenes/combat-test-scene.js';
import { Input } from './core/input.js';
import { TouchControls } from './ui/controls.js';

function showFatal(err) {
  console.error(err);
  const box = document.getElementById('fatal');
  if (!box) return;
  const message = err && err.message ? err.message : String(err);
  const detail = box.querySelector('[data-fatal-detail]');
  if (detail) detail.textContent = message;
  box.hidden = false;
}

/** Impede zoom, rolagem elástica, seleção e menu de contexto durante o jogo. */
function lockGestures() {
  const stop = (e) => e.preventDefault();
  document.addEventListener('contextmenu', stop);
  document.addEventListener('selectstart', stop);
  document.addEventListener('gesturestart', stop); // pinça no iOS
  document.addEventListener('gesturechange', stop);
  document.addEventListener('touchmove', stop, { passive: false });
}

function setupFullscreen() {
  const btn = document.getElementById('btn-fullscreen');
  if (!btn) return;
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!request) {
    btn.hidden = true; // ex.: Safari no iPhone não oferece tela cheia por script
    return;
  }
  const isFullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const exit = () => (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  const label = () => {
    const text = isFullscreen() ? 'Sair da tela cheia' : 'Tela cheia';
    btn.setAttribute('aria-label', text);
    btn.title = text;
  };

  btn.addEventListener('click', async () => {
    try {
      if (isFullscreen()) {
        await exit();
      } else {
        await request.call(root, { navigationUI: 'hide' });
        try {
          await screen.orientation.lock('landscape');
        } catch {
          /* nem todo navegador permite travar a orientação */
        }
      }
    } catch (err) {
      console.warn('Tela cheia indisponível:', err);
    }
  });
  document.addEventListener('fullscreenchange', label);
  document.addEventListener('webkitfullscreenchange', label);
  label();
}

function boot() {
  const canvas = document.getElementById('game');
  const store = new Store();
  let settings = loadSettings(store);

  const renderer = new Renderer(canvas);
  const input = new Input();

  const app = {
    store,
    renderer,
    input,
    settingsVersion: 0,
    controls: null,
    get settings() {
      return settings;
    },
    updateSettings(patch) {
      settings = saveSettings(store, { ...settings, ...patch });
      app.settingsChanged();
      return settings;
    },
    resetSettings() {
      settings = saveSettings(store, defaultSettings());
      app.settingsChanged();
      return settings;
    },
    /** Avisa quem depende dos ajustes (parâmetros de jogo, layout dos controles). */
    settingsChanged() {
      app.settingsVersion += 1;
      if (app.controls) {
        updateControlsVisibility();
        app.controls.applyLayout();
      }
    },
    /** Parâmetros de jogo já combinados (personagem + ajustes + dificuldade). */
    params() {
      return resolveGameplayParams(settings);
    },
  };

  const scenes = new SceneManager(app);
  scenes.register('boot', createBootScene);
  scenes.register('input-test', createInputTestScene);
  scenes.register('combat-test', createCombatTestScene);
  app.scenes = scenes;

  // Controles de toque. Aparecem em telas de toque (ponteiro "grosso") ou
  // quando forçados: ?touch=1 na URL ou o ajuste `touchControls`.
  const controls = new TouchControls({
    container: document.getElementById('controls'),
    input,
    getSettings: () => settings,
  });
  controls.mount();
  app.controls = controls;
  const coarse = window.matchMedia('(pointer: coarse)');
  const forced = new URLSearchParams(window.location.search).get('touch');
  function updateControlsVisibility() {
    let mode = settings.touchControls;
    if (forced === '1') mode = 'always';
    else if (forced === '0') mode = 'never';
    controls.setVisible(mode === 'always' || (mode === 'auto' && coarse.matches));
  }
  if (coarse.addEventListener) coarse.addEventListener('change', updateControlsVisibility);
  updateControlsVisibility();

  input.attachKeyboard(window);
  input.attachMouse(canvas, window);

  let wasPaused = false;
  const game = new Game({
    scenes,
    renderer,
    onError: showFatal,
    onPauseChange: () => {
      if (game.paused === wasPaused) return;
      wasPaused = game.paused;
      if (wasPaused) {
        // Nada de entrada "travada": solta toques, teclas e habilidades em mira.
        controls.releaseAll();
        input.releaseAll();
        scenes.pause();
      } else scenes.resume();
    },
  });
  app.game = game;

  // Redimensionamento: agrupa vários eventos em um por quadro.
  let resizeQueued = false;
  const scheduleResize = () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (renderer.resize()) scenes.resize(renderer);
      controls.applyLayout();
      if (game.paused) game.renderOnce();
    });
  };
  window.addEventListener('resize', scheduleResize);
  window.addEventListener('orientationchange', scheduleResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleResize);
  if ('ResizeObserver' in window) new ResizeObserver(scheduleResize).observe(canvas);

  // Pausa: aba oculta ou página saindo da tela.
  const onVisibility = () => (document.hidden ? game.pause('visibility') : game.resume('visibility'));
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', () => game.pause('visibility'));
  window.addEventListener('pageshow', () => {
    if (!document.hidden) game.resume('visibility');
  });

  // Pausa: celular em retrato (o aviso "gire o aparelho" cobre a tela).
  const portrait = window.matchMedia('(orientation: portrait) and (pointer: coarse)');
  const onOrientation = () => (portrait.matches ? game.pause('orientation') : game.resume('orientation'));
  if (portrait.addEventListener) portrait.addEventListener('change', onOrientation);
  else if (portrait.addListener) portrait.addListener(onOrientation);
  onOrientation();
  if (document.hidden) game.pause('visibility');

  window.addEventListener('blur', () => {
    controls.releaseAll();
    input.releaseAll();
  });

  lockGestures();
  setupFullscreen();

  // Cena inicial: combate. `?scene=input-test` abre a cena de controles da Etapa 2.
  const requested = new URLSearchParams(window.location.search).get('scene');
  scenes.change(requested && scenes.has(requested) ? requested : 'combat-test');
  game.renderOnce(); // primeiro quadro imediato, sem tela vazia
  game.start();

  window.addEventListener('error', (e) => showFatal(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => showFatal(e.reason));

  // Facilita inspeção e testes pelo console do navegador.
  window.wrmt = app;
  return app;
}

try {
  boot();
} catch (err) {
  showFatal(err);
}
