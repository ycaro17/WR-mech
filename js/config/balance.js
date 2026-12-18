/**
 * Configuração de jogo: arena, personagens, dificuldades e ajustes do jogador.
 *
 * Tudo que é número de balanceamento mora aqui. Nenhum sistema deve ter
 * valores "mágicos" escritos dentro do próprio código.
 *
 * Unidades:
 *  - distância: unidades de mundo (a arena tem ARENA.width x ARENA.height)
 *  - tempo: milissegundos (ms), salvo indicação contrária
 *  - velocidade: unidades de mundo por segundo
 */

/** Tamanho lógico da arena. O renderizador escala isso para qualquer tela. */
export const ARENA = Object.freeze({
  width: 1280,
  height: 720,
  /** Folga visível ao redor da arena, em unidades de mundo. */
  margin: 48,
});

/** Frequência fixa da lógica do jogo. */
export const TICK_RATE = 60;

/** Menor duração aceita para qualquer fase de ataque (ms). */
export const MIN_PHASE_MS = 30;

/**
 * Personagens jogáveis.
 *
 * Cada personagem tem a própria cadência de ataque:
 *  - windupMs:   preparação até o ponto de dano (cancelável: o ataque NÃO sai)
 *  - backswingMs: recuperação depois do ponto de dano (cancelável com
 *                 movimento: é o orb walking)
 *  - attackSpeed: multiplicador que encurta as duas fases (1 = base)
 *
 * Os três arquétipos abaixo são exemplos genéricos para validar que o sistema
 * aceita cadências diferentes. Não representam campeões reais.
 */
export const CHARACTERS = Object.freeze({
  marksman: Object.freeze({
    id: 'marksman',
    name: 'Atirador',
    moveSpeed: 340,
    attackRange: 520,
    attackSpeed: 1,
    windupMs: 240,
    backswingMs: 360,
    projectileSpeed: 1100,
  }),
  skirmisher: Object.freeze({
    id: 'skirmisher',
    name: 'Duelista',
    moveSpeed: 370,
    attackRange: 300,
    attackSpeed: 1,
    windupMs: 150,
    backswingMs: 250,
    projectileSpeed: null, // corpo a corpo
  }),
  artillery: Object.freeze({
    id: 'artillery',
    name: 'Artilheiro',
    moveSpeed: 310,
    attackRange: 600,
    attackSpeed: 1,
    windupMs: 380,
    backswingMs: 520,
    projectileSpeed: 900,
  }),
});

export const DEFAULT_CHARACTER = 'marksman';

/** Modos do wind-up. A = regra tradicional. B = movimento em buffer (guiado). */
export const ATTACK_MODES = Object.freeze({
  traditional: Object.freeze({
    id: 'traditional',
    label: 'Tradicional (A)',
    description: 'Mover durante o wind-up cancela o ataque.',
  }),
  guided: Object.freeze({
    id: 'guided',
    label: 'Guiado (B)',
    description: 'Mover durante o wind-up fica em buffer e só vale quando o ataque sai.',
  }),
});

/** Presets de dificuldade. Multiplicam os ajustes individuais. */
export const DIFFICULTY_PRESETS = Object.freeze({
  easy: Object.freeze({
    id: 'easy',
    label: 'Fácil',
    targetSpeed: 0.8,
    enemySkillFrequency: 0.7,
    telegraphTime: 1.4,
    enemyDamage: 0.7,
  }),
  normal: Object.freeze({
    id: 'normal',
    label: 'Normal',
    targetSpeed: 1,
    enemySkillFrequency: 1,
    telegraphTime: 1,
    enemyDamage: 1,
  }),
  hard: Object.freeze({
    id: 'hard',
    label: 'Difícil',
    targetSpeed: 1.25,
    enemySkillFrequency: 1.4,
    telegraphTime: 0.8,
    enemyDamage: 1.2,
  }),
  extreme: Object.freeze({
    id: 'extreme',
    label: 'Extremo',
    targetSpeed: 1.5,
    enemySkillFrequency: 1.9,
    telegraphTime: 0.62,
    enemyDamage: 1.5,
  }),
});

/**
 * Esquema dos ajustes do jogador. Também serve de fonte para a futura tela de
 * configurações (limites, passos e valores padrão).
 *
 * Tipos: 'enum', 'number', 'boolean'. `nullable` aceita null (= "usar o padrão
 * do personagem").
 */
