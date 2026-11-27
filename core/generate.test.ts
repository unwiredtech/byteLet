import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNewPetPrompt, buildNextStagePrompt, extractJson, generateWithRetry, fallbackStage,
  decodeRows, fromCompact, validateNewPet, validateNextStage,
} from './generate.ts';
import type { PetPack } from './types.ts';

const rows = (ch = '.') => Array(32).fill(ch.repeat(32));
const compactPet = () => ({
  name: 'Zap', author: 'Claude', type: 'spark', stats: { hp: 5, atk: 5, def: 5, spd: 5 }, moves: ['zap'],
  palette: ['#000000', '#ffee00'],
  stages: [{ name: 'Egg', animations: { idle: { fps: 2, frames: [rows('0')] } } },
           { name: 'Zapling', animations: { idle: { fps: 2, frames: [rows('1')] }, walk: { fps: 4, frames: [rows('.'), rows('1')] } } }],
});

test('decodeRows: hex digits and dots', () => {
  const f = decodeRows(['.1' + 'f'.repeat(30), ...Array(31).fill('.'.repeat(32))]);
  assert.equal(f[0][0], -1); assert.equal(f[0][1], 1); assert.equal(f[0][2], 15);
});
test('fromCompact converts string-row frames to grids', () => {
  const p = fromCompact(compactPet()) as PetPack;
  assert.equal(p.stages[1].animations.walk!.frames[1][0][0], 1);
});
test('validateNewPet accepts a good compact pet and requires 2 stages', () => {
  assert.equal(validateNewPet(compactPet()).ok, true);
  const one = compactPet(); one.stages.pop();
  assert.equal(validateNewPet(one).ok, false);
});
test('validateNextStage checks the stage against the pack palette', () => {
  const pack = fromCompact(compactPet()) as PetPack;
  assert.equal(validateNextStage(pack)({ name: 'Zapper', animations: { idle: { fps: 2, frames: [rows('1')] } } }).ok, true);
  assert.equal(validateNextStage(pack)({ name: 'Zapper', animations: { idle: { fps: 2, frames: [rows('5')] } } }).ok, false);
});
test('extractJson handles code fences and chatter', () => {
  assert.deepEqual(extractJson('Here you go:\n```json\n{"a":{"b":"}"}}\n```\nEnjoy'), { a: { b: '}' } });
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"broken": '), null);
});
test('new pet prompt includes description; blank means surprise', () => {
  assert.ok(buildNewPetPrompt('a sleepy cactus').includes('a sleepy cactus'));
  assert.ok(buildNewPetPrompt('  ').toLowerCase().includes('surprise'));
  assert.ok(buildNewPetPrompt('x').includes('32'));
});
test('next stage prompt carries palette, current form and habits', () => {
  const pack = fromCompact(compactPet()) as PetPack;
  const p = buildNextStagePrompt(pack, { commits: 30, releases: 0 });
  assert.ok(p.includes('#ffee00')); assert.ok(p.includes('Zapling')); assert.ok(p.toLowerCase().includes('sturdier'));
  assert.ok(buildNextStagePrompt(pack, { commits: 0, releases: 3 }).toLowerCase().includes('flashier'));
});
const ok = (x: unknown) => (x && (x as any).good ? { ok: true as const, value: x } : { ok: false as const, errors: ['not good'] });
test('retry once with errors, then succeed', async () => {
  const prompts: string[] = [];
  const outs = ['{"good":false}', '{"good":true}'];
  const r = await generateWithRetry(async p => { prompts.push(p); return outs.shift()!; }, 'P', ok);
  assert.equal(r.ok, true); assert.equal(prompts.length, 2); assert.ok(prompts[1].includes('not good'));
});
test('invalid twice → invalid-output', async () => {
  let n = 0;
  const r = await generateWithRetry(async () => { n++; return 'nope'; }, 'P', ok);
  assert.deepEqual(r, { ok: false, reason: 'invalid-output' }); assert.equal(n, 2);
});
test('runner throws → claude-unavailable, no retry', async () => {
  let n = 0;
  const r = await generateWithRetry(async () => { n++; throw new Error('ENOENT'); }, 'P', ok);
  assert.deepEqual(r, { ok: false, reason: 'claude-unavailable' }); assert.equal(n, 1);
});
test('fallbackStage hue-shifts the palette and keeps the frames', () => {
  const pack = fromCompact(compactPet()) as PetPack;
  const { stage, palette } = fallbackStage(pack.stages[1], pack.palette, 3);
  assert.equal(palette.length, 2); assert.notEqual(palette[1], '#ffee00'); assert.equal(palette[0], '#000000');
  assert.equal(stage.animations.idle, pack.stages[1].animations.idle);
  assert.ok(stage.name.includes('3'));
});
