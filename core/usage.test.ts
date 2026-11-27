import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscriptChunk, xpFromTokens } from './usage.ts';

const opts = { timeZone: 'Asia/Manila', excludeCwd: '/home/u/.codepet/gen' };
const asst = (ts: string, usage: object, id = Math.random().toString(36), cwd = '/proj') =>
  JSON.stringify({ type: 'assistant', timestamp: ts, cwd, message: { id, usage } }) + '\n';
const u = (input: number, output: number, cw = 0, cr = 0) =>
  ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: cw, cache_read_input_tokens: cr });

test('sums assistant entries for the day', () => {
  const t = asst('2026-11-28T02:00:00Z', u(100, 50)) + asst('2026-11-28T03:00:00Z', u(10, 5, 1000)) + asst('2026-11-28T04:00:00Z', u(1, 1));
  assert.deepEqual(parseTranscriptChunk(t, opts).byDay, { '2026-11-28': 1167 });
});
test('ignores cache reads', () => {
  const t = asst('2026-11-28T02:00:00Z', u(100, 0, 0, 999999));
  assert.equal(parseTranscriptChunk(t, opts).byDay['2026-11-28'], 100);
});
test('ignores user entries and lines without usage', () => {
  const t = JSON.stringify({ type: 'user', timestamp: '2026-11-28T02:00:00Z', message: { usage: u(5, 5) } }) + '\n'
    + JSON.stringify({ type: 'assistant', timestamp: '2026-11-28T02:00:00Z', message: {} }) + '\n';
  assert.deepEqual(parseTranscriptChunk(t, opts).byDay, {});
});
test('skips a garbage line in the middle', () => {
  const t = asst('2026-11-28T02:00:00Z', u(1, 1)) + '{"bad\n' + asst('2026-11-28T02:00:00Z', u(1, 1));
  assert.equal(parseTranscriptChunk(t, opts).byDay['2026-11-28'], 4);
});
test('trailing partial line is not consumed', () => {
  const full = asst('2026-11-28T02:00:00Z', u(1, 1));
  const r = parseTranscriptChunk(full + '{"type":"assis', opts);
  assert.equal(r.consumed, Buffer.byteLength(full));
  assert.equal(r.byDay['2026-11-28'], 2);
});
test('consumed counts bytes, not characters', () => {
  const line = JSON.stringify({ type: 'user', text: 'ñandú 🐣' }) + '\n';
  assert.equal(parseTranscriptChunk(line, opts).consumed, Buffer.byteLength(line));
});
test('splits days at local midnight', () => {
  const t = asst('2026-11-28T15:59:00Z', u(1, 0)) + asst('2026-11-28T16:01:00Z', u(2, 0));
  assert.deepEqual(parseTranscriptChunk(t, opts).byDay, { '2026-11-28': 1, '2026-11-29': 2 });
});
test('excluded cwd ignored', () => {
  const t = asst('2026-11-28T02:00:00Z', u(500, 500), 'a', opts.excludeCwd);
  assert.deepEqual(parseTranscriptChunk(t, opts).byDay, {});
});
test('duplicate message id counted once', () => {
  const t = asst('2026-11-28T02:00:00Z', u(10, 10), 'msg1') + asst('2026-11-28T02:00:01Z', u(10, 10), 'msg1');
  assert.equal(parseTranscriptChunk(t, opts).byDay['2026-11-28'], 20);
});
test('collects cwds per day', () => {
  const t = asst('2026-11-28T02:00:00Z', u(1, 0), 'a', '/a') + asst('2026-11-28T03:00:00Z', u(1, 0), 'b', '/b') + asst('2026-11-28T04:00:00Z', u(1, 0), 'c', '/a');
  assert.deepEqual(parseTranscriptChunk(t, opts).cwds, { '2026-11-28': ['/a', '/b'] });
});
test('xpFromTokens caps and floors', () => {
  assert.equal(xpFromTokens(2_500_000), 100);
  assert.equal(xpFromTokens(9_999), 0);
  assert.equal(xpFromTokens(25_000), 2);
});
