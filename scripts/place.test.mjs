import test from 'node:test';
import assert from 'node:assert/strict';
import { W, H, drop, clamp, defaultPlace, isPlace, onAreas } from '../src/place.mjs';
const area = { x: 0, y: 0, width: 1500, height: 900 };
const pill = (x, y) => ({ x, y, width: 240, height: 44 });
test('starts at the top centre', () => {
  assert.deepEqual(defaultPlace(area), { x: 750 - W / 2, y: 0, ax: 'center', ay: 'top' });
});
test('the pill stays exactly where it was dropped', () => {
  assert.deepEqual(drop(pill(200, 100), area), { x: 190, y: 86, ax: 'left', ay: 'top' });
  assert.deepEqual(drop(pill(1100, 700), area), { x: 1100 + 250 - W, y: 700 + 58 - H, ax: 'right', ay: 'bottom' });
  assert.deepEqual(drop(pill(630, 700), area), { x: 750 - W / 2, y: 758 - H, ax: 'center', ay: 'bottom' });
});
test('it can never be lost off screen', () => {
  assert.deepEqual(drop(pill(-200, -30), area), { x: 0, y: 0, ax: 'left', ay: 'top' });
  assert.deepEqual(drop(pill(1450, 890), area), { x: 1500 - W, y: 900 - H, ax: 'right', ay: 'bottom' });
  const second = { x: -1920, y: 0, width: 1920, height: 1040 };
  assert.equal(drop(pill(-1900, 20), second).x, -1910);
  assert.deepEqual(clamp({ x: -1900, y: 20, ax: 'left', ay: 'top' }, area), { x: 0, y: 20, ax: 'left', ay: 'top' });
});
test('a damaged saved position is not used', () => {
  assert.ok(isPlace(defaultPlace(area)));
  for (const p of [null, {}, { x: '1', y: 2, ax: 'left', ay: 'top' }, { x: 1, y: 2, ax: 'up', ay: 'top' }]) assert.ok(!isPlace(p));
});

test('only the bar and its boxes catch the mouse', () => {
  const win = { x: 484, y: 85 }, areas = [{ x: 10, y: 14, width: 360, height: 42 }];
  assert.equal(onAreas({ x: 500, y: 110 }, win, areas), true);
  assert.equal(onAreas({ x: 500, y: 200 }, win, areas), false);
  assert.equal(onAreas({ x: 485, y: 110 }, win, areas), false);
  assert.equal(onAreas({ x: 500, y: 110 }, win, []), false);
});
