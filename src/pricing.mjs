// Anthropic first-party list prices in USD per million tokens (checked November 2026).
// Cache writes are billed at 1.25x input (5 minute) and 2x input (1 hour).
// Figures are estimates of API-equivalent value, not a bill: subscriptions are not metered this way.

const M = 1_000_000;
const K200 = 200_000;
const WEB_SEARCH_USD = 0.01;

const model = (name, family, input, output, cacheRead, context = M) => ({
  name,
  family,
  input,
  output,
  cacheRead,
  context,
});

export const MODELS = {
  'claude-fable-5-2': model('Fable 5.2', 'fable', 8, 40, 0.2),
  'claude-fable-5-1': model('Fable 5.1', 'fable', 10, 50, 0.25),
  'claude-fable-5': model('Fable 5', 'fable', 10, 50, 1),
  'claude-mythos-5-2': model('Mythos 5.2', 'fable', 8, 40, 0.2),
  'claude-mythos-5-1': model('Mythos 5.1', 'fable', 10, 50, 0.25),
  'claude-mythos-5': model('Mythos 5', 'fable', 10, 50, 1),
  'claude-opus-5-5': model('Opus 5.5', 'opus', 4, 20, 0.2),
  'claude-opus-5': model('Opus 5', 'opus', 5, 25, 0.5),
  'claude-opus-4-8': model('Opus 4.8', 'opus', 5, 25, 0.5),
  'claude-opus-4-7': model('Opus 4.7', 'opus', 5, 25, 0.5),
  'claude-opus-4-6': model('Opus 4.6', 'opus', 5, 25, 0.5),
  'claude-opus-4-5': model('Opus 4.5', 'opus', 5, 25, 0.5, K200),
  'claude-opus-4-1': model('Opus 4.1', 'opus', 15, 75, 1.5, K200),
  'claude-sonnet-5-5': model('Sonnet 5.5', 'sonnet', 2, 10, 0.1),
  'claude-sonnet-5': model('Sonnet 5', 'sonnet', 2, 10, 0.2),
  'claude-sonnet-4-6': model('Sonnet 4.6', 'sonnet', 3, 15, 0.3),
  'claude-sonnet-4-5': model('Sonnet 4.5', 'sonnet', 3, 15, 0.3, K200),
  'claude-haiku-5-5': {
    ...model('Haiku 5.5', 'haiku', 0.1, 0.5, 0.01),
    long: { above: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05 },
  },
  'claude-haiku-4-5': model('Haiku 4.5', 'haiku', 1, 5, 0.1, K200),
};

// Used for Claude models released after this table was written.
const FAMILY_FALLBACK = {
  fable: 'claude-fable-5-2',
  mythos: 'claude-mythos-5-2',
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
};

/** Strip provider prefixes, "[1m]" suffixes and date stamps from a model id. */
export function normalizeModelId(id) {
  return String(id ?? '')
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^(?:[a-z]+\.)?anthropic\./, '')
    .replace(/[-@]\d{8}(?:-v\d+(?::\d+)?)?$/, '');
}

const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1);

export function modelInfo(id, overrides = {}) {
  const key = normalizeModelId(id);
  const override = overrides[key] ?? overrides[id];
  let info = MODELS[key];
  if (!info) {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(key);
    const fallback = match && MODELS[FAMILY_FALLBACK[match[1]]];
    if (fallback) {
      const version = match[3] ? `${match[2]}.${match[3]}` : match[2];
      info = { ...fallback, name: `${capitalize(match[1])} ${version}`, long: undefined };
    } else {
      // Local or third-party models cost nothing here.
      info = model(String(id || 'Unknown model').slice(0, 32), 'other', 0, 0, 0, K200);
    }
  }
  return override ? { ...info, long: undefined, ...override } : info;
}

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

function costOfOne(info, usage) {
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const read = count(usage.cache_read_input_tokens);
  const written = count(usage.cache_creation_input_tokens);
  const oneHour = Math.min(count(usage.cache_creation?.ephemeral_1h_input_tokens), written);
  const fiveMinute = written - oneHour;
  const rate = info.long && input + read + written > info.long.above ? info.long : info;
  return (
    (input * rate.input +
      output * rate.output +
      read * rate.cacheRead +
      fiveMinute * rate.input * 1.25 +
      oneHour * rate.input * 2) /
    M
  );
}

// Server-side compaction, fallbacks and advisor calls are listed per iteration.
const partsOf = (usage) =>
  Array.isArray(usage.iterations) && usage.iterations.length > 1 ? usage.iterations : [usage];

/** Every token one message used (input, output, cache writes and reads), split by model. */
export function tokensOf(modelId, usage) {
  if (!usage) return [];
  return partsOf(usage).map((part) => ({
    model: normalizeModelId(part.model || modelId),
    tokens:
      count(part.input_tokens) +
      count(part.output_tokens) +
      count(part.cache_creation_input_tokens) +
      count(part.cache_read_input_tokens),
  }));
}

/** Estimated USD for one assistant message's `usage` object. */
export function costOf(modelId, usage, overrides = {}) {
  if (!usage) return 0;
  let total = 0;
  for (const part of partsOf(usage)) {
    total += costOfOne(modelInfo(part.model || modelId, overrides), part);
  }
  if (usage.speed === 'fast') total *= 2;
  return total + count(usage.server_tool_use?.web_search_requests) * WEB_SEARCH_USD;
}
