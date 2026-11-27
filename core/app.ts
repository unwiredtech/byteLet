import type { Live } from './behavior.ts';
import type { Activity } from './git.ts';
import { addDays, evolveCost, type DayInput, type PetState } from './progress.ts';
import type { ChunkResult } from './usage.ts';

export type DayRecord = { tokens: number; commits: number; releases: number; cwds: string[] };
export type History = Record<string, DayRecord>;

const STALE_SECS = 600;
const LIVE: Live[] = ['idle', 'working', 'waiting', 'done'];

/** What Claude Code is doing right now, across all sessions. A session that needs you wins. */
export function liveFromSessions(sessions: { state?: unknown; updated?: unknown }[], nowSec: number): Live {
  const fresh = sessions
    .filter(s => typeof s.updated === 'number' && nowSec - s.updated <= STALE_SECS && LIVE.includes(s.state as Live))
    .sort((a, b) => (b.updated as number) - (a.updated as number));
  if (fresh.some(s => s.state === 'waiting')) return 'waiting';
  return (fresh[0]?.state as Live) ?? 'idle';
}

const blank = (): DayRecord => ({ tokens: 0, commits: 0, releases: 0, cwds: [] });

export function recordUsage(h: History, chunk: Pick<ChunkResult, 'byDay' | 'cwds'>): History {
  const out: History = { ...h };
  for (const day of new Set([...Object.keys(chunk.byDay), ...Object.keys(chunk.cwds)])) {
    const r = { ...(out[day] ?? blank()) };
    r.tokens += chunk.byDay[day] ?? 0;
    r.cwds = [...new Set([...r.cwds, ...(chunk.cwds[day] ?? [])])].sort();
    out[day] = r;
  }
  return out;
}

/** Git counts are full recounts, so they replace (not add to) the days that were scanned. */
export function recordActivity(h: History, activity: Activity, scannedDays: string[]): History {
  const out: History = { ...h };
  for (const day of scannedDays) {
    const a = activity[day] ?? { commits: 0, releases: 0 };
    out[day] = { ...(out[day] ?? blank()), commits: a.commits, releases: a.releases };
  }
  return out;
}

export const dayInputs = (h: History): DayInput[] =>
  Object.keys(h).sort().map(day => ({ day, tokens: h[day].tokens, commits: h[day].commits, releases: h[day].releases }));

export function todayInput(h: History, today: string): DayInput {
  const r = h[today] ?? blank();
  return { day: today, tokens: r.tokens, commits: r.commits, releases: r.releases };
}

/** Keep only days from `keepFrom` on. */
export const pruneHistory = (h: History, keepFrom: string): History =>
  Object.fromEntries(Object.entries(h).filter(([d]) => d >= keepFrom));

export function nextFormProgress(s: PetState): { xp: number; need: number; pct: number } {
  const need = evolveCost(s.stage + 1, s.bestStage);
  return { xp: s.xp, need, pct: Math.min(100, Math.round((s.xp / need) * 100)) };
}

/** First local day git should be scanned from: covers every day not yet applied, and at least the last 2 days. */
export function gitSince(lastDay: string, today: string): string {
  const a = addDays(lastDay, 1), b = addDays(today, -2);
  return a < b ? a : b;
}

/** Every day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Call `read` until it reports nothing new (or maxRounds), so a backlog is fully processed. */
export async function drainUntilEmpty(read: () => Promise<number>, maxRounds = 50): Promise<number> {
  let total = 0;
  for (let i = 0; i < maxRounds; i++) {
    const n = await read();
    if (n === 0) break;
    total += n;
  }
  return total;
}

export function mergeActivity(parts: Activity[]): Activity {
  const out: Activity = {};
  for (const a of parts)
    for (const [day, v] of Object.entries(a)) {
      const o = (out[day] ??= { commits: 0, releases: 0 });
      o.commits += v.commits; o.releases += v.releases;
    }
  return out;
}
