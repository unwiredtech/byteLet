import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pickAnim, step, type Walker } from './behavior.ts';
import { drawFrame, drawHearts } from './render.ts';
import { validatePack } from './pack.ts';

const w = (over: Partial<Walker> = {}): Walker => ({ x: 100, dir: 1, anim: 'walk', animT: 0, pauseLeft: 0, dragging: false, ...over });
const never = () => 0.99, always = () => 0;

test('walks 40 px/s when idle', () => {
  assert.equal(step(w(), 500, 1000, 96, never, 'idle').x, 120);
});
test('hungry pets walk at half speed', () => {
  assert.equal(step(w(), 500, 1000, 96, never, 'idle', 20).x, 110);
});
test('bounces at the right edge', () => {
  const r = step(w({ x: 900 }), 1000, 1000, 96, never, 'idle');
  assert.equal(r.x, 904); assert.equal(r.dir, -1);
});
test('bounces at the left edge', () => {
  const r = step(w({ x: 5, dir: -1 }), 1000, 1000, 96, never, 'idle');
  assert.equal(r.x, 0); assert.equal(r.dir, 1);
});
test('may pause 2–6 s at a turn', () => {
  const r = step(w({ x: 900 }), 1000, 1000, 96, always, 'idle');
  assert.equal(r.pauseLeft, 2000);
  const p = step(r, 500, 1000, 96, never, 'idle');
  assert.equal(p.x, r.x); assert.equal(p.pauseLeft, 1500); assert.equal(p.anim, 'idle');
});
test('dragging holds still', () => {
  assert.equal(step(w({ dragging: true }), 1000, 1000, 96, never, 'idle').x, 100);
});
test('non-idle states hold still and play their animation', () => {
  const r = step(w(), 1000, 1000, 96, never, 'working');
  assert.equal(r.x, 100); assert.equal(r.anim, 'working');
});
test('animT advances, and resets on animation change', () => {
  const a = step(w({ anim: 'walk', animT: 100 }), 50, 1000, 96, never, 'idle');
  assert.equal(a.animT, 150);
  assert.equal(step(a, 50, 1000, 96, never, 'done').animT, 0);
});
test('pickAnim priorities', () => {
  assert.equal(pickAnim('working', 'ok', true, true), 'sleep');
  assert.equal(pickAnim('working', 'weak', false, false), 'hungry');
  assert.equal(pickAnim('waiting', 'hungry', false, false), 'waiting');
  assert.equal(pickAnim('done', 'ok', true, false), 'done');
  assert.equal(pickAnim('idle', 'ok', true, false), 'charged');
  assert.equal(pickAnim('idle', 'hungry', false, false), 'idle');
});

function fakeCtx() {
  const calls: [string, number, number, number, number][] = [];
  return { calls, fillStyle: '', fillRect(x: number, y: number, w: number, h: number) { calls.push([this.fillStyle, x, y, w, h]); } };
}
test('drawFrame paints only opaque cells at scale', () => {
  const frame = Array.from({ length: 32 }, () => Array(32).fill(-1));
  frame[0][0] = 1; frame[31][31] = 0;
  const ctx = fakeCtx();
  drawFrame(ctx, frame, ['#000000', '#ff0000'], 10, 20, 3);
  assert.deepEqual(ctx.calls, [['#ff0000', 10, 20, 3, 3], ['#000000', 103, 113, 3, 3]]);
});
test('chub widens the sprite up to 15% around its center', () => {
  const frame = Array.from({ length: 32 }, () => Array(32).fill(-1));
  frame[0][31] = 0;
  const ctx = fakeCtx();
  drawFrame(ctx, frame, ['#000000'], 0, 0, 3, 1);
  const [, x, , width] = ctx.calls[0];
  assert.ok(x > 93 && x + width <= 96 * 1.075 + 1);
});
test('drawHearts paints something only when affection ≥ 70', () => {
  const a = fakeCtx(); drawHearts(a, 0, 0, 3, 69, 0); assert.equal(a.calls.length, 0);
  const b = fakeCtx(); drawHearts(b, 0, 0, 3, 70, 0); assert.ok(b.calls.length > 0);
});
test('starter pet (Bytelet) is a valid pack', () => {
  const pack = JSON.parse(fs.readFileSync(new URL('../pets/bytelet/pet.json', import.meta.url), 'utf8'));
  assert.equal(validatePack(pack).ok, true);
});
test('frameIndex wraps and never goes negative', async () => {
  const { frameIndex } = await import('./render.ts');
  assert.equal(frameIndex(0, 4, 2), 0);
  assert.equal(frameIndex(250, 4, 2), 1);
  assert.equal(frameIndex(500, 4, 2), 0);
  assert.equal(frameIndex(-16, 4, 2), 0);
  assert.equal(frameIndex(Number.NaN, 4, 2), 0);
});
