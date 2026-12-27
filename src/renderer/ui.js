const $ = (id) => document.getElementById(id);
const bar = $('bar'), text = $('text'), stack = $('stack');
let on = false, ready = false, transcript = false;

const state = (s) => { bar.dataset.state = s; };
const status = (t) => { text.placeholder = t; };
const resting = () => { state(on && ready ? 'listening' : 'idle'); return !on ? 'Type a command' : ready ? 'Listening, or type' : 'Loading speech recognition…'; };
function reply(message, ask = false) {
  $('message').textContent = message ?? '';
  $('reply').hidden = !message;
  $('ask').hidden = !ask;
  $('close').hidden = ask;
}
// The round button stops a running task, and starts a stopped one again.
function setGo(running, canResume) {
  const label = running ? 'Stop' : canResume ? 'Continue the task' : 'Stop';
  $('go').disabled = !running && !canResume;
  $('go').classList.toggle('resume', !running && canResume);
  $('go').title = label;
  $('go').ariaLabel = label;
}

const handlers = {
  place(m) { document.body.dataset.ax = m.ax; document.body.dataset.ay = m.ay; },
  focus() { text.focus(); },
  transcript(m) {
    transcript = m.on;
    $('cc').ariaPressed = String(m.on);
    if (!m.on) $('said').hidden = true;
  },
  listening(m) {
    on = m.on; ready = m.ready;
    setMic(on);
    $('mic').ariaPressed = String(on);
    if (!['thinking', 'acting', 'confirm'].includes(bar.dataset.state)) status(resting());
  },
  heard(m) {
    if (transcript) { $('said').textContent = m.text; $('said').hidden = false; }
    if (['listening', 'error'].includes(bar.dataset.state)) status(m.final ? resting() : 'Hearing you…');
  },
  state(m) {
    const running = m.state === 'thinking' || m.state === 'acting';
    if (m.state === 'thinking' || !$('ask').hidden) reply(''); // a new request or an answered question
    setGo(running, m.canResume);
    if (m.state === 'error') { state('error'); status('Type a command'); reply(m.text); return; }
    if (running) { state(m.state); status(m.state === 'thinking' ? 'Working…' : m.text); return; }
    const rest = resting();
    status(m.text === 'Stopped' ? 'Stopped' : rest);
  },
  say(m) {
    reply(m.text);
    if (m.speak) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(m.text)); }
  },
  confirm(m) {
    state('confirm');
    status('Waiting for you');
    reply(m.level === 'pause' ? `About to ${m.label}. Press No or say "stop" to cancel.` : `Should I ${m.label}?`, true);
  },
};
window.ranbot.onUi((m) => { handlers[m.type]?.(m); reportAreas(); });

// Tells the app where the bar and its boxes are: clicks anywhere else go through to what is underneath.
let areas = '';
function reportAreas() {
  const list = [...stack.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width).map(({ x, y, width, height }) => ({ x, y, width, height }));
  const now = JSON.stringify(list);
  if (now !== areas) { areas = now; window.ranbot.areas(list); }
}
const resized = new ResizeObserver(reportAreas);
for (const el of stack.children) resized.observe(el);

$('yes').onclick = () => window.ranbot.answer(true);
$('no').onclick = () => window.ranbot.answer(false);
$('close').onclick = () => reply('');
$('mic').onclick = () => window.ranbot.mic();
$('cc').onclick = () => window.ranbot.transcript();
$('go').onclick = () => window.ranbot.stopStart();

// Typing
text.addEventListener('pointerdown', () => window.ranbot.typing(true));
text.addEventListener('keydown', (e) => { if (e.key === 'Escape') { text.blur(); window.ranbot.typing(false); } });
bar.addEventListener('submit', (e) => {
  e.preventDefault();
  const command = text.value.trim();
  if (!command) return;
  text.value = '';
  text.blur();
  window.ranbot.command(command);
});

// Drag the bar to move it.
let from = null;
bar.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, input')) return;
  e.preventDefault();
  from = { x: e.screenX, y: e.screenY };
  bar.setPointerCapture(e.pointerId);
  bar.classList.add('dragging');
  window.ranbot.drag({ phase: 'start' });
});
bar.addEventListener('pointermove', (e) => { if (from) window.ranbot.drag({ phase: 'move', dx: e.screenX - from.x, dy: e.screenY - from.y }); });
bar.addEventListener('lostpointercapture', () => {
  if (!from) return;
  from = null;
  bar.classList.remove('dragging');
  const { x, y, width, height } = bar.getBoundingClientRect();
  window.ranbot.drag({ phase: 'end', bar: { x, y, width, height } });
});

// The microphone is only open while listening is on.
let mic, ctx, wanted = false;
async function setMic(open) {
  wanted = open;
  if (!open) {
    mic?.getTracks().forEach((t) => t.stop());
    ctx?.close();
    mic = ctx = null;
    $('dot').style.setProperty('--level', 0);
    return;
  }
  if (mic) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: { ideal: 'all' }, /* also what other apps play, such as a video */ noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (!wanted || mic) { stream.getTracks().forEach((t) => t.stop()); return; } // turned off again meanwhile
    mic = stream;
    const audio = ctx = new AudioContext({ sampleRate: 16000 });
    await audio.audioWorklet.addModule('mic-worklet.js');
    if (ctx !== audio) return;
    const node = new AudioWorkletNode(audio, 'mic');
    node.port.onmessage = ({ data }) => {
      let peak = 0;
      for (const s of data) peak = Math.max(peak, Math.abs(s));
      $('dot').style.setProperty('--level', Math.min(0.6, peak * 2).toFixed(2));
      window.ranbot.audio(new Uint8Array(data.buffer));
    };
    audio.createMediaStreamSource(stream).connect(node);
  } catch (e) {
    if (!wanted) return;
    handlers.state({ state: 'error', text: 'No microphone. Check Settings > Privacy & security > Microphone.' });
    window.ranbot.problem(`microphone: ${e.message}`);
  }
}
