import { xpFromTokens, DAILY_XP_CAP } from './usage.ts';

export type PetState = {
  xp: number; stage: number; bestStage: number;
  reserve: number; charged: boolean;
  streak: number; unfedDays: number; warnedWeak: boolean;
  fat: number; hibernating: boolean;
  /** First day hibernation applies (the day after it was started); absent in older saves. */
  hibernateFrom?: string;
  affection: number; pettedToday: number;
  /** Last completed local day that has been applied. */
  lastDay: string;
};
export type DayInput = { day: string; tokens: number; commits: number; releases: number };
export type DayEvent =
  | { kind: 'evolved'; toStage: number } | { kind: 'reverted' } | { kind: 'charged' }
  | { kind: 'weakWarning' } | { kind: 'wokeUp' };

export const RULES = {
  firstEvolveXp: 50, evolveGrowth: 1.6,
  maxCommitsPerDay: 10, commitReserve: 5, releaseReserve: 40, reserveMax: 100,
  unfedReserveCost: 30, chargedBonus: 0.25, chargedResetTo: 40,
  streakBonusPerDay: 0.05, streakBonusMax: 0.5,
  fatMax: 30, releaseFat: 3,
  hungryAt: 3, sadAt: 7, weakAt: 14, eggAt: 21,
  petAffection: 5, petPerDayMax: 20, affectionDecay: 5, affectionMax: 100,
} as const;

/** "YYYY-MM-DD" ± n days, calendar arithmetic (no time zones involved). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function newPet(today: string): PetState {
  return {
    xp: 0, stage: 0, bestStage: 0, reserve: 0, charged: false, streak: 0, unfedDays: 0, warnedWeak: false,
    fat: 0, hibernating: false, affection: 0, pettedToday: 0, lastDay: addDays(today, -1),
  };
}

export function evolveCost(toStage: number, bestStage: number): number {
  const full = Math.round(RULES.firstEvolveXp * RULES.evolveGrowth ** (toStage - 1));
  return toStage <= bestStage ? Math.round(full / 2) : full;
}

export function hungerLevel(unfedDays: number): 'ok' | 'hungry' | 'sad' | 'weak' {
  if (unfedDays >= RULES.weakAt) return 'weak';
  if (unfedDays >= RULES.sadAt) return 'sad';
  if (unfedDays >= RULES.hungryAt) return 'hungry';
  return 'ok';
}

const isFed = (d: DayInput) => d.tokens > 0 || d.commits > 0 || d.releases > 0;

export function applyDay(prev: PetState, d: DayInput): { state: PetState; events: DayEvent[] } {
  const s: PetState = { ...prev, lastDay: d.day };
  const events: DayEvent[] = [];
  s.affection = Math.max(0, s.affection - RULES.affectionDecay);
  s.pettedToday = 0;
  const fed = isFed(d);

  if (s.hibernating && !(s.hibernateFrom && d.day < s.hibernateFrom)) {
    if (fed) { s.hibernating = false; events.push({ kind: 'wokeUp' }); }
    else {
      s.fat = Math.max(0, s.fat - 1);
      if (s.fat === 0) { s.hibernating = false; events.push({ kind: 'wokeUp' }); }
      return { state: s, events };
    }
  }

  s.reserve = Math.min(RULES.reserveMax,
    s.reserve + Math.min(d.commits, RULES.maxCommitsPerDay) * RULES.commitReserve + d.releases * RULES.releaseReserve);

  const baseXp = xpFromTokens(d.tokens);
  if (fed) {
    const bonus = Math.min(RULES.streakBonusMax, RULES.streakBonusPerDay * s.streak);
    s.xp += Math.floor(baseXp * (1 + bonus));
    s.streak += 1; s.unfedDays = 0; s.warnedWeak = false;
    s.fat = Math.min(RULES.fatMax, s.fat + 1 + (baseXp >= DAILY_XP_CAP ? 1 : 0) + d.releases * RULES.releaseFat);
  } else if (s.reserve >= RULES.unfedReserveCost) {
    s.reserve -= RULES.unfedReserveCost;
  } else {
    s.unfedDays += 1; s.streak = 0;
    if (s.unfedDays >= RULES.eggAt) {
      Object.assign(s, { stage: 0, xp: 0, unfedDays: 0, warnedWeak: false });
      events.push({ kind: 'reverted' });
    } else if (s.unfedDays >= RULES.weakAt && !s.warnedWeak) {
      s.warnedWeak = true; events.push({ kind: 'weakWarning' });
    }
  }

  for (let cost = evolveCost(s.stage + 1, s.bestStage); s.xp >= cost; cost = evolveCost(s.stage + 1, s.bestStage)) {
    s.xp -= cost; s.stage += 1; s.bestStage = Math.max(s.bestStage, s.stage);
    events.push({ kind: 'evolved', toStage: s.stage });
    if (s.charged) { s.xp += Math.round(cost * RULES.chargedBonus); s.reserve = RULES.chargedResetTo; s.charged = false; }
  }

  if (!s.charged && s.reserve >= RULES.reserveMax) { s.charged = true; events.push({ kind: 'charged' }); }
  return { state: s, events };
}

/** Apply every completed day after s.lastDay, up to (not including) today. */
export function catchUp(s: PetState, inputs: DayInput[], today: string): { state: PetState; events: DayEvent[] } {
  const byDay = new Map(inputs.map(i => [i.day, i]));
  let state = s; const events: DayEvent[] = [];
  for (let d = addDays(s.lastDay, 1); d < today; d = addDays(d, 1)) {
    const r = applyDay(state, byDay.get(d) ?? { day: d, tokens: 0, commits: 0, releases: 0 });
    state = r.state; events.push(...r.events);
  }
  return { state, events };
}

/** Today's live view: a fed day so far is shown as if applied; an unfed partial day changes nothing yet. */
export function preview(s: PetState, today: DayInput): PetState {
  return isFed(today) ? applyDay(s, today).state : s;
}

/** Starts from tomorrow: today's coding still counts and doesn't wake the pet. */
export const startHibernation = (s: PetState, today: string): PetState =>
  (s.fat > 0 ? { ...s, hibernating: true, hibernateFrom: addDays(today, 1) } : s);
export const stopHibernation = (s: PetState): PetState => ({ ...s, hibernating: false });

export function petPet(s: PetState): PetState {
  if (s.pettedToday >= RULES.petPerDayMax) return s;
  return { ...s, affection: Math.min(RULES.affectionMax, s.affection + RULES.petAffection), pettedToday: s.pettedToday + RULES.petAffection };
}
