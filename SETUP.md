# Setting up Ranbot

Ranbot runs on Windows 10 (2004 or newer) or 11, with your own Claude subscription. There is no API key.

## The easy way: let Claude Code do it

Open Claude Code in the folder where you keep projects and paste this:

```text
Set up Ranbot on this PC from https://github.com/LostRunes/ranbot

1. Clone it into a new "ranbot" folder here. If git is missing, ask me before installing it.
2. Read SETUP.md in it and follow the section "Steps for Claude".
3. Ask me before installing anything outside that folder.
4. At the end, tell me how to start it and its main shortcuts.
```

It downloads about 1 GB in total and needs about 2 GB of disk space.

## Steps for Claude

You are setting this up for the person you are talking to. Work in the cloned folder.

1. **Read first.** Skim `README.md` and `scripts/setup.ps1`, so you can tell the user what will be installed.
2. **Run the setup.** It can take several minutes, so give it a long timeout or run it in the background:
   ```
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1
   ```
   - `MISSING` means Node or the .NET SDK isn't installed. Show the user the `winget` commands it printed, ask, install, and run the script again in a new terminal so it sees them.
   - It is safe to run again. It skips the speech model if that is already there.
   - Ask the user if they want Ctrl+Alt+Shift to open Ranbot when it is closed. That adds a small background program that starts with Windows. If yes, add `-Opener` to the command.
   - It ends with `SETUP DONE` and puts Ranbot on the desktop.
3. **Check the Claude login:** `npm run check`
   - `CLAUDE OK` means Ranbot can use the user's login.
   - If it says not signed in, ask the user to run `claude` in a terminal and use `/login`. Don't handle their password or token, and never put a token in this folder.
4. **Check speech recognition:** `node scripts/ears-check.mjs` should print a `FINAL` line close to "Open YouTube and search for lofi beats."
5. **Let the user start it.** Don't start Ranbot or give it commands yourself: it controls their real mouse and keyboard. Tell them:
   - Double-click **Ranbot** on the desktop. Speech is ready after about 15 seconds.
   - Ctrl+Alt+Space turns the microphone on and off, Ctrl+Alt+T types a command, Ctrl+Alt+X stops the task, Ctrl+Alt+Shift+Q quits.
   - A good first try: "open calculator".
   - The text of the front window, sometimes a screenshot, and what they say (as text) go to Claude. It uses their normal Claude allowance.
   - It can make mistakes. It asks before paying or deleting, but they should watch it around money and important messages.

## If something goes wrong

| Problem | Fix |
|---|---|
| Build fails, "file is being used" | Quit Ranbot (Ctrl+Alt+Shift+Q), run the setup again |
| "No microphone" | Windows Settings > Privacy & security > Microphone: allow desktop apps |
| "Another app already uses Control+..." | Change that shortcut in `config.json`, see Settings in `README.md` |
| Nothing happens in one particular window | That app probably runs as administrator, which Ranbot can't control |
| Anything else | Look at the end of `ranbot.log` |
