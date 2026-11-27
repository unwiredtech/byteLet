import { validatePack } from './pack.ts';
import { ANIM_NAMES, type Frame, type PetPack, type Stage } from './types.ts';

// ---------- compact frame format used in prompts ----------
// Claude writes each frame as 32 strings of 32 chars: '.' = transparent, '0'-'f' = palette index.

export function decodeRows(rows: string[]): Frame {
  return rows.map(r => [...r].map(ch => (ch === '.' ? -1 : parseInt(ch, 16))).map(n => (Number.isNaN(n) ? 99 : n)));
}

const isRows = (f: unknown): f is string[] => Array.isArray(f) && f.every(r => typeof r === 'string');

function stageFromCompact(s: any): any {
  if (!s || typeof s !== 'object' || !s.animations || typeof s.animations !== 'object') return s;
  const animations: any = {};
  for (const [k, a] of Object.entries<any>(s.animations))
    animations[k] = a && Array.isArray(a.frames) ? { ...a, frames: a.frames.map((f: unknown) => (isRows(f) ? decodeRows(f) : f)) } : a;
  return { ...s, animations };
}

export function fromCompact(x: unknown): unknown {
  const p = x as any;
  if (!p || typeof p !== 'object' || !Array.isArray(p.stages)) return x;
  return { ...p, stages: p.stages.map(stageFromCompact) };
}

type V<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function validateNewPet(x: unknown): V<PetPack> {
  const r = validatePack(fromCompact(x));
  if (!r.ok) return r;
  if (r.pack.stages.length < 2) return { ok: false, errors: ['stages: need the egg and the first hatched form'] };
  return { ok: true, value: r.pack };
}

export const validateNextStage = (pack: PetPack) => (x: unknown): V<Stage> => {
  const stage = stageFromCompact(x);
  const r = validatePack({ ...pack, stages: [...pack.stages, stage] });
  return r.ok ? { ok: true, value: r.pack.stages.at(-1)! } : { ok: false, errors: r.errors };
};

// ---------- prompts ----------

const FORMAT = `Output JSON only, no commentary.
Pixel art rules:
- Each frame is exactly 32 strings, each exactly 32 characters.
- '.' is transparent; '0'-'f' is an index into the palette (max 16 colors, "#rrggbb").
- Keep the character centered, feet on the bottom rows, with a dark outline color.
- Allowed animation names: ${ANIM_NAMES.join(', ')}. "idle" is required in every stage; give "walk" too (2 frames).
- fps between 1 and 12; 2–4 frames per animation.
- Must be an original creature: no existing characters, mascots, logos or brands.`;

export function buildNewPetPrompt(description: string): string {
  const d = description.trim();
  const brief = d ? `The user describes it as: "${d.slice(0, 200)}".` : 'No description given: surprise the user with something charming and original.';
  return `Design a small desktop pet for a coding companion app. ${brief}
Return a JSON object:
{"name": str ≤40, "author": "Claude", "type": one-word element ≤20, "stats": {"hp","atk","def","spd": ints 1–20},
 "moves": [2–3 short move names], "palette": [...], "stages": [EGG, FIRST_FORM]}
Each stage: {"name": str, "animations": {"idle": {"fps": n, "frames": [FRAME, ...]}, "walk": {...}}}.
The first stage is the egg it hatches from (idle = a gentle wobble). The second is the newly hatched baby.
${FORMAT}`;
}

export function buildNextStagePrompt(pack: PetPack, habits: { commits: number; releases: number }): string {
  const cur = pack.stages.at(-1)!;
  const idle = cur.animations.idle!.frames[0];
  const rows = idle.map(r => r.map(c => (c < 0 ? '.' : c.toString(16))).join(''));
  const lean = habits.releases * 10 > habits.commits ? 'flashier: brighter details, sparkles, a bold silhouette'
    : habits.commits > 0 ? 'sturdier: thicker body, armor-like details, a confident stance' : 'a natural next step';
  return `"${pack.name}" (${pack.type} type) is evolving from its current form "${cur.name}" (stage ${pack.stages.length}).
Design its NEXT form: clearly the same creature, a bit bigger and more developed. This user's habits suggest it should look ${lean}.
Use ONLY this palette (indexes 0-${(pack.palette.length - 1).toString(16)}): ${JSON.stringify(pack.palette)}
Current idle frame:
${rows.join('\n')}
Return one JSON object: {"name": new form name ≤40, "animations": {"idle": {...}, "walk": {...}, "done": {...}}}.
${FORMAT}`;
}

// ---------- running Claude ----------

/** First balanced {...} object in the text, parsed; null if none parses. */
export function extractJson(output: string): unknown | null {
  for (let start = output.indexOf('{'); start >= 0; start = output.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < output.length; i++) {
      const ch = output[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        try { return JSON.parse(output.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  return null;
}

export async function generateWithRetry<T>(
  run: (prompt: string) => Promise<string>, prompt: string, validate: (x: unknown) => V<T>,
): Promise<{ ok: true; value: T } | { ok: false; reason: 'claude-unavailable' | 'invalid-output' }> {
  let p = prompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    let out: string;
    try { out = await run(p); } catch { return { ok: false, reason: 'claude-unavailable' }; }
    const json = extractJson(out);
    const r = json === null ? { ok: false as const, errors: ['response contained no valid JSON object'] } : validate(json);
    if (r.ok) return { ok: true, value: r.value };
    p = `${prompt}\n\nYour previous answer was rejected. Fix these problems:\n- ${r.errors.slice(0, 15).join('\n- ')}`;
  }
  return { ok: false, reason: 'invalid-output' };
}

// ---------- offline fallback ----------

function hueShift(hex: string, deg: number): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d < 0.08) return hex; // greys, black, white: keep outlines and highlights
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + deg + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r1, g1, b1].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}

/** Level-up without Claude: same frames, hue-shifted palette for this stage. */
export function fallbackStage(prev: Stage, palette: string[], level: number): { stage: Stage; palette: string[] } {
  return {
    stage: { name: `${prev.name.replace(/ Lv\d+$/, '')} Lv${level}`, animations: prev.animations },
    palette: palette.map(c => hueShift(c, (level * 37) % 360)),
  };
}
