# Bytelet

A desktop pet that lives at the bottom of your screen and grows with your Claude Code use.
It works on macOS, Windows, and Linux.

- **Feed it by coding.** Claude Code tokens are its food and XP (capped per day, with a streak bonus).
- **It evolves forever.** Once a pet runs out of forms in its pack, Claude draws the next one.
- **Commits charge it.** Commits fill reserve power; releases are a feast (reserve + fat).
- **It needs care.** After 3 unfed days it's hungry, after 7 sad, after 14 weak, and after 21 it turns back into an egg. Forms it already reached regrow at half cost.
- **Hibernate before holidays.** It burns stored fat while it sleeps, like a bear.
- **Pet it.** Click it for stats and affection. Drag it around.
- **Make your own.** Use *New pet* (Claude draws one) or *Import* (a `pet.json` pack or a PNG sprite sheet).
- **Private by design.** Everything stays on your machine. Only pet-art requests go to Claude, through your own Claude Code login. See [PRIVACY.md](PRIVACY.md).

## Run it (first time)

You need Node 22.6+, Rust (`rustup`), and Claude Code installed and signed in.

```bash
npm install
npx tauri icon src-tauri/icons/icon.png   # generates the per-OS app icons
npm run tauri dev
```

On first launch Bytelet adds its hooks to `~/.claude/settings.json`. Your old file is saved as
`settings.json.bytelet-backup`, and your own hooks are left alone. Pets only react to Claude Code
sessions started after that.

Build an installer with `npm run tauri build`.

Remove the hooks with the app binary: `bytelet uninstall` (`bytelet install` re-adds them).

Linux without transparent windows: run with `--windowed` or `BYTELET_WINDOWED=1`.

## Tests

```bash
npm test                         # game rules, parsing, generation, drawing (Node's test runner)
cd src-tauri && cargo test       # hook CLI + settings.json merging
```

## Pet pack format

`pet.json` contains `name`, `author`, `type`, `stats {hp, atk, def, spd}`, `moves[]`, a `palette` of up to 16 `#rrggbb` colors, and
`stages[]`. Each stage has `name` and `animations`. Each animation (`idle`, `walk`, `working`, `waiting`, `done`,
`charged`, `evolve`, `hungry`, `sleep`, `hatch`) is `{fps, frames}`, and every frame is a 32×32 grid of palette
indexes (`-1` = transparent). Only `idle` is required; the others fall back sensibly. Stage 0 is the egg.
Packs are data only and strictly validated.

## Where things live

- `~/.bytelet/state.json`: progress for every pet
- `~/.bytelet/pets/<id>/pet.json`: your pets, including forms Claude drew
- `~/.bytelet/sessions/`: live Claude Code session status written by the hooks
- `~/.bytelet/gen/`: the folder Bytelet runs `claude -p` in (these tokens don't count toward XP)

## Layout

- `core/`: all rules and parsing, as pure TypeScript with no dependencies, unit-tested
- `ui/`: canvas drawing, dialogs, wiring (`mock.ts` lets `npm run dev` preview the pet in a browser)
- `src-tauri/`: window, tray, click-through, file/git/claude access, and the `bytelet hook` CLI
- `pets/bytelet/`: the starter pet
