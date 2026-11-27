import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveFromSessions, recordUsage, recordActivity, dayInputs, pruneHistory, todayInput, nextFormProgress, gitSince, drainUntilEmpty, mergeActivity } from './app.ts';
import { newPet, catchUp, applyDay, type DayInput } from './progress.ts';

test('liveFromSessions: most recent update wins; stale or none → idle', () => {
  const now = 10_000;
  assert.equal(liveFromSessions([], now), 'idle');
  assert.equal(liveFromSessions([{ state: 'working', updated: now - 5 }, { state: 'done', updated: now - 50 }], now), 'working');
  assert.equal(liveFromSessions([{ state: 'working', updated: now - 601 }], now), 'idle');
  assert.equal(liveFromSessions([{ state: 'bogus', updated: now }], now), 'idle');
});
test('a session waiting for you beats a newer working one', () => {
  assert.equal(liveFromSessions([{ state: 'waiting', updated: 90 }, { state: 'working', updated: 100 }], 100), 'waiting');
});
test('recordUsage adds tokens and merges cwds', () => {
  let h = recordUsage({}, { byDay: { '2026-11-28': 100 }, cwds: { '2026-11-28': ['/a'] }, consumed: 0 });
  h = recordUsage(h, { byDay: { '2026-11-28': 50 }, cwds: { '2026-11-28': ['/a', '/b'] }, consumed: 0 });
  assert.deepEqual(h['2026-11-28'], { tokens: 150, commits: 0, releases: 0, cwds: ['/a', '/b'] });
});
test('recordActivity replaces counts for the days it covers only', () => {
  let h = recordUsage({}, { byDay: { '2026-11-27': 1, '2026-11-28': 1 }, cwds: {}, consumed: 0 });
  h = recordActivity(h, { '2026-11-28': { commits: 3, releases: 1 } }, ['2026-11-27', '2026-11-28']);
  h = recordActivity(h, { '2026-11-28': { commits: 2, releases: 0 } }, ['2026-11-28']);
  assert.equal(h['2026-11-28'].commits, 2); assert.equal(h['2026-11-28'].releases, 0);
  assert.equal(h['2026-11-27'].commits, 0); assert.equal(h['2026-11-27'].tokens, 1);
});
test('dayInputs / todayInput / pruneHistory', () => {
  const h = recordUsage({}, { byDay: { '2026-11-01': 5, '2026-11-27': 7, '2026-11-28': 9 }, cwds: {}, consumed: 0 });
  assert.deepEqual(dayInputs(h).map(d => d.day), ['2026-11-01', '2026-11-27', '2026-11-28']);
  assert.deepEqual(todayInput(h, '2026-11-28'), { day: '2026-11-28', tokens: 9, commits: 0, releases: 0 });
  assert.deepEqual(todayInput(h, '2026-11-29'), { day: '2026-11-29', tokens: 0, commits: 0, releases: 0 });
  assert.deepEqual(Object.keys(pruneHistory(h, '2026-11-27')), ['2026-11-27', '2026-11-28']);
});
test('nextFormProgress', () => {
  assert.deepEqual(nextFormProgress({ ...newPet('2026-11-28'), xp: 25 }), { xp: 25, need: 50, pct: 50 });
});
test('gitSince: local midnight of the earlier of lastDay+1 and two days ago', () => {
  assert.equal(gitSince('2026-11-27', '2026-11-28'), '2026-11-26');
  assert.equal(gitSince('2026-11-01', '2026-11-28'), '2026-11-02');
});
test('30-day simulation', () => {
  const inputs: DayInput[] = [];
  const day = (i: number) => `2026-11-${String(i).padStart(2, '0')}`;
  for (let i = 1; i <= 20; i++) inputs.push({ day: day(i), tokens: 300_000, commits: i % 5 === 0 ? 2 : 0, releases: i === 10 ? 1 : 0 });
  // days 21–30: nothing
  const start = { ...newPet('2026-11-01') };
  const { state, events } = catchUp(start, inputs, '2026-12-01');
  // XP per fed day = floor(30 × (1 + min(.5, .05 × streak))) → 30,31,33,34,36,37,39,40,42,43,45×10 = 815 over 20 days
  // costs: 50, 80, 128, 205, 328 → reaches stage 4 at 463 total; remaining 352 < 328? no → stage 5 at 791; 24 left
  assert.equal(state.stage, 5);
  assert.equal(state.xp, 24);
  assert.equal(events.filter(e => e.kind === 'evolved').length, 5);
  // reserve: day5 +10, day10 +10+40, day15 +10, day20 +10 = 80 → unfed days 21,22 spend 60 → 20 left; days 23–30 hungry (8 days)
  assert.equal(state.reserve, 20);
  assert.equal(state.unfedDays, 8);
  // fat: 20 fed days +1 each, release +3 → 23
  assert.equal(state.fat, 23);
  assert.equal(applyDay(state, { day: '2026-12-01', tokens: 1, commits: 0, releases: 0 }).state.unfedDays, 0);
});
test('drainUntilEmpty keeps reading until a poll returns nothing', async () => {
  const sizes = [3, 2, 0, 5];
  let calls = 0;
  const total = await drainUntilEmpty(async () => { calls++; return sizes.shift()!; });
  assert.equal(calls, 3); assert.equal(total, 5);
});
test('drainUntilEmpty stops at the round limit', async () => {
  let calls = 0;
  await drainUntilEmpty(async () => { calls++; return 1; }, 4);
  assert.equal(calls, 4);
});
test('mergeActivity sums per-repo counts by day', () => {
  assert.deepEqual(mergeActivity([{ '2026-11-28': { commits: 2, releases: 0 } }, { '2026-11-28': { commits: 1, releases: 1 }, '2026-11-27': { commits: 1, releases: 0 } }]),
    { '2026-11-28': { commits: 3, releases: 1 }, '2026-11-27': { commits: 1, releases: 0 } });
});
