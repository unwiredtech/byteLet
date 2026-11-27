// Browser-only stand-in for the Rust side, for previewing the pet with `npm run dev`.
import bytelet from '../pets/bytelet/pet.json';
import type { Backend, SessionRecord } from './backend.ts';

const now = () => Math.floor(Date.now() / 1000);
const listeners: Record<string, ((p: any) => void)[]> = {};
const store = new Map<string, string>();
let fed = false;
const cycle: string[] = ['idle', 'working', 'working', 'done', 'idle'];

export const mock: Backend = {
  paths: async () => ({ data: '/mock/.codepet', gen: '/mock/.codepet/gen' }),
  readNewTranscriptText: async () => {
    if (fed) return [];
    fed = true;
    const line = JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), cwd: '/mock/project', message: { id: 'm1', usage: { input_tokens: 480000, output_tokens: 40000 } } });
    return [['/mock/t.jsonl', 0, line + '\n']];
  },
  ackOffsets: async () => {},
  readSessions: async (): Promise<SessionRecord[]> => [{ state: cycle[Math.floor(Date.now() / 6000) % cycle.length], updated: now() }],
  startupInfo: async () => ({ windowed: true, hookError: null }),
  gitActivity: async () => [],
  runClaude: async () => { throw new Error('no claude in the browser preview'); },
  loadState: async () => store.get('state') ?? null,
  saveState: async json => { store.set('state', json); },
  listPets: async () => [['bytelet', JSON.stringify(bytelet)]],
  savePet: async () => {},
  setPetRect: async () => {},
  on: (event, cb) => { (listeners[event] ??= []).push(cb); },
};

// Let the preview page poke tray actions: window.codepetTray('stats')
(window as any).codepetTray = (id: string) => listeners.tray?.forEach(cb => cb(id));