export const SETTINGS_SCHEMA = Object.freeze({
  attackMode: { type: 'enum', options: Object.keys(ATTACK_MODES), default: 'traditional' },
  difficulty: { type: 'enum', options: Object.keys(DIFFICULTY_PRESETS), default: 'normal' },
  character: { type: 'enum', options: Object.keys(CHARACTERS), default: DEFAULT_CHARACTER },

  characterSpeed: { type: 'number', min: 0.6, max: 1.5, step: 0.05, default: 1 },
  targetSpeed: { type: 'number', min: 0.5, max: 2, step: 0.05, default: 1 },
  enemySkillFrequency: { type: 'number', min: 0.25, max: 3, step: 0.05, default: 1 },

  // null = usar o valor do personagem.
  windupOverrideMs: { type: 'number', nullable: true, min: 50, max: 800, step: 10, default: null },
  backswingOverrideMs: { type: 'number', nullable: true, min: 50, max: 1000, step: 10, default: null },

  joystickSensitivity: { type: 'number', min: 0.5, max: 2, step: 0.05, default: 1 },
  aimSensitivity: { type: 'number', min: 0.5, max: 2, step: 0.05, default: 1 },

  vibration: { type: 'boolean', default: true },
  soundEnabled: { type: 'boolean', default: true },
  soundVolume: { type: 'number', min: 0, max: 1, step: 0.05, default: 0.7 },
});

/** Valores padrão de todos os ajustes. */
export function defaultSettings() {
  const out = {};
  for (const [key, rule] of Object.entries(SETTINGS_SCHEMA)) out[key] = rule.default;
  return out;
}

function sanitizeValue(rule, value) {
  if (value === null || value === undefined) {
    return rule.nullable ? null : rule.default;
  }
  switch (rule.type) {
    case 'enum':
      return rule.options.includes(value) ? value : rule.default;
    case 'boolean':
      return typeof value === 'boolean' ? value : rule.default;
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return rule.default;
      return Math.min(rule.max, Math.max(rule.min, value));
    }
    default:
      return rule.default;
  }
}

/**
 * Recebe qualquer objeto (dados antigos, corrompidos ou parciais) e devolve
 * ajustes completos e válidos. Chaves desconhecidas são descartadas e valores
 * numéricos fora do limite são ajustados ao limite.
 */
export function sanitizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [key, rule] of Object.entries(SETTINGS_SCHEMA)) {
    out[key] = sanitizeValue(rule, src[key]);
  }
  return out;
}

/**
 * Tempos de ataque de um personagem, já com os ajustes do jogador e o
 * attackSpeed aplicados.
 *
 * Ordem: valor do personagem -> override do jogador (se houver) -> divide
 * pelo attackSpeed. Assim a cadência continua dependente do personagem.
 */
export function resolveAttackTiming(character, settings = {}, attackSpeedBonus = 1) {
  const speed = Math.max(0.1, (character.attackSpeed ?? 1) * attackSpeedBonus);
  const baseWindup = settings.windupOverrideMs ?? character.windupMs;
  const baseBackswing = settings.backswingOverrideMs ?? character.backswingMs;
  const windupMs = Math.max(MIN_PHASE_MS, baseWindup / speed);
  const backswingMs = Math.max(MIN_PHASE_MS, baseBackswing / speed);
  return { windupMs, backswingMs, cycleMs: windupMs + backswingMs };
}

/**
 * Junta personagem, ajustes e dificuldade em um único objeto de parâmetros
 * que os sistemas das próximas etapas vão consumir.
 */
export function resolveGameplayParams(rawSettings) {
  const settings = sanitizeSettings(rawSettings);
  const character = CHARACTERS[settings.character];
  const difficulty = DIFFICULTY_PRESETS[settings.difficulty];
  return {
    character,
    attackMode: settings.attackMode,
    attack: resolveAttackTiming(character, settings),
    moveSpeed: character.moveSpeed * settings.characterSpeed,
    targetSpeedMultiplier: settings.targetSpeed * difficulty.targetSpeed,
    enemySkillFrequencyMultiplier: settings.enemySkillFrequency * difficulty.enemySkillFrequency,
    telegraphTimeMultiplier: difficulty.telegraphTime,
    enemyDamageMultiplier: difficulty.enemyDamage,
    joystickSensitivity: settings.joystickSensitivity,
    aimSensitivity: settings.aimSensitivity,
  };
}

/** Paleta usada pelo renderizador e pelos efeitos. */
export const PALETTE = Object.freeze({
  bg: '#060818',
  bgDeep: '#02030c',
  floor: '#0c1230',
  floorLight: '#141c47',
  grid: 'rgba(90, 150, 255, 0.07)',
  blue: '#3aa0ff',
  blueSoft: 'rgba(58, 160, 255, 0.35)',
  gold: '#e8b84a',
  goldSoft: 'rgba(232, 184, 74, 0.45)',
  purple: '#8b5cf6',
  purpleSoft: 'rgba(139, 92, 246, 0.4)',
  text: '#e9ecff',
});
