import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSheet } from './spritesheet.ts';

type Px = [number, number, number, number];
function img(w: number, h: number, at: (x: number, y: number) => Px) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(at(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
}
const RED: Px = [255, 0, 0, 255], BLUE: Px = [0, 0, 255, 255], CLEAR: Px = [0, 0, 0, 0];

test('2 frames of 32px in one row', () => {
  const sheet = img(64, 32, x => (x < 32 ? RED : BLUE));
  const { palette, stage } = importSheet(sheet, { frameW: 32, frameH: 32, rows: [{ anim: 'idle', frames: 2, fps: 4 }] });
  const f = stage.animations.idle!.frames;
  assert.equal(f.length, 2);
  assert.equal(palette[f[0][5][5]], '#ff0000'); assert.equal(palette[f[1][5][5]], '#0000ff');
  assert.equal(stage.animations.idle!.fps, 4);
});
test('64px frames are downscaled to 32×32', () => {
  const sheet = img(64, 64, (x, y) => (x < 32 && y < 32 ? RED : BLUE));
  const f = importSheet(sheet, { frameW: 64, frameH: 64, rows: [{ anim: 'idle', frames: 1, fps: 2 }] }).stage.animations.idle!.frames[0];
  assert.equal(f.length, 32); assert.equal(f[0].length, 32);
  assert.notEqual(f[0][0], f[31][31]);
});
test('20 colors reduced to 16', () => {
  const sheet = img(32, 32, x => [Math.min(255, x * 12), 0, 0, 255]);
  const r = importSheet(sheet, { frameW: 32, frameH: 32, rows: [{ anim: 'idle', frames: 1, fps: 2 }] });
  assert.equal(r.palette.length, 16);
  for (const row of r.stage.animations.idle!.frames[0]) for (const c of row) assert.ok(c >= 0 && c < 16);
});
test('transparent pixels become -1', () => {
  const sheet = img(32, 32, x => (x < 16 ? CLEAR : RED));
  const f = importSheet(sheet, { frameW: 32, frameH: 32, rows: [{ anim: 'idle', frames: 1, fps: 2 }] }).stage.animations.idle!.frames[0];
  assert.equal(f[0][0], -1); assert.equal(f[0][20], 0);
});
test('multiple rows map to animations', () => {
  const sheet = img(32, 64, (_, y) => (y < 32 ? RED : BLUE));
  const { stage } = importSheet(sheet, { frameW: 32, frameH: 32, rows: [{ anim: 'idle', frames: 1, fps: 2 }, { anim: 'walk', frames: 1, fps: 6 }] });
  assert.ok(stage.animations.idle && stage.animations.walk);
});
test('layout bigger than image throws', () => {
  assert.throws(() => importSheet(img(32, 32, () => RED), { frameW: 32, frameH: 32, rows: [{ anim: 'idle', frames: 2, fps: 2 }] }), /sheet too small/);
});
