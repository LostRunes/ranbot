// Defaults; override any of them in config.json next to package.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaults = {
  account: 'auto',                    // main (your Claude Code login) | laptop1 (a second one) | auto (main first)
  model: 'claude-sonnet-5-6',         // the driver
  researchModel: 'claude-sonnet-5-6', // the helper that searches the web
  sendDelayMs: 2500,                  // time to say "stop" before something is sent or posted
  endOfSpeechSec: 0.55,               // silence that ends a sentence; lower = faster, but may cut you off
  speak: false,                       // read answers aloud
  hotkeys: { listen: 'Control+Alt+Space', type: 'Control+Alt+T', stop: 'Control+Alt+X', quit: 'Control+Alt+Shift+Q' },
};
export function loadConfig() {
  let own = {};
  const file = path.join(ROOT, 'config.json');
  if (fs.existsSync(file)) own = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  return { ...defaults, ...own, hotkeys: { ...defaults.hotkeys, ...own.hotkeys } };
}
