import { ANIM_NAMES, FRAME_SIZE, MAX_COLORS, type Anim, type AnimName, type PetPack, type Stage } from './types.ts';

type Result = { ok: true; pack: PetPack } | { ok: false; errors: string[] };

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const HEX = /^#[0-9a-fA-F]{6}$/;
const TOP_KEYS = ['name', 'author', 'type', 'stats', 'moves', 'palette', 'stages'];
const STAT_KEYS = ['hp', 'atk', 'def', 'spd'];

function checkKeys(o: Record<string, unknown>, allowed: readonly string[], path: string, errors: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${path}${k}: unknown key`);
}

function checkText(v: unknown, path: string, max: number, errors: string[]) {
  if (typeof v !== 'string' || v.trim().length === 0 || v.length > max)
    errors.push(`${path}: must be text, 1–${max} chars`);
}

function checkAnim(a: unknown, path: string, colors: number, errors: string[]) {
  if (!isObj(a)) return void errors.push(`${path}: must be an object`);
  checkKeys(a, ['fps', 'frames'], `${path}.`, errors);
  if (typeof a.fps !== 'number' || !(a.fps > 0 && a.fps <= 30)) errors.push(`${path}.fps: must be 0 < fps ≤ 30`);
  if (!Array.isArray(a.frames) || a.frames.length < 1 || a.frames.length > 16)
    return void errors.push(`${path}.frames: needs 1–16 frames`);
  a.frames.forEach((f, i) => {
    const fp = `${path}.frames[${i}]`;
    if (!Array.isArray(f) || f.length !== FRAME_SIZE) return void errors.push(`${fp}: needs ${FRAME_SIZE} rows`);
    for (let r = 0; r < FRAME_SIZE; r++) {
      const row = f[r];
      if (!Array.isArray(row) || row.length !== FRAME_SIZE) return void errors.push(`${fp}[${r}]: needs ${FRAME_SIZE} cells`);
      for (const c of row)
        if (!Number.isInteger(c) || c < -1 || c >= colors)
          return void errors.push(`${fp}[${r}]: cells must be -1 or 0..${colors - 1}`);
    }
  });
}

export function validatePack(input: unknown): Result {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ['pack: must be a JSON object'] };
  checkKeys(input, TOP_KEYS, '', errors);
  checkText(input.name, 'name', 40, errors);
  checkText(input.author, 'author', 40, errors);
  checkText(input.type, 'type', 20, errors);

  if (!isObj(input.stats)) errors.push('stats: must be an object');
  else {
    checkKeys(input.stats, STAT_KEYS, 'stats.', errors);
    for (const k of STAT_KEYS) {
      const v = input.stats[k];
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 999) errors.push(`stats.${k}: integer 0–999`);
    }
  }
  if (!Array.isArray(input.moves) || input.moves.length > 8) errors.push('moves: up to 8 names');
  else input.moves.forEach((m, i) => checkText(m, `moves[${i}]`, 24, errors));

  let colors = 0;
  if (!Array.isArray(input.palette) || input.palette.length < 1 || input.palette.length > MAX_COLORS)
    errors.push(`palette: needs 1–${MAX_COLORS} colors`);
  else {
    colors = input.palette.length;
    input.palette.forEach((c, i) => { if (typeof c !== 'string' || !HEX.test(c)) errors.push(`palette[${i}]: must be #rrggbb`); });
  }

  if (!Array.isArray(input.stages) || input.stages.length < 1 || input.stages.length > 999)
    errors.push('stages: needs at least 1 stage');
  else input.stages.forEach((s, i) => {
    const sp = `stages[${i}]`;
    if (!isObj(s)) return void errors.push(`${sp}: must be an object`);
    checkKeys(s, ['name', 'animations'], `${sp}.`, errors);
    checkText(s.name, `${sp}.name`, 40, errors);
    if (!isObj(s.animations)) return void errors.push(`${sp}.animations: must be an object`);
    checkKeys(s.animations, ANIM_NAMES, `${sp}.animations.`, errors);
    if (!('idle' in s.animations)) errors.push(`${sp}.animations.idle: required`);
    for (const [name, a] of Object.entries(s.animations))
      if ((ANIM_NAMES as readonly string[]).includes(name)) checkAnim(a, `${sp}.animations.${name}`, colors, errors);
  });

  return errors.length ? { ok: false, errors } : { ok: true, pack: input as unknown as PetPack };
}

const FALLBACK: Record<AnimName, AnimName[]> = {
  idle: [], walk: ['idle'], working: ['walk', 'idle'], waiting: ['idle'], done: ['idle'],
  charged: ['done', 'idle'], evolve: ['done', 'idle'], hungry: ['idle'], sleep: ['idle'], hatch: ['idle'],
};

export function resolveAnim(stage: Stage, name: AnimName): Anim {
  for (const n of [name, ...FALLBACK[name]]) { const a = stage.animations[n]; if (a) return a; }
  return stage.animations.idle as Anim;
}
