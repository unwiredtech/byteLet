// Everything the UI needs from the outside world. In Tauri it calls the Rust commands;
// in a plain browser (npm run dev) it uses a mock so the pet can be previewed.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type SessionRecord = { state?: string; updated?: number; cwd?: string };

export interface Backend {
  paths(): Promise<{ data: string; gen: string }>;
  readNewTranscriptText(): Promise<[string, number, string][]>;
  ackOffsets(acks: [string, number][]): Promise<void>;
  readSessions(): Promise<SessionRecord[]>;
  /** Per repo: (log output, tag output, that repo's user.email). '{email}' in logArgs is replaced per repo. */
  gitActivity(repos: string[], logArgs: string[], tagArgs: string[]): Promise<[string, string, string][]>;
  startupInfo(): Promise<{ windowed: boolean; hookError: string | null }>;
  runClaude(prompt: string): Promise<string>;
  loadState(): Promise<string | null>;
  saveState(json: string): Promise<void>;
  listPets(): Promise<[string, string][]>;
  savePet(id: string, json: string): Promise<void>;
  setPetRect(x: number, y: number, w: number, h: number): Promise<void>;
  on(event: 'tray' | 'notice', cb: (payload: any) => void): void;
}

const tauri: Backend = {
  paths: () => invoke('paths'),
  readNewTranscriptText: () => invoke('read_new_transcript_text'),
  ackOffsets: acks => invoke('ack_offsets', { acks }),
  readSessions: () => invoke('read_sessions'),
  startupInfo: () => invoke('startup_info'),
  gitActivity: (repos, logArgs, tagArgs) => invoke('git_activity', { repos, logArgs, tagArgs }),
  runClaude: prompt => invoke('run_claude', { prompt }),
  loadState: () => invoke('load_state'),
  saveState: json => invoke('save_state', { json }),
  listPets: () => invoke('list_pets'),
  savePet: (id, json) => invoke('save_pet', { id, json }),
  setPetRect: (x, y, w, h) => invoke('set_pet_rect', { x, y, w, h }),
  on: (event, cb) => { void listen(event, e => cb(e.payload)); },
};

export async function getBackend(): Promise<Backend> {
  if ('__TAURI_INTERNALS__' in window) return tauri;
  return (await import('./mock.ts')).mock;
}
