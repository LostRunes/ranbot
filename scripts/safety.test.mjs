import test from 'node:test';
import assert from 'node:assert/strict';
import { risk, isStop, isYes, isNo, isQuit, confirms } from '../src/safety.mjs';
const btn = (name, type = 'button') => ({ name, type });
test('risky actions', () => {
  assert.equal(risk({ do: 'click' }, btn('Pay now')), 'yes');
  assert.equal(risk({ do: 'click' }, btn('Send')), 'pause');
  assert.equal(risk({ do: 'click' }, btn('New tab')), 'go');
  assert.equal(risk({ do: 'click' }, btn('Delete', 'text')), 'go');
  assert.equal(risk({ do: 'key', key: 'enter' }, null, { process: 'WindowsTerminal' }), 'yes');
  assert.equal(risk({ do: 'type', text: 'dir\n' }, null, { process: 'pwsh' }), 'yes');
  assert.equal(risk({ do: 'type', text: 'dir' }, null, { process: 'pwsh' }), 'go');
  assert.equal(risk({ do: 'key', key: 'enter' }, null, { process: 'explorer', class: '#32770', title: 'Run' }), 'yes');
  assert.equal(risk({ do: 'key', key: 'enter', risk: 'send' }, null, { process: 'WhatsApp' }), 'pause');
  assert.equal(risk({ do: 'click', risk: 'high' }, btn('Continue')), 'yes');
  assert.equal(risk({ do: 'key', key: 'delete' }, null, { process: 'explorer' }), 'yes');
});
test('stop, yes and no', () => {
  for (const s of ['Stop.', 'stop stop', 'No, wait!', 'cancel that', 'okay stop', 'Never mind']) assert.ok(isStop(s), s);
  for (const s of ['stop the music', 'wait for the page to load', 'cancel my subscription']) assert.ok(!isStop(s), s);
  for (const s of ['Yes.', 'yeah do it', 'Go ahead']) assert.ok(isYes(s), s);
  for (const s of ['yes but change the name', 'yesterday']) assert.ok(!isYes(s), s);
  assert.ok(isNo("No, don't"));
});
test('keyboard presses are checked too', () => {
  assert.equal(risk({ do: 'key', key: 'enter' }, null, {}, btn('Delete')), 'yes');
  assert.equal(risk({ do: 'key', key: 'space' }, null, {}, btn('Pay now')), 'yes');
  assert.equal(risk({ do: 'key', key: 'enter' }, null, {}, btn('Search', 'edit')), 'go');
  assert.equal(risk({ do: 'key', key: 'ctrl+l' }, null, {}, btn('Delete')), 'go');
  assert.equal(risk({ do: 'key', key: 'enter' }, null, { process: 'Antigravity IDE' }, btn('Terminal 1, powershell', 'edit')), 'yes');
});
test('a natural yes confirms the waiting action, and only that one', () => {
  const click = { do: 'click', name: 'Authorize octocat' };
  for (const s of ['Yes, you can', 'Yes click the authorize button', 'Click it.', 'click authorize', 'Authorize', 'yes please go ahead and click it', 'I said yes', 'I said click it', 'Okay, do it', 'You can click it']) assert.ok(confirms(s, click), s);
  for (const s of ['yes but not that one', 'yes, click Cancel', "don\u2019t click it", 'do not authorize', "yes, and open Gmail", 'did you click it', 'I can click it', 'what does authorize do', 'the button', 'wait', "you can't"]) assert.ok(!confirms(s, click), s);
  assert.ok(!confirms("don't click it", { do: 'click', name: "Don't allow" }));
  assert.ok(confirms('press it', { do: 'key' }));
  assert.ok(!confirms('delete everything', { do: 'click', name: 'Delete' }));
});
test('closing Ranbot itself, not something else', () => {
  for (const s of ['Close yourself.', 'quit Ranbot', 'Okay, can you close yourself now?', 'exit ran bot', 'turn yourself off', 'shut yourself down', 'close the voice agent']) assert.ok(isQuit(s), s);
  for (const s of ['quit', 'close the calculator', 'close the ranbot folder', "don't close yourself", 'shut down', 'turn off the wifi', 'close the voice agent tab']) assert.ok(!isQuit(s), s);
});
