import { getBackend, type Backend } from './backend.ts';
import { validatePack, resolveAnim } from '../core/pack.ts';
import type { PetPack, AnimName } from '../core/types.ts';
import { parseTranscriptChunk, localDay } from '../core/usage.ts';
import { gitLogArgs, gitTagArgs, countActivity } from '../core/git.ts';

/** Replaced by the Rust side with each repo's own `git config user.email`. */
const EMAIL = '{email}';
import {
  newPet, catchUp, preview, hungerLevel, petPet, startHibernation, stopHibernation, addDays,
  type PetState, type DayEvent,
} from '../core/progress.ts';
import { step, pickAnim, HUNGRY_WALK_SPEED, WALK_SPEED, type Walker } from '../core/behavior.ts';
import { drawFrame, drawHearts, frameIndex } from '../core/render.ts';
import { generateWithRetry, buildNextStagePrompt, validateNextStage, fallbackStage } from '../core/generate.ts';
import {
  liveFromSessions, recordUsage, recordActivity, dayInputs, pruneHistory, todayInput, gitSince, daysBetween,
  drainUntilEmpty, mergeActivity,
  type History,
} from '../core/app.ts';
import { Panels } from './panels.ts';

export type Saved = {
  version: 1;
  petId: string;
  pets: Record<string, PetState>;
  history: History;
  /** Per pet, per stage: palette used for an offline (non-Claude) level-up. */
  overrides: Record<string, Record<number, string[]>>;
  /** Per pet: offline stages to redraw with Claude when it's available again. */
  pending: Record<string, number[]>;
};

const SCALE = 3, PET = 32 * SCALE, GROUND = 6;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const todayStr = () => localDay(new Date(), tz);

export class App {
  saved!: Saved;
  packs = new Map<string, PetPack>();
  live: 'idle' | 'working' | 'waiting' | 'done' = 'idle';
  walker: Walker = { x: 40, dir: 1, anim: 'idle', animT: 0, pauseLeft: 0, dragging: false };
  shownStage = 0;
  evolveUntil = 0;
  hatchUntil = 0;
  genDir = '';
  generating = false;
  wantStage = 0;
  polling = false;
  panels: Panels;
  canvas = document.getElementById('stage') as HTMLCanvasElement;
  ctx = this.canvas.getContext('2d')!;
  captureAll = false;

  constructor(public be: Backend) { this.panels = new Panels(this); }

  // ---------- state ----------
  get pet(): PetState { return this.saved.pets[this.saved.petId]; }
  set pet(s: PetState) { this.saved.pets[this.saved.petId] = s; }
  get pack(): PetPack { return this.packs.get(this.saved.petId)!; }
  view(): PetState { return preview(this.pet, todayInput(this.saved.history, todayStr())); }
  save() { void this.be.saveState(JSON.stringify(this.saved)); }

  async loadPacks() {
    this.packs.clear();
    for (const [id, text] of await this.be.listPets()) {
      try { const r = validatePack(JSON.parse(text)); if (r.ok) this.packs.set(id, r.pack); } catch { /* skip broken pack */ }
    }
  }

  async start() {
    this.genDir = (await this.be.paths()).gen;
    await this.loadPacks();
    let saved: Saved | null = null;
    try { saved = JSON.parse((await this.be.loadState()) ?? 'null'); } catch { saved = null; }
    this.saved = saved?.version === 1 ? saved : { version: 1, petId: 'bytelet', pets: {}, history: {}, overrides: {}, pending: {} };
    if (!this.packs.has(this.saved.petId)) this.saved.petId = [...this.packs.keys()][0];
    this.saved.pets[this.saved.petId] ??= newPet(todayStr());

    this.be.on('tray', id => this.onTray(String(id)));
    this.be.on('notice', msg => this.panels.toast(String(msg)));
    const info = await this.be.startupInfo();
    document.body.classList.toggle('windowed', info.windowed);
    if (info.hookError) this.panels.toast(`Couldn't connect to Claude Code: ${info.hookError}`);

    await this.drainTranscripts();
    await this.pollGit();
    await this.rollDays(true);
    this.shownStage = this.view().stage;
    void this.retryPending();

    this.setupPointer();
    setInterval(() => void this.pollSessions(), 1000);
    setInterval(() => void this.pollTranscripts().then(() => this.checkLiveEvolution()), 60_000);
    setInterval(() => void this.pollGit(), 60 * 60_000);
    setInterval(() => void this.rollDays(), 60_000);
    this.loop(performance.now());
  }

