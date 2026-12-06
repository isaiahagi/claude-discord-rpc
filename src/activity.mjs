// Turns "what is the session doing right now" into an icon key and a short label.

export const ACTIVITIES = {
  thinking: 'Thinking',
  writing: 'Writing a response',
  coding: 'Writing code',
  reading: 'Reading files',
  searching: 'Searching the codebase',
  terminal: 'Running commands',
  web: 'Browsing the web',
  agents: 'Running agents',
  planning: 'Planning',
  compacting: 'Compacting context',
  roblox: 'Building in Roblox Studio',
  blender: 'Modeling in Blender',
  unity: 'Working in Unity',
  computer: 'Controlling the desktop',
  tool: 'Using tools',
  waiting: 'Waiting for you',
  done: 'Finished a task',
  idle: 'Waiting for a prompt',
  sleeping: 'Sleeping',
};

// First match wins. Names are Claude Code tool names or MCP "mcp__server__tool" names.
const TOOL_RULES = [
  [/^AskUserQuestion$/, 'waiting'],
  [/^mcp__roblox/i, 'roblox'],
  [/^mcp__blender/i, 'blender'],
  [/^mcp__unity/i, 'unity'],
  [/^mcp__computer-use__/i, 'computer'],
  [/^mcp__(claude-in-chrome|claude_browser|playwright|puppeteer|chrome)/i, 'web'],
  [/^(WebSearch|WebFetch)$/, 'web'],
  [/^(Edit|Write|MultiEdit|NotebookEdit)$/, 'coding'],
  [/^(Read|NotebookRead)$/, 'reading'],
  [/^(Grep|Glob|LS|ToolSearch|LSP)$/, 'searching'],
  [/^(Bash|PowerShell|Monitor|BashOutput|KillShell)$/, 'terminal'],
  [/^mcp__terminal__/, 'terminal'],
  [/^(Agent|Task|Workflow|SendMessage|TaskOutput)$/, 'agents'],
  [/^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|EnterPlanMode|ExitPlanMode)$/, 'planning'],
  [/__(update_plan|wrap_up|mark_chapter)$/, 'planning'],
];

export function toolActivity(name) {
  for (const [pattern, key] of TOOL_RULES) if (pattern.test(name)) return key;
  return 'tool';
}

const make = (key, label = ACTIVITIES[key]) => ({ key, label });

const JUST_FINISHED_MS = 90_000;

/**
 * @param {{status: string, waitingFor: string, statusUpdatedAt: number}} session
 * @param {import('./transcript.mjs').SessionState} state
 */
export function classify(session, state, { now = Date.now(), sleepAfterMinutes = 5, lastWrite = 0 } = {}) {
  let status = session.status;
  if (status === 'unknown') status = now - lastWrite < 60_000 ? 'busy' : 'idle';

  const pending = [...state.pending.values()];

  if (status === 'waiting') {
    const approval = /permission|sandbox|approv/i.test(session.waitingFor) || pending.includes('ExitPlanMode');
    return make('waiting', approval ? 'Waiting for approval' : ACTIVITIES.waiting);
  }

  if (status === 'idle') {
    const quietFor = now - Math.max(session.statusUpdatedAt, state.lastEventAt);
    if (quietFor >= sleepAfterMinutes * 60_000) return make('sleeping');
    if (quietFor < JUST_FINISHED_MS && state.lastEvent === 'text') return make('done');
    return make('idle');
  }

  if (pending.length) {
    const keys = pending.map(toolActivity);
    if (keys.includes('waiting')) return make('waiting', 'Asking a question');
    const agents = pending.filter((name) => name === 'Agent' || name === 'Task').length;
    if (agents > 1) return make('agents', `Running ${agents} agents`);
    if (agents === 1) return make('agents', 'Running an agent');
    // The newest call describes the current step best.
    return make(keys[keys.length - 1]);
  }

  if (state.lastEvent === 'compact') return make('compacting');
  if (state.lastEvent === 'text') return make('writing');
  return make('thinking');
}
