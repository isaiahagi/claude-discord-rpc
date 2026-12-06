# Claude Code Discord Rich Presence

Shows **Watching claude** on your Discord profile, with live details from Claude Code
(terminal, desktop app and editor extensions).

| Where | Example |
|---|---|
| Name | Watching claude |
| Line 1 | Space system cleanup |
| Line 2 | 9.4B tokens · Fav: Opus 5.5 · Writing a response · +11029 −1895 |
| Large GIF | Changes with the current activity |
| Large GIF hover | Fable 5.2 · ultracode · 75% context · 1.5k tokens out |
| Small GIF | Rank and current model badges, taking turns every 20 seconds |
| Small GIF hover | Ascended · 8 sessions, or Fable 5.2 · 8 sessions |
| Timer | Time since the session started |

No dependencies, no bot, no tokens. It needs Node.js 20+ and the Discord desktop app.

## Setup (Windows)

### 1. Hosting the icons

Discord only animates images it can fetch from a public `https://` address. Images uploaded
in the Developer Portal are shown as still pictures, so host the contents of `assets/gif/`
somewhere public. A public GitHub repository works; its folder URL looks like
`https://raw.githubusercontent.com/<you>/claude-rpc-icons/main/`.

Without a folder URL the presence still shows all its text, just no images.

### 2. Install

