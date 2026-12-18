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
    btn.textContent = isFullscreen() ? 'Sair da tela cheia' : 'Tela cheia';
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

  const app = {
    store,
    renderer,
    get settings() {
      return settings;
    },
    updateSettings(patch) {
      settings = saveSettings(store, { ...settings, ...patch });
      return settings;
    },
    resetSettings() {
      settings = saveSettings(store, defaultSettings());
      return settings;
    },
    /** Parâmetros de jogo já combinados (personagem + ajustes + dificuldade). */
    params() {
      return resolveGameplayParams(settings);
    },
  };

  const scenes = new SceneManager(app);
  scenes.register('boot', createBootScene);
  app.scenes = scenes;

  let wasPaused = false;
  const game = new Game({
    scenes,
    renderer,
    onError: showFatal,
    onPauseChange: () => {
      if (game.paused === wasPaused) return;
      wasPaused = game.paused;
      if (wasPaused) scenes.pause();
      else scenes.resume();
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

  lockGestures();
  setupFullscreen();

  scenes.change('boot');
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
