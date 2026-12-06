// Builds the Discord activity object from everything known about the focused session.
import { modelInfo } from './pricing.mjs';

const TYPES = { playing: 0, listening: 2, watching: 3, competing: 5 };
const SEPARATOR = ' · ';

export function formatMoney(usd) {
  if (usd >= 999_950) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (usd >= 1000) return `$${(usd / 1000).toFixed(1)}k`;
  return `$${usd.toFixed(2)}`;
}

export function formatCount(n) {
  if (n >= 999_950_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 999_950) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** Discord rejects text shorter than 2 characters and truncates at 128. */
export function clampText(text, max = 128) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length < 2) return undefined;
  const characters = [...value];
  if (value.length <= max) return value;
  let out = '';
  for (const character of characters) {
    if (out.length + character.length > max - 1) break;
    out += character;
  }
  return `${out.trimEnd()}…`;
}

export function renderSegments(segments, vars) {
  const parts = [];
  for (const segment of segments) {
    let missing = false;
    const text = String(segment).replace(/\{(\w+)\}/g, (_, key) => {
      const value = vars[key];
      if (value === undefined || value === null || value === '') missing = true;
      return String(value);
    });
    if (!missing && text) parts.push(text);
  }
  return parts.join(SEPARATOR);
}

export function assetFor(key, assets) {
  const override = assets.overrides?.[key];
  if (override) return override;
  if (!assets.baseUrl) return key;
  return `${assets.baseUrl.replace(/\/*$/, '/')}${key}.gif?v=${assets.version}`;
}

export function rankFor(allTime, ranks) {
  let best = null;
  for (const rank of ranks) {
    if (allTime >= rank.min && (!best || rank.min >= best.min)) best = rank;
  }
  return best;
}

export function isPrivateFolder(cwd, folders) {
  const normalize = (p) => String(p).toLowerCase().replace(/\\/g, '/');
  const target = normalize(cwd);
  return folders.some((folder) => folder && target.includes(normalize(folder)));
}

export function projectName(cwd) {
  if (!cwd || /scratch-workspaces/i.test(cwd)) return '';
  return cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
}

function buildVariables({ config, session, state, activity, totals, sessionCount }) {
  const hidden = isPrivateFolder(session.cwd, config.privacy.privateFolders);
  const project = hidden ? '' : projectName(session.cwd);
  let title = '';
  if (hidden) title = config.privacy.privateTitle;
  else if (config.privacy.showTitle) {
    title = session.name || state.title || (project ? `Working in ${project}` : 'New session');
  }

  const info = state.model ? modelInfo(state.model, config.models) : null;
  let context = '';
  if (info && state.contextTokens !== null) {
    // More tokens than the table's window means the 1M window is in use.
    const window = state.contextTokens > info.context ? 1_000_000 : info.context;
    context = Math.min(100, Math.round((state.contextTokens / window) * 100));
  }

  const showCost = config.privacy.showCost && totals;
  const allTime = totals ? totals.allTime + config.allTimeOffsetUsd : null;
  const rank = allTime === null ? null : rankFor(allTime, config.ranks);
  const { linesAdded, linesRemoved, outputTokens } = state;

  return {
    rank,
    info,
    vars: {
      title,
      project: config.privacy.showTitle ? project : '',
      activity: activity.label,
      cost_today: showCost ? formatMoney(totals.today) : '',
      cost_total: showCost ? formatMoney(allTime) : '',
      tokens_total: totals?.tokens ? formatCount(totals.tokens) : '',
      fav_model: totals?.favorite ? modelInfo(totals.favorite, config.models).name : '',
      added: linesAdded || '',
      removed: linesRemoved || '',
      lines: linesAdded || linesRemoved ? `+${linesAdded} −${linesRemoved}` : '',
      model: info?.name ?? '',
      effort: state.ultra ? 'ultracode' : state.effort,
      context,
      tokens_out: outputTokens ? formatCount(outputTokens) : '',
      rank: rank?.name ?? '',
      sessions: sessionCount,
      sessions_word: sessionCount === 1 ? 'session' : 'sessions',
    },
  };
}

function validButtons(buttons) {
  return buttons
    .filter((b) => b?.label && /^https?:\/\//i.test(b.url ?? ''))
    .slice(0, 2)
    .map((b) => ({ label: String(b.label).slice(0, 32), url: String(b.url).slice(0, 512) }));
}

/**
 * The card has room for one small badge. When rotating, rank and model take turns on the
 * clock; whichever is not known yet is skipped.
 */
export function chooseBadge(config, rank, info, now) {
  const wants = (kind) => config.smallImage === kind || config.smallImage === 'rotate';
  const options = [];
  if (wants('rank') && rank) options.push({ icon: rank.icon, text: config.smallText });
  if (wants('model') && info) options.push({ icon: `model_${info.family}`, text: config.modelText });
  if (!options.length) return null;
  const period = Math.max(10, config.badgeRotateSeconds) * 1000;
  return options[Math.floor(now / period) % options.length];
}

export function buildPresence(context) {
  const { config, session, state, activity, now = Date.now() } = context;
  const { vars, rank, info } = buildVariables(context);

  const presence = {
    name: config.name,
    type: TYPES[config.activityType] ?? TYPES.watching,
    status_display_type: 0,
    details: clampText(renderSegments(config.details, vars)) ?? 'Claude Code',
    state: clampText(renderSegments(config.state, vars)),
    assets: {
      large_image: assetFor(activity.key, config.assets),
      large_text: clampText(renderSegments(config.largeText, vars)) ?? activity.label,
    },
    instance: false,
  };

  const badge = chooseBadge(config, rank, info, now);
  if (badge) {
    presence.assets.small_image = assetFor(badge.icon, config.assets);
    presence.assets.small_text = clampText(renderSegments(badge.text, vars));
  }

  const start = config.timer === 'turn' ? state.turnStartedAt : config.timer === 'session' ? session.startedAt : 0;
  if (start > 0) presence.timestamps = { start: Math.floor(start) };

  const buttons = validButtons(config.buttons);
  if (buttons.length) presence.buttons = buttons;

  // JSON round trip drops the undefined fields Discord would reject.
  return JSON.parse(JSON.stringify(presence));
}