  // ---------- data ----------
  async pollSessions() {
    this.live = liveFromSessions(await this.be.readSessions(), Date.now() / 1000);
  }

  /** Read everything new, however many polls a backlog takes. */
  drainTranscripts() { return drainUntilEmpty(() => this.pollTranscripts()); }

  /** Returns how many transcript chunks were read. */
  async pollTranscripts(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    try { return await this.readTranscriptsOnce(); } finally { this.polling = false; }
  }

  private async readTranscriptsOnce(): Promise<number> {
    const chunks = await this.be.readNewTranscriptText();
    const acks: [string, number][] = [];
    for (const [path, start, text] of chunks) {
      const r = parseTranscriptChunk(text, { timeZone: tz, excludeCwd: this.genDir });
      this.saved.history = recordUsage(this.saved.history, r);
      acks.push([path, start + r.consumed]);
    }
    this.save();
    if (acks.length) await this.be.ackOffsets(acks);
    return chunks.length;
  }

  async pollGit() {
    const today = todayStr();
    const from = gitSince(this.pet.lastDay, today);
    const days = daysBetween(from, today);
    const repos = [...new Set(days.flatMap(d => this.saved.history[d]?.cwds ?? []))];
    if (!repos.length) return;
    const outs = await this.be.gitActivity(repos, gitLogArgs(`${from} 00:00`, EMAIL), gitTagArgs());
    const activity = mergeActivity(outs.map(([log, tags, email]) => countActivity(log, tags, email, tz)));
    this.saved.history = recordActivity(this.saved.history, activity, days);
    this.save();
    this.checkLiveEvolution();
  }

  /** Apply every finished day since the pet was last updated. */
  async rollDays(fresh = false) {
    const today = todayStr();
    if (addDays(this.pet.lastDay, 1) >= today) return;
    // Close the day on complete data: the last minutes of usage and commits before midnight.
    if (!fresh) { await this.drainTranscripts(); await this.pollGit(); }
    const { state, events } = catchUp(this.pet, dayInputs(this.saved.history), today);
    this.pet = state;
    this.saved.history = pruneHistory(this.saved.history, addDays(today, -3));
    this.save();
    await this.handleEvents(events);
  }

  async handleEvents(events: DayEvent[]) {
    const name = this.pack.name;
    for (const e of events) {
      if (e.kind === 'evolved') await this.ensureStage(e.toStage);
      if (e.kind === 'reverted') { this.panels.toast(`${name} went too long without food and turned back into an egg. Feed it to grow again. Forms it already reached come back twice as fast.`); this.hatchUntil = 0; }
      if (e.kind === 'weakWarning') this.panels.toast(`${name} is weak from hunger. A week more without coding and it turns back into an egg.`);
      if (e.kind === 'charged') this.panels.toast(`${name} is fully charged! Its next evolution gets a 25% XP bonus.`);
      if (e.kind === 'wokeUp') this.panels.toast(`${name} woke up from hibernation.`);
    }
    this.shownStage = this.view().stage;
  }

  /** Today's live progress can evolve the pet before the day is over. */
  checkLiveEvolution() {
    const v = this.view();
    if (v.stage > this.shownStage) {
      this.shownStage = v.stage;
      this.evolveUntil = performance.now() + 2500;
      void this.ensureStage(v.stage);
    }
  }

