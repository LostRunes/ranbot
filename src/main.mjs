// Overlay app: microphone or typed text -> agent. Speech is recognised locally.
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, screen, session, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Agent } from './agent.mjs';
import { Ears } from './ears.mjs';
import { Hands } from './hands.mjs';
import { loadConfig, ROOT } from './config.mjs';
import { W, H, clamp, defaultPlace, drop, isPlace, onAreas } from './place.mjs';

if (!app.requestSingleInstanceLock()) app.exit();
const config = loadConfig();
const dry = process.env.RANBOT_DRY === '1'; // shows what it hears but does nothing
let win, agent, ears, hands, tray, listening = false, earsReady = false;

const log = (t) => fs.appendFile(path.join(ROOT, 'ranbot.log'), `${new Date().toISOString()} ${t}\n`, () => {});
const show = (type, data) => { if (win && !win.isDestroyed()) win.webContents.send('ui', { type, ...data }); };

function setListening(on) {
  listening = on;
  if (on) setVisible(true); else ears.reset();
  show('listening', { on, ready: earsReady });
}

// ---------- what the user changed on the bar itself: its position and the transcript switch ----------
const savedFile = () => path.join(app.getPath('userData'), 'overlay.json');
let saved = {}, place;
const save = () => fs.writeFile(savedFile(), JSON.stringify(saved), (e) => { if (e) log(`overlay settings not saved: ${e.message}`); });

function findPlace() {
  const p = saved.place;
  if (!isPlace(p)) return defaultPlace(screen.getPrimaryDisplay().workArea);
  return clamp(p, screen.getDisplayMatching({ x: p.x, y: p.y, width: W, height: H }).workArea);
}
function applyPlace(p) {
  place = p;
  show('place', { ax: p.ax, ay: p.ay });
  win.setBounds({ x: p.x, y: p.y, width: W, height: H });
}
function setTranscript(on) {
  saved.transcript = on;
  save();
  show('transcript', { on });
  buildMenu();
}
let visible = true;
function setVisible(on) {
  visible = on;
  if (on) win.showInactive(); else win.hide();
  buildMenu();
}
function buildMenu() {
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show the bar', type: 'checkbox', checked: visible, click: (i) => setVisible(i.checked) },
    { label: 'Show what I say', type: 'checkbox', checked: saved.transcript, click: (i) => setTranscript(i.checked) },
    { label: 'Move back to the top', click: () => { delete saved.place; save(); applyPlace(findPlace()); } },
    { type: 'separator' },
    { label: 'Quit Ranbot', click: () => app.quit() },
  ]));
}

// ---------- mouse: clicks pass through everything except the bar and its boxes ----------
let hover = false, drag = null, mousing = 0, areas = [];
function updateMouse() {
  const solid = !mousing && (drag || hover);
  win.setIgnoreMouseEvents(!solid);
}
// Asks where the pointer is instead of using Electron's { forward: true }: that relies on a Windows mouse hook, which Windows
// can drop without telling anyone (for example around sleep), and then the bar could never be clicked again.
function trackPointer() {
  if (!visible || win.isDestroyed()) return;
  const now = onAreas(screen.getCursorScreenPoint(), win.getBounds(), areas);
  if (now !== hover) { hover = now; updateMouse(); }
}

// While Claude uses the mouse the bar lets everything through, so it can never catch one of Claude's clicks.
const MOUSE_OPS = new Set(['click', 'drag', 'scroll', 'describe']);
const INPUT_OPS = new Set(['click', 'drag', 'scroll', 'type', 'key']);
let lastInput = Promise.resolve();
function guard(h) {
  const call = h.call.bind(h);
  h.call = (op, args = {}) => {
    const mouse = MOUSE_OPS.has(op);
    if (mouse) { mousing++; updateMouse(); }
    const p = call(op, args);
    const over = () => { if (mouse) setTimeout(() => { mousing--; updateMouse(); }, 60); };
    const settled = p.then(over, over);
    if (INPUT_OPS.has(op)) lastInput = settled;
    return p;
  };
  return h;
}

