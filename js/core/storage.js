/**
 * Armazenamento local seguro.
 *
 * - Usa localStorage quando disponível e cai para memória quando o navegador
 *   bloqueia (modo privado, políticas de privacidade, cota cheia).
 * - Todo valor é guardado dentro de um envelope versionado: { v, d }.
 * - Nunca lança exceção para quem chama.
 */

import { sanitizeSettings } from '../config/balance.js';

const PREFIX = 'wrmt:';

/** Versão atual do formato dos dados salvos. */
export const STORAGE_VERSION = 1;

/**
 * Migrações por versão de origem. MIGRATIONS[n] converte dados da versão n
 * para a versão n + 1. Vazio por enquanto: existe para as próximas etapas.
 */
const MIGRATIONS = {};

/** Tenta usar o localStorage real; devolve null se não for utilizável. */
function probeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return null;
    const probe = `${PREFIX}__probe__`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}

function migrate(envelope) {
  let { v, d } = envelope;
  while (v < STORAGE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) return { ok: false };
    d = step(d);
    v += 1;
  }
  return { ok: true, data: d };
}

export class Store {
  /**
   * @param {Storage|null} [backend] Objeto com getItem/setItem/removeItem.
   *   Se omitido, tenta o localStorage; se indisponível, usa só memória.
   */
  constructor(backend) {
    this._backend = backend === undefined ? probeLocalStorage() : backend;
    this._memory = new Map();
    this._backendFailed = false;
  }

  /** true se os dados sobrevivem a recarregar a página. */
  get persistent() {
    return this._backend !== null && !this._backendFailed;
  }

  get(key, fallback = null) {
    if (this._memory.has(key)) return this._memory.get(key);
    if (!this._backend) return fallback;
    try {
      const raw = this._backend.getItem(PREFIX + key);
      if (raw === null || raw === undefined) return fallback;
      const envelope = JSON.parse(raw);
      if (
        !envelope ||
        typeof envelope !== 'object' ||
        !Number.isInteger(envelope.v) ||
        envelope.v > STORAGE_VERSION
      ) {
        return fallback;
      }
      const result = migrate(envelope);
      return result.ok ? result.data : fallback;
    } catch {
      return fallback;
    }
  }

  /** @returns {boolean} true se gravou de forma persistente. */
  set(key, value) {
    this._memory.set(key, value);
    if (!this._backend) return false;
    try {
      this._backend.setItem(PREFIX + key, JSON.stringify({ v: STORAGE_VERSION, d: value }));
      return true;
    } catch {
      this._backendFailed = true;
      return false;
    }
  }

  remove(key) {
    this._memory.delete(key);
    if (!this._backend) return;
    try {
      this._backend.removeItem(PREFIX + key);
    } catch {
      this._backendFailed = true;
    }
  }
}

const SETTINGS_KEY = 'settings';

/** Carrega os ajustes do jogador, sempre completos e válidos. */
export function loadSettings(store) {
  return sanitizeSettings(store.get(SETTINGS_KEY, {}));
}

/** Valida e salva os ajustes. Devolve a versão validada. */
export function saveSettings(store, settings) {
  const clean = sanitizeSettings(settings);
  store.set(SETTINGS_KEY, clean);
  return clean;
}
