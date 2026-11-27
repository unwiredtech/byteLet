import type { App } from './main.ts';
import { validatePack, resolveAnim } from '../core/pack.ts';
import type { PetPack, AnimName } from '../core/types.ts';
import { hungerLevel } from '../core/progress.ts';
import { nextFormProgress } from '../core/app.ts';
import { generateWithRetry, buildNewPetPrompt, validateNewPet } from '../core/generate.ts';
import { importSheet } from '../core/spritesheet.ts';
import { drawFrame, frameIndex } from '../core/render.ts';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const slug = (s: string) => (s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pet') + '-' + Math.random().toString(36).slice(2, 6);
const bar = (pct: number, cls = '') => `<div class="bar ${cls}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`;
const HUNGER_TEXT = { ok: 'Well fed', hungry: 'Hungry', sad: 'Sad and hungry', weak: 'Weak from hunger' } as const;

export class Panels {
  bubbleOpen = false;
  private previewStop: (() => void) | null = null;
  private toastTimer = 0;

  constructor(private app: App) {}

  // ---------- stats bubble ----------
  toggleBubble(force?: boolean) {
    this.bubbleOpen = force ?? !this.bubbleOpen;
    $('bubble').style.display = this.bubbleOpen ? 'block' : 'none';
    if (this.bubbleOpen) this.renderBubble();
  }

  renderBubble() {
    const a = this.app, v = a.view(), pack = a.pack;
    const stage = pack.stages[Math.min(v.stage, pack.stages.length - 1)];
    const p = nextFormProgress(v);
    const hunger = v.hibernating ? 'Hibernating 💤' : HUNGER_TEXT[hungerLevel(v.unfedDays)];
    $('bubble').innerHTML = `
      <h2>${esc(pack.name)}</h2>
      <div class="sub">${esc(stage.name)} · form ${v.stage + 1}${v.charged ? ' · ⚡ charged' : ''}</div>
      <div class="row"><label>XP</label>${bar(p.pct)}<span class="num">${p.xp}/${p.need}</span></div>
      <div class="row"><label>Reserve</label>${bar(v.reserve, 'reserve')}<span class="num">${v.reserve}</span></div>
      <div class="row"><label>Fat</label>${bar((v.fat / 30) * 100, 'fat')}<span class="num">${v.fat}d</span></div>
      <div class="row"><label>Streak</label><span>${v.streak} day${v.streak === 1 ? '' : 's'} 🔥</span></div>
      <div class="row"><label>Mood</label><span>${hunger}${a.pet.affection >= 70 ? ' · ♥' : ''}</span></div>`;
  }

  /** Keep the bubble above the pet; refresh it while open. */
  place(r: { x: number; y: number; w: number }) {
    if (!this.bubbleOpen) return;
    const b = $('bubble');
    const left = Math.max(8, Math.min(window.innerWidth - b.offsetWidth - 8, r.x + r.w / 2 - b.offsetWidth / 2));
    b.style.left = `${left}px`;
    b.style.top = `${Math.max(8, r.y - b.offsetHeight - 12)}px`;
    if (performance.now() % 1000 < 20) this.renderBubble();
  }

  toast(msg: string) {
    const t = $('toast');
    t.textContent = msg;
    t.style.display = 'block';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (t.style.display = 'none'), 8000);
  }

  // ---------- dialogs ----------
  private open(html: string) {
    this.close();
    this.toggleBubble(false);
    const p = $('panel');
    p.innerHTML = html;
    p.style.display = 'block';
    this.app.captureAll = true;
    this.app.reportRect();
    p.querySelector('[data-close]')?.addEventListener('click', () => this.close());
  }

  close() {
    this.previewStop?.();
    this.previewStop = null;
    $('panel').style.display = 'none';
    this.app.captureAll = false;
    this.app.reportRect();
  }

  openSwitch() {
    const a = this.app;
    const items = [...a.packs.entries()].map(([id, p]) =>
      `<button data-id="${esc(id)}">${id === a.saved.petId ? '▶ ' : ''}${esc(p.name)} <span class="hint">(${esc(p.type)})</span></button>`).join('');
    this.open(`<h2>Switch pet</h2><div class="list">${items}</div>
      <p class="hint">Pets you aren't using stay frozen. They don't get hungry or grow.</p>
      <div class="actions"><button data-close>Close</button></div>`);
    $('panel').querySelectorAll<HTMLButtonElement>('[data-id]').forEach(b =>
      b.addEventListener('click', () => { a.switchTo(b.dataset.id!); this.close(); }));
  }

  openNew() {
    this.open(`<h2>New pet</h2>
      <input type="text" id="desc" maxlength="200" placeholder="Describe it, or leave blank for a surprise" />
      <p class="hint">Claude draws it using your Claude Code login. This takes a minute or two, and these tokens don't count toward XP.</p>
      <div id="genOut"></div>
      <div class="actions"><button data-close>Cancel</button><button class="primary" id="go">Generate</button></div>`);
    const go = $('go') as HTMLButtonElement;
    go.addEventListener('click', () => void this.generate(go));
  }

  private async generate(go: HTMLButtonElement) {
    const out = $('genOut');
    go.disabled = true;
    out.innerHTML = `<p class="hint">Claude is drawing your pet…</p>`;
    const desc = ($('desc') as HTMLInputElement).value;
    const r = await generateWithRetry(p => this.app.be.runClaude(p), buildNewPetPrompt(desc), validateNewPet);
    if (!$('panel').contains(out)) return; // dialog was closed meanwhile
    go.disabled = false;
    if (!r.ok) {
      out.innerHTML = `<p class="err">${r.reason === 'claude-unavailable'
        ? "Couldn't run Claude Code. Is the `claude` command installed and signed in?"
        : 'Claude’s drawing came out invalid twice. Try again or change the description.'}</p>`;
      return;
    }
    const pack = r.value;
    go.textContent = 'Reroll';
    out.innerHTML = `<canvas class="preview" width="192" height="96"></canvas>
      <p class="hint" style="text-align:center">${esc(pack.name)} · ${esc(pack.type)} type</p>
      <div class="actions" style="justify-content:center"><button class="primary" id="keep">Keep it</button></div>`;
    this.animatePreview(out.querySelector('canvas')!, pack);
    $('keep').addEventListener('click', () => {
      void this.app.adoptPet(slug(pack.name), pack, JSON.stringify(pack));
      this.close();
    });
  }

  /** Shows the egg and the first form side by side, animating. */
  private animatePreview(c: HTMLCanvasElement, pack: PetPack) {
    this.previewStop?.();
    const ctx = c.getContext('2d')!;
    let alive = true;
    const tick = (t: number) => {
      if (!alive) return;
      ctx.clearRect(0, 0, c.width, c.height);
      pack.stages.slice(0, 2).forEach((s, i) => {
        const a = resolveAnim(s, i === 0 ? 'idle' : 'walk');
        drawFrame(ctx, a.frames[frameIndex(t, a.fps, a.frames.length)], pack.palette, i * 96, 0, 3);
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    this.previewStop = () => { alive = false; };
  }

  openImport() {
    this.open(`<h2>Import a pet</h2>
      <p class="hint">Pick a <b>pet.json</b> pack, or a <b>PNG sprite sheet</b> (one row per animation).</p>
      <input type="file" id="file" accept=".json,application/json,.png,image/png" />
      <div id="impOut"></div>
      <div class="actions"><button data-close>Cancel</button></div>`);
    ($('file') as HTMLInputElement).addEventListener('change', e => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void (f.name.toLowerCase().endsWith('.png') ? this.importPng(f) : this.importJson(f));
    });
  }

  private async importJson(f: File) {
    const out = $('impOut');
    if (f.size > 5_000_000) { out.innerHTML = `<p class="err">That file is too big for a pet pack (max 5 MB).</p>`; return; }
    let data: unknown;
    try { data = JSON.parse(await f.text()); } catch { out.innerHTML = `<p class="err">That file isn't valid JSON.</p>`; return; }
    const r = validatePack(data);
    if (!r.ok) { out.innerHTML = `<p class="err">This pack has problems:\n${esc(r.errors.slice(0, 8).join('\n'))}</p>`; return; }
    await this.app.adoptPet(slug(r.pack.name), r.pack, JSON.stringify(r.pack));
    this.close();
  }

  private async importPng(f: File) {
    const out = $('impOut');
    let img: ImageData;
    try {
      const bmp = await createImageBitmap(f);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const cx = c.getContext('2d')!;
      cx.drawImage(bmp, 0, 0);
      img = cx.getImageData(0, 0, bmp.width, bmp.height);
    } catch { out.innerHTML = `<p class="err">Couldn't read that image.</p>`; return; }
    out.innerHTML = `
      <div class="row"><label>Name</label><input type="text" id="pname" maxlength="40" value="${esc(f.name.replace(/\.png$/i, '').slice(0, 40))}" /></div>
      <div class="row"><label>Frame px</label><input type="number" id="fw" value="32" min="8" max="512" /></div>
      <div class="row"><label>Rows</label><input type="text" id="rows" value="idle:2:4, walk:2:6" /></div>
      <p class="hint">Rows top to bottom as <b>animation:frames:fps</b>. Animations: idle, walk, working, waiting, done, sleep, hungry. Image is ${img.width}×${img.height}. Later forms are drawn by Claude as it evolves.</p>
      <p class="err" id="impErr"></p>
      <div class="actions"><button class="primary" id="impGo">Import</button></div>`;
    $('impGo').addEventListener('click', () => {
      try {
        const fw = Number(($('fw') as HTMLInputElement).value);
        const rows = ($('rows') as HTMLInputElement).value.split(',').map(s => {
          const [anim, frames, fps] = s.trim().split(':');
          return { anim: anim as AnimName, frames: Number(frames), fps: Number(fps) };
        });
        const name = ($('pname') as HTMLInputElement).value.trim() || 'My pet';
        const { palette, stage } = importSheet(img, { frameW: fw, frameH: fw, rows }, name);
        const r = validatePack({ name, author: 'me', type: 'custom', stats: { hp: 10, atk: 5, def: 5, spd: 5 }, moves: [], palette, stages: [stage] });
        if (!r.ok) { $('impErr').textContent = r.errors.slice(0, 6).join('\n'); return; }
        void this.app.adoptPet(slug(name), r.pack, JSON.stringify(r.pack));
        this.close();
      } catch (e) {
        $('impErr').textContent = e instanceof Error && e.message === 'sheet too small'
          ? 'Those rows and frames are bigger than the image. Check the frame size and the frame counts.' : 'Import failed. Check the rows format.';
      }
    });
  }
}