  // ---------- evolution art ----------
  async ensureStage(n: number) {
    this.wantStage = Math.max(this.wantStage, n);
    if (this.generating) return; // picked up when the current generation finishes
    n = this.wantStage;
    this.generating = true;
    try {
      const id = this.saved.petId;
      while (this.packs.get(id)!.stages.length <= n) {
        const pack = this.packs.get(id)!;
        const habits = this.recentHabits();
        const r = await generateWithRetry(p => this.be.runClaude(p), buildNextStagePrompt(pack, habits), validateNextStage(pack));
        const level = pack.stages.length;
        if (r.ok) {
          pack.stages.push(r.value);
        } else {
          const fb = fallbackStage(pack.stages.at(-1)!, this.paletteFor(id, level - 1), level);
          pack.stages.push(fb.stage);
          (this.saved.overrides[id] ??= {})[level] = fb.palette;
          (this.saved.pending[id] ??= []).push(level);
          this.panels.toast(r.reason === 'claude-unavailable'
            ? `${pack.name} leveled up! Claude wasn't available to draw its new form, so it got a new color. It'll get proper art next time Claude is around.`
            : `${pack.name} leveled up with a new color. Claude's drawing didn't come out right, so it'll try again later.`);
        }
        await this.be.savePet(id, JSON.stringify(pack));
        this.save();
      }
    } finally {
      this.generating = false;
      if (this.packs.get(this.saved.petId)!.stages.length <= this.wantStage) void this.ensureStage(this.wantStage);
    }
  }

  /** Redraw the newest offline stage with Claude once it's reachable. */
  async retryPending() {
    const id = this.saved.petId, pend = this.saved.pending[id] ?? [];
    const pack = this.packs.get(id)!;
    const last = pack.stages.length - 1;
    if (!pend.includes(last) || this.generating) return;
    this.generating = true;
    try {
      const base = { ...pack, stages: pack.stages.slice(0, last) };
      const r = await generateWithRetry(p => this.be.runClaude(p), buildNextStagePrompt(base, this.recentHabits()), validateNextStage(base));
      if (!r.ok) return;
      pack.stages[last] = r.value;
      delete this.saved.overrides[id]?.[last];
      this.saved.pending[id] = pend.filter(n => n !== last);
      await this.be.savePet(id, JSON.stringify(pack));
      this.save();
    } finally {
      this.generating = false;
      if (this.packs.get(this.saved.petId)!.stages.length <= this.wantStage) void this.ensureStage(this.wantStage);
    }
  }

  recentHabits() {
    const days = Object.values(this.saved.history);
    return { commits: days.reduce((a, d) => a + d.commits, 0), releases: days.reduce((a, d) => a + d.releases, 0) };
  }

  paletteFor(id: string, stage: number): string[] {
    return this.saved.overrides[id]?.[stage] ?? this.packs.get(id)!.palette;
  }

  // ---------- actions ----------
  async onTray(id: string) {
    if (id === 'stats') this.panels.toggleBubble(true);
    if (id === 'switch') this.panels.openSwitch();
    if (id === 'new') this.panels.openNew();
    if (id === 'import') this.panels.openImport();
    if (id === 'refresh') { await this.drainTranscripts(); await this.pollGit(); await this.rollDays(); this.checkLiveEvolution(); }
    if (id === 'hibernate') {
      if (this.pet.hibernating) { this.pet = stopHibernation(this.pet); this.panels.toast(`${this.pack.name} is awake.`); }
      else if (this.pet.fat <= 0) this.panels.toast(`${this.pack.name} has no fat stored yet. Code a few days (and ship releases) to bulk up before hibernating.`);
      else { this.pet = startHibernation(this.pet, todayStr()); this.panels.toast(`${this.pack.name} is hibernating. ${this.pet.fat} days of fat stored. It goes to sleep tonight. Coding after that wakes it up.`); }
      this.save();
    }
  }

  async adoptPet(id: string, pack: PetPack, json: string) {
    await this.be.savePet(id, json);
    this.packs.set(id, pack);
    this.switchTo(id);
    this.hatchUntil = performance.now() + 2500;
  }

  switchTo(id: string) {
    this.saved.petId = id;
    this.wantStage = 0;
    const today = todayStr();
    // Pets don't age while they aren't out: resume from yesterday.
    this.pet = this.saved.pets[id] ? { ...this.saved.pets[id], lastDay: addDays(today, -1) } : newPet(today);
    this.shownStage = this.view().stage;
    this.save();
  }

