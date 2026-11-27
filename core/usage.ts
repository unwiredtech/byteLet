export type ChunkResult = { byDay: Record<string, number>; consumed: number; cwds: Record<string, string[]> };

const enc = new TextEncoder();
const dayFmt = new Map<string, Intl.DateTimeFormat>();

/** Local calendar day (YYYY-MM-DD) of an instant in the given IANA time zone. */
export function localDay(date: Date, timeZone: string): string {
  let f = dayFmt.get(timeZone);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); dayFmt.set(timeZone, f); }
  return f.format(date);
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Parse newly appended JSONL text from a Claude Code transcript.
 * Only complete lines are consumed; a trailing partial line is left for the next read.
 */
export function parseTranscriptChunk(text: string, opts: { timeZone: string; excludeCwd: string }): ChunkResult {
  const byDay: Record<string, number> = {};
  const cwdSets: Record<string, Set<string>> = {};
  const lastNl = text.lastIndexOf('\n');
  const complete = lastNl < 0 ? '' : text.slice(0, lastNl + 1);
  const seen = new Set<string>();

  for (const line of complete.split('\n')) {
    if (!line.trim()) continue;
    let e: any;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || e.type !== 'assistant' || !e.message?.usage || typeof e.timestamp !== 'string') continue;
    if (e.cwd === opts.excludeCwd) continue;
    const id = e.message.id;
    if (typeof id === 'string') { if (seen.has(id)) continue; seen.add(id); }
    const when = new Date(e.timestamp);
    if (Number.isNaN(when.getTime())) continue;
    const us = e.message.usage;
    const tokens = num(us.input_tokens) + num(us.output_tokens) + num(us.cache_creation_input_tokens);
    const day = localDay(when, opts.timeZone);
    byDay[day] = (byDay[day] ?? 0) + tokens;
    if (typeof e.cwd === 'string' && e.cwd) (cwdSets[day] ??= new Set()).add(e.cwd);
  }

  const cwds: Record<string, string[]> = {};
  for (const [d, s] of Object.entries(cwdSets)) cwds[d] = [...s].sort();
  return { byDay, consumed: enc.encode(complete).length, cwds };
}

export const TOKENS_PER_XP = 10_000;
export const DAILY_XP_CAP = 100;

export function xpFromTokens(tokens: number): number {
  return Math.min(DAILY_XP_CAP, Math.floor(tokens / TOKENS_PER_XP));
}
