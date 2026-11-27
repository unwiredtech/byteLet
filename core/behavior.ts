import type { AnimName } from './types.ts';
import type { hungerLevel } from './progress.ts';

export type Live = 'idle' | 'working' | 'waiting' | 'done';
export type Walker = { x: number; dir: 1 | -1; anim: AnimName; animT: number; pauseLeft: number; dragging: boolean };

export const WALK_SPEED = 40;
export const HUNGRY_WALK_SPEED = 20;

/** Which animation the pet should be in right now (before walking is decided). */
export function pickAnim(live: Live, hunger: ReturnType<typeof hungerLevel>, charged: boolean, sleeping: boolean): AnimName {
  if (sleeping) return 'sleep';
  if (hunger === 'weak' || hunger === 'sad') return 'hungry';
  if (live !== 'idle') return live;
  if (charged) return 'charged';
  return 'idle';
}

/** Advance the pet's walk. Only an 'idle' base lets it wander; anything else holds it still. */
export function step(w: Walker, dtMs: number, screenW: number, petW: number, rand: () => number, base: AnimName, speed = WALK_SPEED): Walker {
  const next = (anim: AnimName, patch: Partial<Walker> = {}): Walker =>
    ({ ...w, ...patch, anim, animT: anim === w.anim ? w.animT + dtMs : 0 });

  if (w.dragging || base !== 'idle') return next(w.dragging && base === 'idle' ? 'idle' : base);
  if (w.pauseLeft > 0) return next('idle', { pauseLeft: Math.max(0, w.pauseLeft - dtMs) });

  const maxX = Math.max(0, screenW - petW);
  let x = w.x + w.dir * speed * dtMs / 1000, dir = w.dir, pauseLeft = 0;
  if (x >= maxX || x <= 0) {
    x = x >= maxX ? maxX : 0;
    dir = x === 0 ? 1 : -1;
    if (rand() < 0.3) pauseLeft = 2000 + rand() * 4000;
  }
  return next('walk', { x, dir, pauseLeft });
}
