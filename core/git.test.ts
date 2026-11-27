import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitLogArgs, gitTagArgs, countActivity } from './git.ts';

const TZ = 'Asia/Manila';
const me = 'dev@example.com';

test('gitLogArgs', () => {
  assert.deepEqual(gitLogArgs('2026-11-27T00:00:00+08:00', me),
    ['log', '--all', '--no-merges', '--since=2026-11-27T00:00:00+08:00', '--author=dev@example.com', '--format=%H %cI']);
});
test('gitTagArgs', () => {
  assert.deepEqual(gitTagArgs(), ['for-each-ref', 'refs/tags', '--format=%(refname:short) %(creatordate:iso-strict) %(taggeremail)']);
});
test('counts commits per local day, duplicate hash once', () => {
  const log = 'aaa 2026-11-28T10:00:00+08:00\nbbb 2026-11-28T23:30:00+08:00\naaa 2026-11-28T10:00:00+08:00\nccc 2026-11-28T16:30:00Z\n';
  assert.deepEqual(countActivity(log, '', me, TZ), {
    '2026-11-28': { commits: 2, releases: 0 },
    '2026-11-29': { commits: 1, releases: 0 },
  });
});
test('releases: own annotated tags and lightweight tags count, others ignored', () => {
  const tags = 'v1.0 2026-11-28T12:00:00+08:00 <DEV@example.com>\nv1.1 2026-11-28T13:00:00+08:00 <other@x.com>\nv1.2 2026-11-28T14:00:00+08:00 \n';
  assert.deepEqual(countActivity('', tags, me, TZ), { '2026-11-28': { commits: 0, releases: 2 } });
});
test('empty or junk output → {}', () => {
  assert.deepEqual(countActivity('', '', me, TZ), {});
  assert.deepEqual(countActivity('fatal: not a git repository\n', 'garbage\n', me, TZ), {});
});
