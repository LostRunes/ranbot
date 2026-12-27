// Local streaming speech recognition (sherpa-onnx, NVIDIA Nemotron streaming, int8). Nothing leaves the PC.
// In: Float32Array chunks at 16 kHz. Out: {type:'ready'|'partial'|'final', text}
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');

const [root, silence] = [process.argv[2], Number(process.argv[3])];
const RATE = 16000;
const dir = fs.readdirSync(path.join(root, 'models'), { withFileTypes: true }).find((d) => d.isDirectory() && d.name.includes('streaming'));
if (!dir) { process.send({ type: 'error', text: 'Speech model missing. See README.md, Setup.' }); process.exit(1); }
const base = path.join(root, 'models', dir.name);
const file = (part) => path.join(base, fs.readdirSync(base).find((f) => f.includes(part)));

const rec = new sherpa.OnlineRecognizer({
  featConfig: { sampleRate: RATE, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: file('encoder'), decoder: file('decoder'), joiner: file('joiner') },
    tokens: file('tokens'), numThreads: 4, provider: 'cpu', debug: 0,
  },
  decodingMethod: 'greedy_search',
  // only a fallback for noisy rooms; the volume check below normally ends a sentence sooner
  enableEndpoint: 1, rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: silence + 0.7, rule3MinUtteranceLength: 30,
});
let stream = rec.createStream();
let last = '', quiet = 0, idle = true, noise = 0.003;
const preroll = [];

function finish() {
  const text = rec.getResult(stream).text.trim();
  if (text) process.send({ type: 'final', text });
  stream = rec.createStream();
  last = '';
}

function feed(samples) {
  stream.acceptWaveform({ samples, sampleRate: RATE });
  while (rec.isReady(stream)) rec.decode(stream);
  const text = rec.getResult(stream).text.trim();
  if (text && text !== last) { last = text; process.send({ type: 'partial', text }); }
  if (rec.isEndpoint(stream)) finish();
}

process.on('message', (m) => {
  if (m === 'reset') { stream = rec.createStream(); last = ''; idle = true; preroll.length = 0; return; }
  const samples = new Float32Array(Uint8Array.from(m).buffer);
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / samples.length);
  const loud = rms > Math.max(0.004, noise * 2.2);
  if (!loud) noise = Math.min(0.03, noise * 0.97 + rms * 0.03);
  if (idle) { // the model only runs around speech, so listening in silence costs almost nothing
    preroll.push(samples);
    if (preroll.length > 5) preroll.shift();
    if (!loud) return;
    idle = false; quiet = 0;
    for (const p of preroll.splice(0)) feed(p);
    return;
  }
  feed(samples);
  quiet = loud ? 0 : quiet + samples.length / RATE;
  if (quiet >= silence) { // don't wait for the model's own end-of-speech rule: push the last words out now
    stream.acceptWaveform({ samples: new Float32Array(RATE * 0.9), sampleRate: RATE });
    while (rec.isReady(stream)) rec.decode(stream);
    finish();
    idle = true;
    return;
  }
});
process.send({ type: 'ready' });
