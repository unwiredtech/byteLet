import { FRAME_SIZE, MAX_COLORS, type AnimName, type Frame, type Stage } from './types.ts';

export type RawImage = { width: number; height: number; data: Uint8ClampedArray };
export type SheetLayout = { frameW: number; frameH: number; rows: { anim: AnimName; frames: number; fps: number }[] };

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');

/** Convert a PNG sprite sheet (already decoded to RGBA) into one pet stage with ≤16 colors. */
export function importSheet(img: RawImage, layout: SheetLayout, stageName = 'Imported'): { palette: string[]; stage: Stage } {
  const { frameW, frameH, rows } = layout;
  if (rows.length * frameH > img.height || Math.max(...rows.map(r => r.frames)) * frameW > img.width)
    throw new Error('sheet too small');

  // Sample every frame to 32×32 (nearest neighbour), keeping raw RGB keys.
  const sampled: { anim: AnimName; fps: number; frames: (number | null)[][][] }[] = [];
  const counts = new Map<number, number>();
  rows.forEach((row, ri) => {
    const frames: (number | null)[][][] = [];
    for (let fi = 0; fi < row.frames; fi++) {
      const f: (number | null)[][] = [];
      for (let y = 0; y < FRAME_SIZE; y++) {
        const line: (number | null)[] = [];
        for (let x = 0; x < FRAME_SIZE; x++) {
          const sx = fi * frameW + Math.floor((x + 0.5) * frameW / FRAME_SIZE);
          const sy = ri * frameH + Math.floor((y + 0.5) * frameH / FRAME_SIZE);
          const i = (sy * img.width + sx) * 4;
          if (img.data[i + 3] < 128) { line.push(null); continue; }
          const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
          counts.set(key, (counts.get(key) ?? 0) + 1);
          line.push(key);
        }
        f.push(line);
      }
      frames.push(f);
    }
    sampled.push({ anim: row.anim, fps: row.fps, frames });
  });

  // Palette = most frequent colors; every other color maps to its nearest palette entry.
  const keys = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_COLORS).map(([k]) => k);
  const rgb = (k: number) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  const nearest = new Map<number, number>();
  const indexOf = (k: number) => {
    let n = nearest.get(k);
    if (n === undefined) {
      const [r, g, b] = rgb(k); let best = Infinity; n = 0;
      keys.forEach((pk, i) => { const [pr, pg, pb] = rgb(pk); const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2; if (d < best) { best = d; n = i; } });
      nearest.set(k, n);
    }
    return n;
  };

  const animations: Stage['animations'] = {};
  for (const s of sampled)
    animations[s.anim] = { fps: s.fps, frames: s.frames.map(f => f.map(line => line.map(k => (k === null ? -1 : indexOf(k)))) as Frame) };
  return { palette: keys.map(k => hex(...(rgb(k) as [number, number, number]))), stage: { name: stageName, animations } };
}
