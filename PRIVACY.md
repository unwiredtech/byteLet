# Privacy

Bytelet runs entirely on your computer. It has no accounts, analytics, telemetry or servers.
The pet window can't load anything from the internet; its content policy only allows the app's own files.

## What Bytelet reads (locally)

| Source | What it uses | What it ignores |
| --- | --- | --- |
| Claude Code transcripts (`~/.claude/projects/**/*.jsonl`) | Token counts, timestamps, project folder path | All conversation text: it's read to find the numbers, then discarded |
| Git history in those project folders | Commit hashes and dates, tag dates, the repo's `user.email` (to count only your commits) | Code, diffs, commit messages |
| Claude Code hooks | Session status (working / waiting / done), tool name, project folder | Prompts, tool input and output |

## What Bytelet saves (in `~/.bytelet/`)

- `state.json`: pet progress, daily token totals, commit and release counts, and project folder paths
- `pets/`: your pets, including forms Claude drew
- `sessions/`: live status of each Claude Code session, deleted when the session ends (or after a day)
- `offsets.json`: how far each transcript has been read

It never saves conversation text, code, or your email address.
These files aren't encrypted, so other programs running as your user can read them, the same as Claude Code's own transcripts.

## What leaves your computer

Only one thing, and only when you trigger it: **pet art generation**. When you create a pet with
**New pet** or your pet evolves past its drawn forms, Bytelet runs `claude -p` (your own Claude Code
login) and sends:

- your pet description, if you typed one
- the pet's name, type and color palette
- the current form's pixel frame

This goes to Anthropic exactly like any other Claude Code prompt, under your Claude Code account and its terms.
Bytelet never sends code, transcripts, file paths, usage numbers or your email.
These generation runs happen in `~/.bytelet/gen/` and don't count toward XP.

## What Bytelet changes

- **`~/.claude/settings.json`:** Bytelet adds its hooks (each command is marked `# bytelet-hook`).
  - It saves a backup to `settings.json.bytelet-backup` first.
  - It never touches your own hooks or other settings.
  - It refuses to write if the file can't be read or parsed.
  - Remove the hooks with `bytelet uninstall`.

## Imported pets

Uploaded `pet.json` packs and PNG sheets are treated as data only: they're strictly validated, never
executed, and all text is escaped before it's shown.

## Future features

Anything that shares data with other people, such as a community pet gallery or battles and towns with
other users, will be **opt-in**. It will share only the pet itself and its stats, never usage numbers,
project names or emails.
