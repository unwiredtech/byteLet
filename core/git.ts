import { localDay } from './usage.ts';

export type Activity = Record<string, { commits: number; releases: number }>;

export const gitLogArgs = (sinceIso: string, email: string): string[] =>
  ['log', '--all', '--no-merges', `--since=${sinceIso}`, `--author=${email}`, '--format=%H %cI'];

export const gitTagArgs = (): string[] =>
  ['for-each-ref', 'refs/tags', '--format=%(refname:short) %(creatordate:iso-strict) %(taggeremail)'];

function dayOf(iso: string | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : localDay(d, timeZone);
}

/**
 * Count the user's commits and releases per local day.
 * logOut / tagOut may be several repos' outputs concatenated.
 */
export function countActivity(logOut: string, tagOut: string, email: string, timeZone: string): Activity {
  const out: Activity = {};
  const bump = (day: string, k: 'commits' | 'releases') => { (out[day] ??= { commits: 0, releases: 0 })[k] += 1; };

  const seen = new Set<string>();
  for (const line of logOut.split('\n')) {
    const [hash, iso] = line.trim().split(' ');
    if (!hash || !/^[0-9a-f]{3,64}$/i.test(hash) || seen.has(hash)) continue;
    const day = dayOf(iso, timeZone);
    if (!day) continue;
    seen.add(hash); bump(day, 'commits');
  }

  const mine = `<${email.toLowerCase()}>`;
  for (const line of tagOut.split('\n')) {
    const [name, iso, tagger = ''] = line.trim().split(' ');
    if (!name) continue;
    const day = dayOf(iso, timeZone);
    if (!day) continue;
    if (tagger === '' || tagger.toLowerCase() === mine) bump(day, 'releases');
  }
  return out;
}
