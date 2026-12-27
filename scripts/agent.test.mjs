// The loop with a scripted Claude and fake hands: no screen, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const names = { 1: 'Send', 2: 'Delete', 3: 'OK' };
function setup(replies, { slow = 0, failOn } = {}) {
  const did = [], sent = [];
  const hands = {
    cancel() {},
    async call(op, a) {
      if (op === 'screen') return { title: 'T', process: 'app', count: 9, text: '1 button "x"\n', windows: [] };
      if (op === 'front') return { process: 'app' };
      if (op === 'describe') return a.focus ? { name: '', type: 'edit' } : { name: names[a.ref ?? a.x], type: 'button' };
      if (op === 'point') return true; // only shows the cursor
      if (op === failOn) throw new Error('nope');
      await sleep(slow); did.push(op + (a.ref ?? a.key ?? a.text ?? a.app ?? '')); return true;
    },
  };
  const brain = { chars: 0, turns: 1, session: { alive: true }, interrupt() {}, close() {},
    async turn(c, onLine) { sent.push(typeof c === 'string' ? c : c[0].text); for (const l of replies.shift() ?? [{ do: 'done' }]) onLine(JSON.stringify(l)); } };
  const agent = new Agent({ hands, brain, config: { sendDelayMs: 150 } });
  return { agent, did, sent };
}
test('runs a batch and finishes in one round trip', async () => {
  const { agent, did, sent } = setup([[{ do: 'open', app: 'n' }, { do: 'type', text: 'hi' }, { do: 'done' }]]);
  await agent.hear('go'); assert.deepEqual(did, ['openn', 'typehi']); assert.equal(sent.length, 1);
});
test('a failed step skips the rest and is reported', async () => {
  const { agent, did, sent } = setup([[{ do: 'open', app: 'n' }, { do: 'type', text: 'hi' }, { do: 'done' }]], { failOn: 'open' });
  await agent.hear('go'); assert.deepEqual(did, []); assert.match(sent[1], /FAILED.*nope/);
});
test('stop halts mid-task', async () => {
  const { agent, did } = setup([[{ do: 'key', key: 'a' }, { do: 'key', key: 'b' }, { do: 'key', key: 'c' }]], { slow: 100 });
  const p = agent.hear('go'); await sleep(50); agent.hearing('stop'); await p; assert.deepEqual(did, ['keya']);
});
test('new speech redirects and says what was already done', async () => {
  const { agent, did, sent } = setup([[{ do: 'key', key: 'a' }, { do: 'key', key: 'b' }, { do: 'key', key: 'c' }]], { slow: 100 });
  const p = agent.hear('first'); await sleep(230); await agent.hear('do the other thing'); await p;
  assert.ok(!did.includes('keyc')); assert.match(sent.at(-1), /working on "first".*press a.*do the other thing/s);
});
test('send waits, then goes; stop cancels it', async () => {
  const a = setup([[{ do: 'click', ref: 1 }, { do: 'done' }]]); await a.agent.hear('send'); assert.deepEqual(a.did, ['click1']);
  const b = setup([[{ do: 'click', ref: 1 }, { do: 'done' }]]); b.agent.on('confirm', () => b.agent.hear('stop')); await b.agent.hear('send'); assert.deepEqual(b.did, []);
});
test('delete needs a yes', async () => {
  const a = setup([[{ do: 'click', ref: 2 }, { do: 'done' }]]); a.agent.on('confirm', () => a.agent.hear('yes')); await a.agent.hear('x'); assert.deepEqual(a.did, ['click2']);
  const b = setup([[{ do: 'click', ref: 2 }, { do: 'done' }]]); b.agent.on('confirm', () => b.agent.hear('no')); await b.agent.hear('x'); assert.deepEqual(b.did, []);
});
test('does not type into a window that jumped to the front', async () => {
  const { agent, did, sent } = setup([[{ do: 'type', text: 'secret' }, { do: 'done' }]]);
  const call = agent.hands.call; agent.hands.call = async (op, a) => (op === 'front' ? { process: 'other', title: 'Other' } : call(op, a));
  await agent.hear('go'); assert.deepEqual(did, []); assert.match(sent[1], /NOT DONE.*Other/);
});
test('"pause it" is a request when nothing is running', async () => {
  const { agent, did } = setup([[{ do: 'key', key: 'playpause' }, { do: 'done' }]]);
  await agent.hear('pause it'); assert.deepEqual(did, ['keyplaypause']);
});
test('a click by position on Delete still needs a yes', async () => {
  const { agent, did } = setup([[{ do: 'click', x: 2, y: 5 }, { do: 'done' }]]);
  agent.on('confirm', () => agent.hear('no')); await agent.hear('x'); assert.deepEqual(did, []);
});
test('"wait, change it" keeps the context of the stopped task', async () => {
  const { agent, sent } = setup([[{ do: 'key', key: 'a' }, { do: 'key', key: 'b' }]], { slow: 80 });
  const p = agent.hear('first'); await sleep(30); agent.hearing('wait'); await p;
  await agent.hear('wait change it to blue'); assert.match(sent.at(-1), /working on "first".*change it to blue/s);
});
test('nothing is sent while the user is still talking', async () => {
  const { agent, did } = setup([[{ do: 'click', ref: 1 }, { do: 'done' }]]);
  agent.on('confirm', () => setTimeout(() => agent.hearing('actually make'), 100));
  const p = agent.hear('send'); await sleep(400); assert.deepEqual(did, []); agent.stop(); await p; assert.deepEqual(did, []);
});
test('stop, then start continues the same task', async () => {
  const { agent, did, sent } = setup([[{ do: 'key', key: 'a' }, { do: 'key', key: 'b' }]], { slow: 80 });
  const p = agent.hear('first'); await sleep(30); agent.stop(); await p;
  assert.deepEqual(did, ['keya']); assert.equal(agent.paused.text, 'first');
  await agent.resume(); assert.match(sent.at(-1), /continue "first".*press a/s); assert.equal(agent.paused, null);
});
test('Claude waits while the user types', async () => {
  const { agent, did } = setup([[{ do: 'key', key: 'a' }, { do: 'done' }]]);
  agent.hold(true); const p = agent.hear('go'); await sleep(150); assert.deepEqual(did, []);
  agent.hold(false); await p; assert.deepEqual(did, ['keya']);
});
test('"yes, click it" confirms, and the rest of the sentence is not a new request', async () => {
  const { agent, did, sent } = setup([[{ do: 'click', ref: 3, risk: 'high' }, { do: 'done' }]]);
  let asked = 0; agent.on('confirm', () => { asked++; agent.hearing('yes'); agent.hear('Yes, you can.'); });
  await agent.hear('authorize it'); await agent.hear('Click the OK button');
  assert.deepEqual(did, ['click3']); assert.equal(asked, 1); assert.equal(sent.length, 1);
});
test('"yes, but..." does not click, and Claude hears what was being asked', async () => {
  const { agent, did, sent } = setup([[{ do: 'click', ref: 3, risk: 'high' }, { do: 'done' }]]);
  let p; agent.once('confirm', () => { p = agent.hear('yes but change the name first'); });
  await agent.hear('authorize it'); await p;
  assert.deepEqual(did, []); assert.match(sent.at(-1), /waiting for a yes to: click button "OK".*change the name first/s);
});
test('closes itself without touching any window, even mid-task', async () => {
  const { agent, did, sent } = setup([[{ do: 'key', key: 'a' }, { do: 'key', key: 'b' }]], { slow: 80 });
  let quit = 0; agent.on('quit', () => quit++);
  const p = agent.hear('first'); await sleep(30); await agent.hear('close yourself'); await p;
  assert.equal(quit, 1); assert.deepEqual(did, ['keya']); assert.equal(sent.length, 1);
});
