// Talks to native/bin/Hands.exe (one JSON line per request and reply).
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native', 'bin', 'Hands.exe');

export class Hands {
  constructor() { this.next = 1; this.waiting = new Map(); }

  start() {
    const p = spawn(EXE, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    this.proc = p;
    const fail = (why) => {
      if (this.proc === p) this.proc = null; // the next call starts a new helper
      for (const w of this.waiting.values()) w.reject(new Error(why));
      this.waiting.clear();
    };
    p.on('error', (e) => fail(`Hands.exe could not start (${e.message}). Run: npm run build`));
    p.on('exit', () => fail('Hands.exe stopped'));
    p.stdin.on('error', () => {});
    readline.createInterface({ input: p.stdout }).on('line', (line) => {
      const m = JSON.parse(line);
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.error) w.reject(new Error(m.error)); else w.resolve(m.ok);
    });
  }

  call(op, args = {}) {
    if (!this.proc) this.start();
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ ...args, op, id }) + '\n');
    });
  }

  cancel() { this.proc?.stdin.write('{"op":"cancel"}\n'); }
  close() { this.proc?.kill(); }
}
