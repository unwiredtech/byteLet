# Codepet — design

*Working name; easy to change.*

## Why
A desktop pet that grows with your Claude Code use, for fun and to nudge good habits (code daily, ship often). It's internal for now, but built so other people could later make their own pets and, eventually, meet each other's.

## Goals (v1)
- Animated pet that walks around the desktop on **Windows, macOS and Linux**.
- Reacts live to Claude Code: idle, working, needs-you, done.
- **XP** from daily Claude Code token use → **endless evolution**, with new forms designed by Claude.
- **Tamagotchi-style care:** neglect for weeks sends the pet back to an egg (it never dies). Store fat to hibernate it for holidays. Pet it for affection.
- **Reserve power** from git commits and releases.
- **Custom pets**: generate one with Claude, or upload a pack.
- Works for Claude Code run in a terminal, IDE, or inside the Claude Desktop app.

## Non-goals (v1)
- Battles, towns, accounts, any server. (The pet format carries battle-ready fields so this can come later.)
- Counting regular Claude Desktop/claude.ai chats. There's no local token record for them.
- Touch Bar display (could be added later as a second output reading the same data).

## Anti-goals
- Rewarding token waste. XP is capped per day and leans on streaks and shipping.
- Running anything uploaded or generated as code. Pets are data only.
- Using Claude's own mascot or any known character as a built-in pet.

## Approaches considered
1. **Tauri (chosen)**: ~10 MB app, low RAM, web UI (TypeScript + canvas) you already know, thin Rust.
2. Electron: all JS, but ~150 MB and heavier for an always-running pet.
3. Terminal status line only: works everywhere but it's one line of text that can't really move, and it doesn't show in Desktop.

## How it works

### Data in
- **Live state:** Claude Code hooks call the app's own binary (`codepet hook working`, etc.), so they work the same on all three OSes without needing a shell. The binary writes `~/.codepet/sessions/<id>.json`. The installer adds the hooks to `~/.claude/settings.json` after backing it up, and uninstall removes them. *(The event → state mapping follows touchbar-claude.)*
- **Tokens:** the app reads `~/.claude/projects/**/*.jsonl` transcripts incrementally, remembering file offsets. It sums `usage` per local day.
- **Git:** once an hour, the app looks in the project folders seen in today's transcripts (`cwd`) for commits by the user's `git config user.email` and for new tags. It doesn't install any git hooks.

### Progress rules (my calls, all in one config file)
- **XP:** input + output + cache-write tokens; cache reads don't count. Every 10k tokens = 1 XP, **capped at 100 XP/day**. Daily streak bonus: +5% per streak day, max +50%.
- **Endless evolution:** first evolution at 50 XP; each next one needs ~1.6× the previous. The pet plays the stages its pack includes. After that, each evolution asks Claude (`claude -p`) to design the next form from the current one, keeping its palette and identity and nudged by habits (many commits → sturdier, many releases → flashier). New forms are saved into the pet's own pack, so every pet's line is unique. If Claude can't be reached, the level-up still happens (color shift + aura tier) and the new form is generated next time.
- **Hunger (feeding = Claude Code use or a commit that day):** 3 days unfed → hungry (slower walk); 7 → sad, no XP gain; 14 → weak, with a warning popup; **21 → turns back into an egg**. Any feeding before day 21 makes it happy again. Reserve power is spent first to cover unfed days (30 reserve per day).
- **Back to egg:** it's the same pet and keeps its name, its forms, and its best-ever stage. Regrowing through forms it already reached costs half the usual XP, so it's a setback, not a wipe. Only new forms beyond its best need full XP.
- **Fat & hibernation (like a bear):** fat is stored in days, max 30. Each fed day +1, hitting the daily XP cap +1 more, each release +3 (a "feast"). The pet looks chubbier as fat grows. Choosing **Hibernate** in the tray puts it to sleep: each day burns 1 fat, with no hunger, no XP, and a frozen streak. When fat runs out it wakes up and normal hunger resumes. (Replaces the earlier free vacation allowance.)
- **Affection:** clicking/petting the pet gives +5 (max +20 a day), and it fades 5 a day. At 70+ it shows small happy reactions (hearts, a hop). Cosmetic only.
- **Meter jobs:** tokens = food + XP; commits = reserve power; releases = a feast (reserve + fat).
- **Reserve (0–100):** commit +5 (max 10 per day), release/tag +40. An unfed day spends 30 reserve to keep the streak and hold off hunger. At 100 the pet gets a **charged** look and animation, and its next stage-up gives +25% bonus XP; then reserve resets to 40.
- Tokens used by Codepet's own pet generation don't count.

### The pet on screen
- A transparent, always-on-top, frameless window along the bottom of the primary screen (above the taskbar/dock). Clicks pass through except on the pet. The pet walks, idles and reacts, and can be dragged.
- Tray/menu-bar icon: pet stats (level, XP bar, reserve, streak), switch pet, generate, import, pause, quit.
- Click the pet → stats bubble. Animations: `idle`, `walk`, `working`, `waiting`, `done`, `charged`, `evolve`, `hungry`, `sleep`, `hatch`.

### Pet pack format
A folder (or `.zip`) with `pet.json`:
- `name`, `author`, `type` (e.g. fire/data/bug), `stats` {hp, atk, def, spd}, `moves[]`: battle-ready, unused in v1
- `palette`: up to 16 colors
- `stages[]` (any number, at least 1; Claude appends more as the pet evolves) → `animations{name → {fps, frames[]}}`; each frame is a **32×32 grid of palette indices**, drawn at 3× with crisp pixels
- Missing animations fall back (e.g. `charged` → `done`, `hungry` → `idle`), so a minimal pack only needs `idle` + `walk` per stage. The first stage is always the egg.

Strictly schema-validated on import; anything else is rejected.

### Making pets
- **Generate:** "New pet" → optional one-line description (blank = random) → runs `claude -p` with a fixed art prompt and the schema, using the user's existing Claude Code login (no API key). Output is validated; if invalid, it retries once with the errors. Shows a preview with Keep / Reroll.
- **Upload:** import a pack folder/zip, **or** a PNG sprite sheet plus a short layout form (frame size, rows → animations, which stage). The app converts it to the grid format, reducing to 16 colors.
- One original starter pet ships with the app.

## Constraints
- Claude Code must be installed (for data, and for generation).
- Linux transparent windows depend on the compositor; there's a fallback to a small normal window.
- No network use except whatever `claude -p` does itself.

## Left to the builder
Project layout, how XP/state is stored (plain JSON in `~/.codepet/`), animation timing details, tray icon art, installer/packaging per OS.