**Double-click `install.cmd` in File Explorer.** Or run this in a normal PowerShell window,
from this folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -AssetBaseUrl https://raw.githubusercontent.com/<you>/claude-rpc-icons/main/
```

Do not use the Claude desktop app's terminal. The app keeps its AppData and registry changes
to itself, so the installer refuses to run there.

This copies the app to `%LOCALAPPDATA%\claude-discord-rpc\app`, starts it hidden, and makes
it start when you sign in. Use `-NoAutostart` to skip the sign-in entry. Claude Code's own
settings are not changed.

In Discord, **User Settings → Activity Privacy** must allow sharing your activity.

### 3. Check it

```powershell
node "$env:LOCALAPPDATA\claude-discord-rpc\app\src\cli.mjs" doctor
```

## Commands

Run as `node src/cli.mjs <command>`.

| Command | Does |
|---|---|
| `start` | Run in the foreground |
| `stop` | Stop the running copy |
| `status` | Show what is being sent right now |
| `pause` / `resume` | Hide and restore the presence (survives restarts) |
| `preview` | Print the presence without contacting Discord |
| `doctor` | Check Discord, session data and every icon link |
| `set-assets <url>` | Change the icon folder |

## Icons

![Every icon](assets/preview.png)

| Key | Shown while |
|---|---|
| `thinking` | The model is working out its next step |
| `writing` | Writing a reply |
| `coding` | Editing or writing files |
| `reading` / `searching` | Reading files / searching the project |
| `terminal` | Running shell commands |
| `web` | Searching or browsing the web |
| `agents` | Subagents or workflows are running |
| `planning` | Updating a plan or task list |
| `compacting` | Just after the context was compacted |
| `roblox` / `blender` / `unity` | Using that MCP server |
| `computer` | Controlling the desktop |
| `tool` | Any other tool |
| `waiting` | Needs your answer or approval |
| `done` | Finished in the last 90 seconds |
| `idle` / `sleeping` | Waiting for a prompt / idle 5+ minutes |

Badges: `rank_spark`, `rank_tinkerer` ($50), `rank_builder` ($250), `rank_architect` ($1k),
`rank_wizard` ($5k), `rank_ascended` ($10k), plus `model_fable`, `model_opus`,
`model_sonnet`, `model_haiku`, `model_other`.

Redraw them with `python tools/make_icons.py` (needs Pillow). To use your own GIF for one
key, add it to `assets.overrides` in `config.json`.

## Settings

Edit `config.json` in the install folder. Changes apply within a few seconds.

| Setting | Meaning |
|---|---|
| `name`, `activityType` | `"claude"`, `"watching"` (also `playing`, `listening`, `competing`) |
| `smallImage` | `"rotate"` (rank and model take turns), `"rank"`, `"model"` or `"none"` |
| `badgeRotateSeconds` | How long each badge stays up when rotating (at least 10) |
| `timer` | `"session"`, `"turn"` (current prompt) or `"none"` |
| `assets.baseUrl` | Folder holding the GIFs |
| `assets.version` | Raise it after replacing a GIF, because Discord caches images |
| `privacy.showTitle` | `false` hides session titles and project names |
| `privacy.showCost` | `false` blanks `{cost_today}` and `{cost_total}` if you add them (the rank badge still reflects spend) |
| `privacy.privateFolders` | Folder names or paths to mask, e.g. `["client-work"]` |
| `allTimeOffsetUsd` | Add earlier spend to the rank and `{cost_total}` |
| `buttons` | Up to two `{ "label", "url" }` buttons (others see them, you may not) |
| `idle.sleepAfterMinutes` | When the sleeping icon appears |
| `idle.clearAfterMinutes` | When the presence hides; `0` never |
| `updateIntervalSeconds` | Minimum 4 |
| `ranks` | List of `{ "min", "name", "icon" }` |
| `models` | Price or context overrides per model id |

### Changing the text

`details`, `state`, `largeText`, `smallText` (rank badge hover) and `modelText` (model badge
hover) are lists of segments joined with ` · `.
A segment is dropped when a value in it is empty. For example:

```json
{ "state": ["{activity}", "{project}", "{cost_today} today"] }
```

Values: `{title}` `{project}` `{activity}` `{tokens_total}` `{fav_model}` `{lines}`
`{added}` `{removed}` `{model}` `{effort}` `{context}` `{tokens_out}` `{rank}`
`{sessions}` `{sessions_word}` `{cost_today}` `{cost_total}`. Discord cuts each line at 128
characters, and narrow profile cards cut it sooner.

## What the numbers mean

- **Total tokens** (`{tokens_total}`) counts every token in your local transcripts: input,
  output, cache writes and cache reads. Cache reads, the conversation being re-read on each
  step, are usually almost all of it.
- **Favorite model** (`{fav_model}`) is the model that used the most of those tokens.
- Each API response is counted once. `/stats` and other tools may show different figures.
- **All-time** covers the transcripts present at the first run, plus everything after.
  Counted totals are cached, so they stay when Claude Code deletes old transcripts.
- **Cost** is not shown by default, but still picks the rank badge. It is an estimate at
  Anthropic's API list prices (`src/pricing.mjs`), not what a Pro or Max plan charges.
- To recount, stop the app and delete `usage-cache.json` (this forgets deleted transcripts).
- **Context** is the last response's tokens against the model's window.
- **Lines** are those added and removed by file edits in the focused session.
- With several sessions open, a working one is shown first.

## Privacy

Everything is read from local files: `~/.claude/sessions/*.json` and
`~/.claude/projects/**/*.jsonl`. Only the finished presence text goes to the Discord app
on your computer, and **people who can see your profile can read it**, including the session
title, token totals and rank. Prompts, code and file paths are not sent, but a session title
can summarise what you asked for, and an untitled session shows its project folder name.
Discord fetches the icons from your folder URL.

## Troubleshooting

| Problem | Fix |
|---|---|
| Nothing shows | Run `doctor`. Check Discord is open and activity sharing is on. |
| Text but no images | `assets.baseUrl` is empty or unreachable. |
| Old image after editing a GIF | Raise `assets.version`. |
| Stopped working after upgrading Node | Run `install.ps1` again. |
| Something else | Read `%LOCALAPPDATA%\claude-discord-rpc\data\daemon.log`. |

This relies on Claude Code's local file formats, which are not a public interface; a future
Claude Code update may need a matching change here.

macOS and Linux: `node src/cli.mjs start` should work, but is untested; the install scripts
are Windows only.

## Uninstall

In a normal PowerShell window (not the Claude app's terminal):

```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\claude-discord-rpc\app\uninstall.ps1"
```

Add `-Purge` to delete the cost history too.

## Development

```powershell
npm test
```
