import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newPet, evolveCost, applyDay, catchUp, hungerLevel, startHibernation, stopHibernation, petPet, preview,
  type PetState, type DayInput,
} from './progress.ts';

const base = (over: Partial<PetState> = {}): PetState => ({ ...newPet('2026-11-28'), lastDay: '2026-11-27', ...over });
const day = (over: Partial<DayInput> = {}): DayInput => ({ day: '2026-11-28', tokens: 0, commits: 0, releases: 0, ...over });
const kinds = (ev: { kind: string }[]) => ev.map(e => e.kind);

test('newPet starts as an egg with lastDay = yesterday', () => {
  const p = newPet('2026-11-28');
  assert.equal(p.stage, 0); assert.equal(p.reserve, 0); assert.equal(p.lastDay, '2026-11-27');
});
test('evolveCost', () => {
  assert.equal(evolveCost(1, 0), 50); assert.equal(evolveCost(2, 0), 80);
  assert.equal(evolveCost(3, 0), 128); assert.equal(evolveCost(2, 5), 40);
});
test('fed day 500k tokens, streak 0 → +50 XP, evolves to stage 1 with 0 left', () => {
  const { state, events } = applyDay(base(), day({ tokens: 500_000 }));
  assert.equal(state.stage, 1); assert.equal(state.xp, 0); assert.equal(state.streak, 1);
  assert.deepEqual(events, [{ kind: 'evolved', toStage: 1 }]);
});
test('streak bonus uses streak before today, capped at 50%', () => {
  assert.equal(applyDay(base({ streak: 10, stage: 5, bestStage: 5 }), day({ tokens: 200_000 })).state.xp, 30);
  assert.equal(applyDay(base({ streak: 20, stage: 5, bestStage: 5 }), day({ tokens: 200_000 })).state.xp, 30);
  assert.equal(applyDay(base({ streak: 4, stage: 5, bestStage: 5 }), day({ tokens: 200_000 })).state.xp, 24);
});
test('reserve: commits capped at 10, release +40, max 100', () => {
  assert.equal(applyDay(base(), day({ commits: 12 })).state.reserve, 50);
  assert.equal(applyDay(base(), day({ commits: 1, releases: 1 })).state.reserve, 45);
  assert.equal(applyDay(base({ reserve: 90 }), day({ releases: 1 })).state.reserve, 100);
});
test('unfed day with reserve 45 spends 30, streak kept', () => {
  const { state } = applyDay(base({ reserve: 45, streak: 4, unfedDays: 0 }), day());
  assert.equal(state.reserve, 15); assert.equal(state.streak, 4); assert.equal(state.unfedDays, 0);
});
test('unfed day with reserve 10 → hungry counter, streak reset', () => {
  const { state } = applyDay(base({ reserve: 10, streak: 4 }), day());
  assert.equal(state.unfedDays, 1); assert.equal(state.streak, 0); assert.equal(state.reserve, 10);
});
test('weak warning once at 14', () => {
  const a = applyDay(base({ unfedDays: 13 }), day());
  assert.deepEqual(kinds(a.events), ['weakWarning']);
  const b = applyDay(a.state, day({ day: '2026-11-29' }));
  assert.deepEqual(kinds(b.events), []);
});
test('21 unfed days → back to egg, bestStage kept', () => {
  const { state, events } = applyDay(base({ unfedDays: 20, stage: 3, bestStage: 3, xp: 70, warnedWeak: true }), day());
  assert.deepEqual(kinds(events), ['reverted']);
  assert.equal(state.stage, 0); assert.equal(state.xp, 0); assert.equal(state.bestStage, 3); assert.equal(state.unfedDays, 0);
});
test('regrow costs half', () => {
  const { state } = applyDay(base({ bestStage: 3 }), day({ tokens: 400_000 }));
  assert.equal(state.stage, 1); assert.equal(state.xp, 15);
});
test('a big day can evolve twice', () => {
  const { events } = applyDay(base({ xp: 60 }), day({ tokens: 1_000_000 }));
  assert.deepEqual(events, [{ kind: 'evolved', toStage: 1 }, { kind: 'evolved', toStage: 2 }]);
});
test('reaching 100 reserve → charged; next evolution adds 25% bonus and resets reserve to 40', () => {
  const a = applyDay(base({ reserve: 60, stage: 1, bestStage: 1 }), day({ releases: 1 }));
  assert.ok(kinds(a.events).includes('charged')); assert.equal(a.state.charged, true);
  const b = applyDay({ ...a.state, xp: 70 }, day({ day: '2026-11-29', tokens: 100_000 }));
  // 70 + 10 (+5% streak 1 → floor 10.5 = 10) = 80 → evolve to 2 (cost 80), +20 bonus
  assert.equal(b.state.stage, 2); assert.equal(b.state.xp, 20);
  assert.equal(b.state.reserve, 40); assert.equal(b.state.charged, false);
});
test('fat: fed +1, cap day +2, release +3 each, max 30', () => {
  assert.equal(applyDay(base(), day({ tokens: 1 })).state.fat, 1);
  assert.equal(applyDay(base(), day({ tokens: 1_000_000 })).state.fat, 2);
  assert.equal(applyDay(base(), day({ commits: 2, releases: 2 })).state.fat, 7);
  assert.equal(applyDay(base({ fat: 29 }), day({ tokens: 1_000_000 })).state.fat, 30);
});
test('hibernation burns fat then wakes, no hunger', () => {
  let s = startHibernation(base({ fat: 3, streak: 5 }), '2026-11-27');
  assert.equal(s.hibernating, true);
  const ev: string[] = [];
  for (const d of ['2026-11-28', '2026-11-29', '2026-11-30']) { const r = applyDay(s, day({ day: d })); s = r.state; ev.push(...kinds(r.events)); }
  assert.deepEqual(ev, ['wokeUp']);
  assert.equal(s.fat, 0); assert.equal(s.unfedDays, 0); assert.equal(s.streak, 5); assert.equal(s.hibernating, false);
  const r4 = applyDay(s, day({ day: '2026-12-01' }));
  assert.equal(r4.state.unfedDays, 1);
});
test('coding while hibernating wakes the pet and counts normally', () => {
  const r = applyDay(startHibernation(base({ fat: 5 }), '2026-11-27'), day({ tokens: 100_000 }));
  assert.deepEqual(kinds(r.events), ['wokeUp']);
  assert.equal(r.state.hibernating, false); assert.equal(r.state.xp, 10); assert.equal(r.state.fat, 6);
});
test('startHibernation with no fat does nothing; stopHibernation wakes', () => {
  assert.equal(startHibernation(base(), '2026-11-28').hibernating, false);
  assert.equal(stopHibernation(startHibernation(base({ fat: 2 }), '2026-11-28')).hibernating, false);
});
test('petting: +5 each, +20 max per day, decays 5 per day', () => {
  let s = base();
  for (let i = 0; i < 5; i++) s = petPet(s);
  assert.equal(s.affection, 20);
  s = applyDay(s, day({ tokens: 1 })).state;
  assert.equal(s.affection, 15);
  s = petPet(s); assert.equal(s.affection, 20);
  assert.equal(applyDay(base({ affection: 3 }), day({ tokens: 1 })).state.affection, 0);
});
test('hungerLevel thresholds', () => {
  assert.equal(hungerLevel(2), 'ok'); assert.equal(hungerLevel(3), 'hungry');
  assert.equal(hungerLevel(7), 'sad'); assert.equal(hungerLevel(14), 'weak');
});
test('catchUp applies each missed completed day once', () => {
  const s = { ...newPet('2026-11-01'), lastDay: '2026-11-01' };
  const { state, events } = catchUp(s, [], '2026-11-23');
  assert.deepEqual(kinds(events), ['weakWarning', 'reverted']);
  assert.equal(state.lastDay, '2026-11-22');
  assert.equal(state.unfedDays, 0);
});
test('catchUp uses matching inputs and does not apply today', () => {
  const s = { ...newPet('2026-11-28'), lastDay: '2026-11-26' };
  const { state } = catchUp(s, [{ day: '2026-11-27', tokens: 300_000, commits: 0, releases: 0 }, { day: '2026-11-28', tokens: 900_000, commits: 0, releases: 0 }], '2026-11-28');
  assert.equal(state.xp, 30); assert.equal(state.lastDay, '2026-11-27');
});
test('catchUp across a month boundary', () => {
  const s = { ...newPet('2026-11-30'), lastDay: '2026-11-29', reserve: 100 };
  assert.equal(catchUp(s, [], '2026-12-02').state.lastDay, '2026-12-01');
});
test('preview: shows live progress for a fed day, ignores an unfed partial day', () => {
  const s = base({ reserve: 50 });
  assert.equal(preview(s, day({ tokens: 300_000 })).xp, 30);
  assert.equal(preview(s, day()).reserve, 50);
});
test('hibernating on a day you already coded starts tomorrow, not undone', () => {
  const s = startHibernation(base({ fat: 5 }), '2026-11-28');
  assert.equal(preview(s, day({ tokens: 100_000 })).hibernating, true);
  const r = applyDay(s, day({ tokens: 100_000 }));
  assert.deepEqual(kinds(r.events), []);
  assert.equal(r.state.hibernating, true); assert.equal(r.state.xp, 10);
  const next = applyDay(r.state, day({ day: '2026-11-29' }));
  assert.equal(next.state.fat, 5); assert.equal(next.state.unfedDays, 0);
});
