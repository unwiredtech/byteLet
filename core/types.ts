/** One 32×32 frame: palette indices, −1 = transparent. */
export type Frame = number[][];
export type Anim = { fps: number; frames: Frame[] };

export const ANIM_NAMES = [
  'idle', 'walk', 'working', 'waiting', 'done', 'charged', 'evolve', 'hungry', 'sleep', 'hatch',
] as const;
export type AnimName = (typeof ANIM_NAMES)[number];

export type Stage = { name: string; animations: Partial<Record<AnimName, Anim>> };

export type PetPack = {
  name: string;
  author: string;
  type: string;
  stats: { hp: number; atk: number; def: number; spd: number };
  moves: string[];
  palette: string[];
  stages: Stage[];
};

export const FRAME_SIZE = 32;
export const MAX_COLORS = 16;
