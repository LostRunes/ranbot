# Ranbot

Voice control for this PC. You talk, Claude works the mouse and keyboard, and you can interrupt at any time.

## Set it up

Windows 10 or 11 and your own Claude subscription. Paste the prompt from [SETUP.md](SETUP.md) into Claude Code and it does the rest.

## Use

Double-click **Ranbot** on the desktop. A small bar appears at the top of the screen; speech is ready about 15 seconds later.

| On the bar | Or press | What it does |
|---|---|---|
| | Ctrl+Alt+Shift | Opens Ranbot with the mic on when it is closed (optional, see below) |
| Text box | Ctrl+Alt+T | Type a command, Enter to send, Esc to leave. Claude waits while you type |
| Mic | Ctrl+Alt+Space | Turns listening on or off. It starts off |
| Stop / start | Ctrl+Alt+X stops | Stops the task; press again to continue it |
| Three lines | | Shows or hides what you say (hidden at first) |
| Drag the left end | | Moves the bar; it stays there next time |
| | Ctrl+Alt+Shift+Q | Quits |

- Say "stop", "wait" or "cancel" to stop. Say or type anything else while it works, and it changes course.
- Say or type "close yourself" or "quit Ranbot" to close it.
- A black cursor shows where Claude clicks, drags or scrolls. Your own pointer jumps there for a moment and comes back.
- Replies and yes/no questions open in a box next to the bar.
- The green icon by the clock can hide the bar, move it back to the top, or quit.

Opening it with Ctrl+Alt+Shift needs a small background program that starts with Windows. Add it with `scripts\setup.ps1 -Opener`. To remove it, end `RanbotOpener` in Task Manager and delete "Ranbot opener" from the folder that Win+R, `shell:startup` opens.

Without the bar: `npm run do -- "open calculator"`

## How it works

1. `src/renderer/` is the bar. It records the microphone only while listening is on.
2. `src/stt-worker.mjs` turns speech into text on this PC (NVIDIA Nemotron through sherpa-onnx). Audio never leaves it.
3. `src/agent.mjs` sends the text and a list of what is on screen to Claude, and runs each action as soon as it is written.
4. `native/Hands.cs` reads the screen (UI Automation) and moves the mouse and keyboard. `native/Pointer.cs` draws the black cursor.
5. `src/brain.mjs` keeps one Claude session open on your own login. No API key. Questions it can't answer from the screen go to a second Claude agent with web search.

## Safety

`src/safety.mjs` checks every action in code:
- **Asks first:** pay, buy, delete, uninstall, shut down, and running anything in a terminal.
- **Waits 2.5 s so you can say "stop":** send, post, submit, call.

It works from button names and Claude's own warning, so it can miss an oddly named button. Watch it around money and important messages.

## Privacy

What is on the front window (its text, sometimes a screenshot) and what you say as text go to Claude. Password fields are left out of the text, but not blurred in screenshots. `ranbot.log` holds timings and errors, not your words.

## Settings

Create `config.json` with only what you want to change. Defaults are in `src/config.mjs`.

```json
{ "account": "auto", "endOfSpeechSec": 0.55, "sendDelayMs": 2500, "speak": false }
```

`account`: `main` is your normal Claude Code login. `laptop1` is an optional second login: a token from `claude setup-token`, saved outside this folder in `%USERPROFILE%\.claude-laptop1\.credentials.json` as `{"claudeAiOauth":{"accessToken":"..."}}`. `auto` uses main, and laptop1 when main has hit its limit.

## Setup by hand

Install Node 20+ and the .NET 10 SDK, then run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1`.

Checks: `npm test` (no screen needed), `npm run check` (Claude login) and `node scripts/ears-check.mjs` (speech recognition).

## Limits

- English only.
- It can't control windows that run as administrator, or the lock screen.
