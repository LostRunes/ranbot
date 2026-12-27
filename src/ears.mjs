import { EventEmitter } from 'node:events';
import { fork } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './config.mjs';

/** Runs the speech recogniser in its own process so it never slows the overlay down. */
export class Ears extends EventEmitter {
  constructor({ endOfSpeechSec }) {
    super();
    this.proc = fork(path.join(ROOT, 'src', 'stt-worker.mjs'), [ROOT, String(endOfSpeechSec)], { serialization: 'advanced' });
    this.proc.on('message', (m) => this.emit(m.type === 'error' ? 'problem' : m.type, m.text));
    this.proc.on('error', (e) => this.emit('problem', e.message));
    this.proc.on('exit', (c) => { if (!this.closed && c) this.emit('problem', 'Speech recognition stopped'); });
  }
  audio(chunk) { if (this.proc.connected) this.proc.send(chunk); }
  reset() { if (this.proc.connected) this.proc.send('reset'); }
  close() { this.closed = true; this.proc.kill(); }
}
