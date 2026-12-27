// Speaks two test sentences with a Windows voice into a WAV and runs it through the recogniser in real time.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Ears } from '../src/ears.mjs';
const wav = path.join(os.tmpdir(), 'ranbot-test.wav');
execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,'Sixteen','Mono'); $s.SetOutputToWaveFile('${wav}',$f); $s.Speak('Open YouTube and search for lofi beats.'); $s.Dispose()`]);
const raw = fs.readFileSync(wav).subarray(44); fs.unlinkSync(wav);
const n = raw.length >> 1, pcm = new Float32Array(n + 16000 * 2.5);
let end = 0; for (let i = 0; i < n; i++) { pcm[i] = raw.readInt16LE(i * 2) / 32768; if (Math.abs(pcm[i]) > 0.02) end = i; }
const t = Date.now(), ears = new Ears({ endOfSpeechSec: 0.55 }); let t0;
ears.on('problem', (e) => { console.log('PROBLEM', e); process.exit(1); });
ears.on('partial', (x) => console.log(Date.now() - t0, 'ms partial:', x));
ears.on('final', (x) => { console.log(`FINAL "${x}" ${Date.now() - t0 - end / 16} ms after speech ended`); });
ears.on('ready', async () => {
  console.log('model loaded in', Date.now() - t, 'ms'); t0 = Date.now();
  for (let i = 0; i < pcm.length; i += 1280) { const c = pcm.slice(i, i + 1280); ears.audio(new Uint8Array(c.buffer)); const due = t0 + (i + 1280) / 16; await new Promise((r) => setTimeout(r, Math.max(0, due - Date.now()))); }
  await new Promise((r) => setTimeout(r, 500)); ears.close(); process.exit(0);
});
