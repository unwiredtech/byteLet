import { FRAME_SIZE, type Frame } from './types.ts';

/** The little bit of CanvasRenderingContext2D we use, so drawing is testable without a browser. */
export type Ctx = { fillStyle: string | CanvasGradient | CanvasPattern | unknown; fillRect(x: number, y: number, w: number, h: number): void };

/**
 * Draw one 32×32 frame at (x, y). chub (0–1, from fat/30) widens the sprite up to 15%
 * around its horizontal center so a well-fed pet looks rounder.
 */
export function drawFrame(ctx: Ctx, frame: Frame, palette: string[], x: number, y: number, scale = 3, chub = 0): void {
  const k = 1 + 0.15 * Math.max(0, Math.min(1, chub));
  const half = (FRAME_SIZE * scale) / 2;
  for (let r = 0; r < frame.length; r++) {
    for (let c = 0; c < frame[r].length; c++) {
      const idx = frame[r][c];
      if (idx < 0) continue;
      ctx.fillStyle = palette[idx];
      if (k === 1) ctx.fillRect(x + c * scale, y + r * scale, scale, scale);
      else ctx.fillRect(Math.round(x + half + (c * scale - half) * k), y + r * scale, Math.ceil(scale * k), scale);
    }
  }
}

const HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'];

/** Floating hearts above the pet when affection is high; t (ms) makes them bob. */
export function drawHearts(ctx: Ctx, x: number, y: number, scale: number, affection: number, t: number): void {
  if (affection < 70) return;
  const px = Math.max(1, Math.floor(scale / 2));
  const bob = Math.round(Math.sin(t / 400) * 2) * px;
  ctx.fillStyle = '#fb7185';
  for (const [ox, oy] of [[FRAME_SIZE * scale * 0.25, 0], [FRAME_SIZE * scale * 0.6, -4 * px]] as const)
    HEART.forEach((row, ry) => [...row].forEach((ch, rx) => {
      if (ch === '#') ctx.fillRect(x + ox + rx * px, y + oy + bob + ry * px - 8 * px, px, px);
    }));
}

/** Which frame of an animation to show after animT ms. Negative or NaN time shows frame 0. */
export function frameIndex(animT: number, fps: number, count: number): number {
  if (!(animT > 0) || count <= 0) return 0;
  return Math.floor((animT / 1000) * fps) % count;
}
