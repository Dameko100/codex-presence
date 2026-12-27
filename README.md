# Codex Presence

Shows what Codex is doing in the VS Code status bar and on your Discord profile: activity (Thinking, Running commands, Editing files, Idle), model and effort, project, session tokens, 5h and weekly limits with reset time, plan, and today's tokens.

It reads `~/.codex/sessions/**/rollout-*.jsonl` locally and makes no network requests.

On Discord the card rotates slides every 8 s (status, limits, all-time hours, lifetime tokens, cache) and shows an animated mascot per state: `media/idle.gif`, `thinking.gif`, `working.gif` (regenerate with `python media/make-gifs.py`). Discord only animates images loaded from a public URL, set in `codexPresence.imageBaseUrl`.

## Discord setup (once)
1. Go to https://discord.com/developers/applications, click **New Application** and name it `Codex` (Discord shows this name as "Playing Codex").
2. Copy the **Application ID**.
3. Optional: under **Rich Presence → Art Assets**, upload an image named `codex`.
4. In VS Code settings, paste the ID into `codexPresence.discordClientId`.

Discord desktop must be open, with activity sharing turned on (Settings → Activity Privacy).
