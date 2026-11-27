# Bytelet TODO

## Next up: customization
- [ ] **Rename** a pet from the app
- [ ] **Recolor:** tap a palette color to swap it (saved per pet)
- [ ] **Accessories:** hats, glasses and scarves drawn on top of any pet
  - [ ] Unlock new ones with streaks, releases and evolutions
- [ ] **"Ask Claude to change it":** e.g. "give it horns", and Claude redraws the current form
- [ ] **Pixel editor:** edit any frame by hand in the app

## Sharing
- [ ] Community pet gallery: packs submitted by pull request to this repo, browsed and installed from the app
- [ ] Zip import, and a PNG import with several stages

## First run on a real machine
- [ ] `npm install && npm run tauri dev` on macOS, then fix any compile errors
- [ ] Check click-through after each tray item, multi-monitor placement and display scaling
- [ ] Confirm a malformed `~/.claude/settings.json` shows a visible message
- [ ] `cargo test` in `src-tauri`
- [ ] Test on the Windows VM

## Polish (from code review)
- [ ] Keep transcript offsets inside `state.json` (one atomic write) and remember the last message id per file
- [ ] Skip past a single transcript line over 8 MB; ack raw byte offsets from Rust
- [ ] settings.json: keep key order, follow symlinks, keep the first backup
- [ ] Roll the day over the moment the date changes (not up to 60 s later)
- [ ] Use `formatToParts` for local dates; pick up time zone changes without a restart
- [ ] Don't reallocate the canvas every frame at fractional display scaling
- [ ] `run_claude`: drain stderr, move it off the async worker, kill the whole process tree on Windows
- [ ] macOS: no Dock icon, don't steal focus at launch, strict Vite port
- [ ] "Disconnect from Claude Code" item in the tray (uninstall hooks)
- [ ] Offline level-up: aura tier plus the evolve animation

## Later
- [ ] Energy stat: sleepy after very long or late-night sessions
- [ ] Battles / town with other users: server, accounts, anti-cheat (pet format already has type, stats and moves)