  // ---------- drawing ----------
  petRect() {
    const H = this.canvas.clientHeight;
    return { x: this.walker.x, y: H - PET - GROUND, w: PET, h: PET };
  }

  reportRect() {
    const r = this.captureAll ? { x: 0, y: 0, w: this.canvas.clientWidth, h: this.canvas.clientHeight } : this.petRect();
    void this.be.setPetRect(r.x, r.y - 30, r.w, r.h + 30);
  }

  loop = (t: number, last = t) => {
    const dt = Math.max(0, Math.min(100, t - last));
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    if (c.width !== c.clientWidth * dpr) { c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr; }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.clientWidth, c.clientHeight);

    const v = this.view();
    const hunger = hungerLevel(v.unfedDays);
    let base: AnimName = pickAnim(this.live, hunger, v.charged, v.hibernating);
    if (t < this.hatchUntil) base = 'hatch';
    else if (t < this.evolveUntil) base = 'evolve';
    const prevX = this.walker.x;
    this.walker = step(this.walker, dt, c.clientWidth, PET, Math.random, base, hunger === 'hungry' ? HUNGRY_WALK_SPEED : WALK_SPEED);

    const stageIdx = Math.min(v.stage, this.pack.stages.length - 1);
    const stage = this.pack.stages[stageIdx];
    const anim = resolveAnim(stage, this.walker.anim);
    const frame = anim.frames[frameIndex(this.walker.animT, anim.fps, anim.frames.length)];
    const r = this.petRect();
    const flip = this.walker.dir < 0 && this.walker.anim === 'walk';
    ctx.save();
    if (flip) { ctx.translate(r.x * 2 + PET, 0); ctx.scale(-1, 1); }
    drawFrame(ctx, frame, this.paletteFor(this.saved.petId, stageIdx), r.x, r.y, SCALE, v.fat / 30);
    ctx.restore();
    if (v.charged) this.drawSparks(r.x, r.y, t);
    if (v.hibernating) this.drawZzz(r.x, r.y, t);
    drawHearts(ctx, r.x, r.y, SCALE, this.pet.affection, t);

    if (this.walker.x !== prevX || this.captureAll) this.reportRect();
    this.panels.place(r);
    requestAnimationFrame(nt => this.loop(nt, t));
  };

  drawSparks(x: number, y: number, t: number) {
    this.ctx.fillStyle = '#fbbf24';
    for (let i = 0; i < 6; i++) {
      const a = t / 600 + (i * Math.PI) / 3;
      this.ctx.fillRect(Math.round(x + PET / 2 + Math.cos(a) * 56), Math.round(y + PET / 2 + Math.sin(a) * 40), 4, 4);
    }
  }

  drawZzz(x: number, y: number, t: number) {
    this.ctx.fillStyle = '#7dd3fc';
    this.ctx.font = 'bold 14px ui-monospace, monospace';
    const k = (t / 900) % 3;
    this.ctx.fillText('z', x + PET - 10 + k * 6, y + 10 - k * 10);
  }

  // ---------- mouse ----------
  setupPointer() {
    let down: { x: number; y: number; px: number } | null = null;
    this.canvas.addEventListener('pointerdown', e => {
      const r = this.petRect();
      if (e.clientX < r.x || e.clientX > r.x + r.w || e.clientY < r.y || e.clientY > r.y + r.h) { this.panels.toggleBubble(false); return; }
      down = { x: e.clientX, y: e.clientY, px: this.walker.x };
      this.walker = { ...this.walker, dragging: true };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', e => {
      if (!down) return;
      const x = Math.max(0, Math.min(this.canvas.clientWidth - PET, down.px + e.clientX - down.x));
      this.walker = { ...this.walker, x };
    });
    this.canvas.addEventListener('pointerup', e => {
      if (!down) return;
      const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y);
      down = null;
      this.walker = { ...this.walker, dragging: false };
      this.reportRect();
      if (moved < 4) { this.pet = petPet(this.pet); this.save(); this.panels.toggleBubble(); }
    });
  }
}

void getBackend().then(be => new App(be).start());
