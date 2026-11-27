import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePack, resolveAnim } from './pack.ts';

const blank = (): number[][] => Array.from({ length: 32 }, () => Array(32).fill(-1));
const anim = () => ({ fps: 4, frames: [blank()] });
const minimal = (): any => ({
  name: 'Sprout', author: 'me', type: 'leaf',
  stats: { hp: 10, atk: 5, def: 5, spd: 5 }, moves: ['tackle'],
  palette: ['#000000', '#ffcc00'],
  stages: [{ name: 'Egg', animations: { idle: anim() } }],
});
const errs = (x: unknown) => { const r = validatePack(x); assert.equal(r.ok, false); return (r as any).errors as string[]; };

test('accepts minimal pack', () => {
  assert.equal(validatePack(minimal()).ok, true);
});
test('rejects stage without idle', () => {
  const p = minimal(); p.stages[0].animations = { walk: anim() };
  assert.ok(errs(p).some(e => e.includes('stages[0].animations.idle')));
});
test('rejects palette over 16', () => {
  const p = minimal(); p.palette = Array(17).fill('#ffffff');
  assert.ok(errs(p).some(e => e.includes('palette')));
});
test('rejects non-hex color', () => {
  const p = minimal(); p.palette[1] = 'red';
  assert.ok(errs(p).some(e => e.includes('palette[1]')));
});
test('rejects frame with 31 rows', () => {
  const p = minimal(); p.stages[0].animations.idle.frames[0].pop();
  assert.ok(errs(p).some(e => e.includes('frames[0]')));
});
test('rejects index >= palette length', () => {
  const p = minimal(); p.stages[0].animations.idle.frames[0][3][3] = 2;
  assert.ok(errs(p).length > 0);
});
test('rejects fps <= 0 or > 30', () => {
  const a = minimal(); a.stages[0].animations.idle.fps = 0; errs(a);
  const b = minimal(); b.stages[0].animations.idle.fps = 31; errs(b);
});
test('rejects unknown top-level key', () => {
  const p = minimal(); p.script = 'alert(1)';
  assert.ok(errs(p).some(e => e.includes('script')));
});
test('rejects unknown animation name', () => {
  const p = minimal(); p.stages[0].animations.dance = anim();
  assert.ok(errs(p).some(e => e.includes('dance')));
});
test('rejects name over 40 chars', () => {
  const p = minimal(); p.name = 'x'.repeat(41); errs(p);
});
test('rejects zero stages', () => {
  const p = minimal(); p.stages = []; errs(p);
});
test('rejects non-object input', () => {
  errs(null); errs('{}'); errs([]);
});
test('resolveAnim falls back charged→done→idle', () => {
  const idle = anim(); const done = anim();
  assert.equal(resolveAnim({ name: 's', animations: { idle } }, 'charged'), idle);
  assert.equal(resolveAnim({ name: 's', animations: { idle, done } }, 'charged'), done);
  const walk = anim();
  assert.equal(resolveAnim({ name: 's', animations: { idle, walk } }, 'working'), walk);
});