// ---------- typing: the bar takes the keyboard only while you type, then gives it back to the app you were in ----------
let typing = false, returnTo = null;
async function startTyping() {
  if (typing) return;
  typing = true;
  agent.hold(true); // Claude waits, or its keys would land in the text box
  setVisible(true);
  await lastInput;
  const f = await hands.call('front', { now: true }).catch(() => null);
  if (!typing) return;
  returnTo = f?.hwnd ?? null;
  win.setFocusable(true);
  win.setSkipTaskbar(true);
  win.focus();
  show('focus');
}
async function stopTyping(giveBack) {
  if (!typing) return;
  typing = false;
  if (giveBack && returnTo != null) await hands.call('raise', { hwnd: returnTo, now: true }).catch(() => win.blur());
  win.setFocusable(false);
  agent.hold(false);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_w, permission, cb) => cb(permission === 'media'));
  try { saved = JSON.parse(fs.readFileSync(savedFile(), 'utf8')) ?? {}; } catch { /* nothing changed yet */ }
  saved.transcript = saved.transcript === true; // hidden unless switched on
  place = findPlace();
  win = new BrowserWindow({
    width: W, height: H, x: place.x, y: place.y,
    frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, show: false,
    webPreferences: { preload: path.join(ROOT, 'src', 'preload.cjs'), backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  if (!dry) win.setContentProtection(true);      // keeps the bar out of Claude's screenshots
  win.on('blur', () => stopTyping(false));
  updateMouse();
  tray = new Tray(path.join(ROOT, 'src', 'renderer', 'icon.png'));
  tray.setToolTip('Ranbot');
  buildMenu();
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));

  hands = guard(new Hands());
  agent = new Agent({ hands, config });
  ears = new Ears(config);

  agent.on('state', (state, text) => { show('state', { state, text, canResume: !!agent.paused }); if (state === 'error') log(`error: ${text}`); });
  agent.on('say', (text) => show('say', { text, speak: config.speak }));
  agent.on('log', log); // timings only; what you say and type is not logged
  agent.on('confirm', (c) => show('confirm', c));
  agent.on('quit', () => { log('closed by request'); app.quit(); });

  ears.on('ready', () => { earsReady = true; show('listening', { on: listening, ready: true }); log('speech recognition ready'); });
  ears.on('problem', (t) => { log(t); show('state', { state: 'error', text: t }); });
  ears.on('partial', (text) => {
    if (!listening) return;
    show('heard', { text });
    if (!dry && (agent.run || !typing)) agent.hearing(text); // while typing, the front window is the bar: nothing to read early
  });
  ears.on('final', async (text) => {
    if (!listening) return;
    show('heard', { text, final: true });
    if (dry) { log(`heard: ${text}`); return; }
    await stopTyping(true);
    agent.hear(text);
  });

  ipcMain.on('audio', (_e, chunk) => { if (listening && earsReady) ears.audio(chunk); });
  ipcMain.on('answer', (_e, yes) => agent.run?.answer?.(yes ? 'yes' : 'no'));
  ipcMain.on('problem', (_e, t) => log(t));
  ipcMain.on('typing', (_e, on) => (on ? startTyping() : stopTyping(true)));
  ipcMain.on('command', async (_e, text) => { await stopTyping(true); if (!dry) agent.hear(text, { typed: true }); });
  ipcMain.on('mic', () => setListening(!listening));
  ipcMain.on('stop-start', () => { if (agent.run) agent.stop(); else agent.resume(); });
  ipcMain.on('transcript', () => setTranscript(!saved.transcript));
  ipcMain.on('areas', (_e, list) => { areas = list; });
  setInterval(trackPointer, 30);
  ipcMain.on('drag', (_e, d) => {
    if (d.phase === 'start') drag = { x: place.x, y: place.y };
    if (!drag) return;
    if (d.phase === 'move') win.setBounds({ x: Math.round(drag.x + d.dx), y: Math.round(drag.y + d.dy), width: W, height: H });
    if (d.phase === 'end') {
      const b = win.getBounds();
      const bar = { x: Math.round(b.x + d.bar.x), y: Math.round(b.y + d.bar.y), width: Math.round(d.bar.width), height: Math.round(d.bar.height) };
      drag = null;
      applyPlace(drop(bar, screen.getDisplayMatching(bar).workArea));
      saved.place = place;
      save();
      updateMouse();
    }
  });
  const refit = () => { if (!drag) applyPlace(findPlace()); }; // a monitor was unplugged or resized
  screen.on('display-removed', refit);
  screen.on('display-metrics-changed', refit);

  const keys = [
    [config.hotkeys.listen, () => setListening(!listening)],
    [config.hotkeys.type, () => (typing ? stopTyping(true) : startTyping())],
    [config.hotkeys.stop, () => agent.stop()],
    [config.hotkeys.quit, () => app.quit()],
  ];
  const taken = keys.filter(([key, fn]) => !globalShortcut.register(key, fn)).map(([key]) => key);

  // Starts with the microphone off, unless it was opened with Ctrl+Alt+Shift (opener/Opener.cs).
  win.webContents.once('did-finish-load', () => {
    applyPlace(place);
    show('transcript', { on: saved.transcript });
    setListening(process.argv.includes('--listen'));
    if (taken.length) { log(`hotkeys taken: ${taken}`); show('state', { state: 'error', text: `Another app already uses ${taken.join(', ')}. Change it in config.json.` }); }
    setVisible(true);
  });
  agent.warm().then(() => log('Claude ready'), (e) => { log(`Claude: ${e.message}`); show('state', { state: 'error', text: e.message }); });
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { globalShortcut.unregisterAll(); agent?.close(); ears?.close(); hands?.close(); });
