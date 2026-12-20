import { kabsch } from '../geom/register';
import { applyMat4, mat4, type Arch, type Frame, type IndexedMesh, type Vec3 } from '../geom/mesh';
import type { Role } from '../geom/roles';
import type { Backend } from './backend';
import { el } from './app';
import { biteMesh, bothArches, byRole as byRoleRaw, lowerMesh, presentArches, upperMesh, type AppState, type LoadedFile } from './state';
import { S } from './strings.ko';
import { textPolygons } from './text';
import { SATURN3_ULTRA } from '../geom/layout';
import type { BuildResult } from '../geom/pipeline';
import type { ViewportLike } from './viewport-types';

export interface Ctx {
  state: AppState;
  backend: Backend;
  viewport: ViewportLike;
  refresh(): void;
  run(task: () => Promise<unknown>): Promise<unknown>;
  setStatus(s: string): void;
  /** the patient case being worked on (file names start with it) */
  caseName?: string;
  /** load files, sorted into patient cases (set by the app) */
  loadFiles?(files: { name: string; buffer: ArrayBuffer }[]): Promise<void>;
  /** every case, for putting all of them on one plate */
  cases?(): { name: string; state: AppState }[];
}

export interface Step {
  render(c: Ctx): HTMLElement;
  canNext(c: Ctx): boolean;
  /** true = this step does not apply now and is passed over */
  skip?(c: Ctx): boolean;
  enter?(c: Ctx): Promise<void>;
  leave?(c: Ctx): void;
  addFiles?(c: Ctx, files: { name: string; buffer: ArrayBuffer }[]): Promise<void>;
}

/** Anything that changes the geometry input drops the built models. */
function invalidate(c: Ctx) { c.state.result = null; }

/** New files or roles: everything derived from the scans starts over. */
function resetDerived(c: Ctx) {
  const s = c.state;
  invalidate(c);
  s.aligned = { lower: null, bite: null };
  s.occlusion = null;
  s.alignMsg = '';
  s.picks = [];
  s.frameBase = null;
  for (const a of ['upper', 'lower'] as const) { s.trim[a].line = null; s.trim[a].points = []; s.height[a].auto = true; }
  s.margins = []; s.marginEdit = null;
}

const COLOR = { die: { upper: 0xcdb79a, lower: 0x9fb3d1 }, margin: 0xd61f69, loose: 0xbdbdbd, upper: 0xeadbc8, lower: 0xc8d6ea, bite: 0x9fcf9f, line: 0xff7a00, pick: 0x0077ff, bad: 0xff0000 };

const shownLoose = new Set<string>();

/** Ids shown in the view and the arch group each belongs to (a die goes with its arch). */
function viewGroups(s: AppState): Map<string, IndexedMesh[]> {
  const g = new Map<string, IndexedMesh[]>();
  const add = (k: string, m: IndexedMesh | null) => { if (m) g.set(k, [...(g.get(k) ?? []), m]); };
  add('upper', upperMesh(s)); add('lower', lowerMesh(s)); add('bite', biteMesh(s));
  s.files.forEach((f, i) => {
    if (!f.role) add(`file-${i}`, f.mesh);
    else if (f.role === 'die') { const a = dieArch(f); add(a && g.has(a) ? a : `die-${i}`, a ? dieNow(s, f, a) : f.mesh); }
  });
  return g;
}

/** Load step: lay the scans side by side along x (10mm apart) so files that share one coordinate system don't sit on top of each other. */
function sideBySide(s: AppState): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  let cursor: number | null = null;
  for (const [k, ms] of viewGroups(s)) {
    let lo = Infinity, hi = -Infinity;
    for (const m of ms) for (let i = 0; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]); hi = Math.max(hi, m.positions[i]); }
    if (cursor === null) cursor = lo;
    out[k] = [cursor - lo, 0, 0];
    cursor += hi - lo + 10;
  }
  return out;
}

function showScans(c: Ctx, opts: { bite?: boolean; spread?: boolean } = {}) {
  const s = c.state;
  if (opts.spread) s.layout ??= sideBySide(s);
  const shift = (key: string, m: IndexedMesh | null) => {
    const d = opts.spread ? s.layout?.[key] : undefined;
    return m && d && d[0] ? translate(m, d) : m;
  };
  // files without a role yet are still shown (grey) so nothing loaded is ever invisible
  for (const id of shownLoose) c.viewport.setMesh(id, null);
  shownLoose.clear();
  s.files.forEach((f, i) => {
    if (f.role) return;
    const id = `file-${i}`;
    c.viewport.setMesh(id, shift(id, f.mesh), COLOR.loose);
    shownLoose.add(id);
  });
  c.viewport.setMesh('upper', shift('upper', upperMesh(s)), COLOR.upper);
  c.viewport.setMesh('lower', shift('lower', lowerMesh(s)), COLOR.lower);
  c.viewport.setMesh('bite', opts.bite ? shift('bite', biteMesh(s)) : null, COLOR.bite, 0.6);
  s.files.forEach((f, i) => {
    if (f.role !== 'die') return;
    const a = dieArch(f);
    const id = `die-${i}`;
    c.viewport.setMesh(id, shift(a && s.layout?.[a] ? a : id, a ? dieNow(s, f, a) : f.mesh), a ? COLOR.die[a] : COLOR.loose);
    shownLoose.add(id);
  });
}

/** The arch a die belongs to: its file's arch if it came inside a scan file, else where it was found to sit. */
function dieArch(f: LoadedFile): Arch | null {
  if (f.parent) return f.parent.role === 'upper' || f.parent.role === 'lower' ? f.parent.role : null;
  return f.attach ?? null;
}

/** The die where its arch is now (after the arch was registered/moved in the occlusion step). */
const diePose = new WeakMap<LoadedFile, { cur: IndexedMesh; mesh: IndexedMesh }>();
function dieNow(s: AppState, f: LoadedFile, a: Arch): IndexedMesh {
  const raw = byRoleRaw(s, a), cur = a === 'upper' ? upperMesh(s) : lowerMesh(s);
  if (!raw || !cur || raw === cur) return f.mesh;
  const hit = diePose.get(f);
  if (hit && hit.cur === cur) return hit.mesh;
  // cur is raw moved rigidly with the same vertex order: recover that motion from a few vertices
  const n = raw.positions.length / 3, src: Vec3[] = [], dst: Vec3[] = [];
  for (let k = 0; k < 40; k++) {
    const v = Math.floor((k * n) / 40);
    src.push([raw.positions[3 * v], raw.positions[3 * v + 1], raw.positions[3 * v + 2]]);
    dst.push([cur.positions[3 * v], cur.positions[3 * v + 1], cur.positions[3 * v + 2]]);
  }
  const mesh = applyMat4(f.mesh, kabsch(src, dst));
  diePose.set(f, { cur, mesh });
  return mesh;
}

/** Dies loaded on their own: find the arch each sits on (again whenever roles change). */
export async function attachDies(c: Ctx) {
  const s = c.state;
  for (const f of s.files) {
    if (f.role !== 'die' || f.parent) continue;
    f.attach = await c.backend.call('attachArch', f.mesh, byRoleRaw(s, 'upper'), byRoleRaw(s, 'lower'));
  }
}

const translate = (m: IndexedMesh, d: Vec3) => applyMat4(m, mat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1]));

/** Left-drag moves scans. Load step: any file (moves the file itself). Occlusion step: lower and bite only. */
function enableMove(c: Ctx, step: 'load' | 'occlusion') {
  const s = c.state;
  const ids = step === 'load' ? (['upper', 'lower', 'bite'] as const).filter((r) => byRoleRaw(s, r)) : (['lower', 'bite'] as const).filter((r) => byRoleRaw(s, r));
  c.viewport.setMovable([...ids], (id, d) => {
    if (step === 'load') {
      const f = s.files.find((x) => x.role === id);
      if (!f) return;
      f.mesh = translate(f.mesh, d);
      for (const g of s.files) if (g.role === 'die' && dieArch(g) === id) g.mesh = translate(g.mesh, d);
      resetDerived(c);
    } else {
      if (id === 'lower') s.aligned.lower = translate(lowerMesh(s)!, d);
      if (id === 'bite') s.aligned.bite = translate(biteMesh(s)!, d);
      invalidate(c);
      for (const a of ['upper', 'lower'] as const) { s.trim[a].line = null; s.trim[a].points = []; }
      s.margins = []; s.marginEdit = null;
      s.frameBase = null;
      void c.run(async () => {
        if (bothArches(s)) {
          s.occlusion = await c.backend.call('occlusionStatus', upperMesh(s)!, lowerMesh(s)!);
          if (!s.occlusion.inOcclusion) s.alignMsg = '';
        }
      });
    }
    showScans(c, { bite: true, spread: true });
    c.refresh();
  });
}

function clearOverlays(c: Ctx) {
  for (let i = 0; i < 20; i++) c.viewport.setMesh(`ditch-${i}`, null);
  for (const id of ['upper', 'lower']) { c.viewport.setLoop(`trim-${id}`, [], 0); c.viewport.setPoints(`pts-${id}`, [], 0); }
  c.viewport.setPoints('picks', [], 0);
  c.viewport.setPoints('problems', [], 0);
}

function numberField(label: string, value: number, step: number, min: number, max: number, onChange: (v: number) => void, field = '') {
  const range = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  const num = el('input', { type: 'number', min: String(min), max: String(max), step: String(step), value: String(+value.toFixed(2)), 'data-field': field });
  const set = (v: number) => { if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); };
  range.oninput = () => { num.value = range.value; };
  range.onchange = () => set(+range.value);
  num.onchange = () => set(+num.value);
  return el('label', { class: 'field' }, el('span', {}, label), range, num);
}

// ---------- 자르기 (load step) ----------
/** The scan being cut: what is drawn on screen and the camera it was drawn with.
 * line = a straight line through the whole view, then a click on the side to throw away; lasso = a drawn outline. */
type Pt = [number, number];
let cutting: { f: LoadedFile; mode: 'line' | 'lasso'; pts: Pt[]; drawing: boolean; view: number[] | null } | null = null;
let cutMode: 'line' | 'lasso' = 'line';
let sideClick: Pt | null = null;
const cutUndo = new WeakMap<LoadedFile, IndexedMesh[]>();

/** A line drawn and waiting for the click that picks the side to cut away. */
const lineReady = () => !!cutting && cutting.mode === 'line' && cutting.pts.length === 2 && !cutting.drawing && !!cutting.view;

/** The two ends of the drawn line pushed far out, so it runs across the whole view. */
function longLine(a: Pt, b: Pt, far = 50): [Pt, Pt, Pt] {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), d: Pt = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  return [[a[0] - d[0] * far, a[1] - d[1] * far], [b[0] + d[0] * far, b[1] + d[1] * far], d];
}

/** The half of the screen on the side of `p` from the line a–b, as a polygon. */
export function halfPlane(a: Pt, b: Pt, p: Pt, far = 50): Pt[] {
  const [a2, b2, d] = longLine(a, b, far);
  let n: Pt = [-d[1], d[0]];
  if ((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] < 0) n = [-n[0], -n[1]];
  return [a2, b2, [b2[0] + n[0] * far, b2[1] + n[1] * far], [a2[0] + n[0] * far, a2[1] + n[1] * far]];
}

function startCut(c: Ctx, f: LoadedFile) {
  stopCut(c);
  sideClick = null;
  cutting = { f, mode: cutMode, pts: [], drawing: false, view: null };
  c.viewport.setMovable(null, null);
  c.viewport.interaction = {
    down: (_hit, ev) => {
      if (!cutting || !c.viewport.toScreen) return false;
      const p = c.viewport.toScreen(ev);
      // with a line drawn, a click picks the side that goes (a drag draws a new line instead)
      if (lineReady()) { sideClick = p; return true; }
      cutting.pts = [p];
      cutting.drawing = true;
      c.viewport.setLasso?.(cutting.pts);
      return true;
    },
    move: (_hit, ev) => {
      if (!cutting || !ev || !c.viewport.toScreen) return;
      const p = c.viewport.toScreen(ev);
      if (sideClick) {
        if (Math.hypot(p[0] - sideClick[0], p[1] - sideClick[1]) < 0.02) return;
        cutting.pts = [sideClick]; cutting.drawing = true; cutting.view = null; sideClick = null;
      }
      if (!cutting.drawing) return;
      const q = cutting.pts[cutting.pts.length - 1];
      if (cutting.mode === 'line') { cutting.pts = [cutting.pts[0], p]; c.viewport.setLasso?.(cutting.pts); return; }
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.004) { cutting.pts.push(p); c.viewport.setLasso?.(cutting.pts); }
    },
    up: () => {
      if (cutting && sideClick) {
        const [a, b] = cutting.pts, side = halfPlane(a, b, sideClick);
        sideClick = null;
        void c.run(() => applyCut(c, 'remove', side));
        return;
      }
      if (!cutting || !cutting.drawing) return;
      cutting.drawing = false;
      cutting.view = c.viewport.viewProj?.() ?? null;
      const [a, b] = cutting.pts;
      if (cutting.mode === 'line') {
        if (!b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02) { cutting.pts = []; c.viewport.setLasso?.(null); }
        else { const [a2, b2] = longLine(a, b, 3); c.viewport.setLasso?.([a2, b2]); }
      } else if (cutting.pts.length < 3) { cutting.pts = []; c.viewport.setLasso?.(null); }
      c.refresh();
    },
  };
}

function stopCut(c: Ctx) {
  if (!cutting) return;
  cutting = null;
  c.viewport.interaction = null;
  c.viewport.setLasso?.(null);
  enableMove(c, 'load');
}

function cutBox(c: Ctx): HTMLElement {
  const cur = cutting!;
  const modes = el('div', { class: 'cut-modes' });
  for (const m of ['line', 'lasso'] as const) {
    const b = el('button', { 'data-act': `cut-mode-${m}`, class: cur.mode === m ? 'on' : '' }, m === 'line' ? S.load.cutLine : S.load.cutLasso);
    b.onclick = () => { cutMode = m; cur.mode = m; cur.pts = []; cur.view = null; c.viewport.setLasso?.(null); c.refresh(); };
    modes.append(b);
  }
  const help = cur.mode === 'line' ? (lineReady() ? S.load.cutPickSide : S.load.cutLineHelp) : S.load.cutHelp;
  const box = el('div', { class: 'cut-box' }, modes, el('p', {}, help));
  if (cur.mode === 'lasso') {
    const ready = cur.pts.length >= 3 && !cur.drawing && !!cur.view;
    const act = (mode: 'remove' | 'keep', label: string) => {
      const b = el('button', { 'data-act': `cut-${mode}` }, label) as HTMLButtonElement;
      b.disabled = !ready;
      b.onclick = () => void c.run(() => applyCut(c, mode, cur.pts));
      return b;
    };
    box.append(act('remove', S.load.cutRemove), act('keep', S.load.cutKeep));
  }
  const cancel = el('button', { 'data-act': 'cut-cancel' }, S.load.cutDone);
  cancel.onclick = () => { stopCut(c); c.refresh(); };
  box.append(cancel);
  return box;
}

async function applyCut(c: Ctx, mode: 'remove' | 'keep', outline: Pt[]) {
  if (!cutting?.view || outline.length < 3) return;
  const s = c.state, f = cutting.f;
  const i = s.files.indexOf(f);
  const key = f.role && f.role !== 'die' ? f.role : `file-${i}`;
  const shift: Vec3 = s.layout?.[key] ?? [0, 0, 0];
  c.setStatus(S.load.cutting);
  const out = await c.backend.call('cutMesh', f.mesh, cutting.view, shift, outline, mode);
  if (!out) { c.setStatus(S.load.cutNothing); return; }
  // a hole cut inside the scan (e.g. a tooth taken out) is closed like the scanner's gaps; the outer edge stays open
  const { mesh } = await c.backend.call('fillHoles', out, { maxRatio: 0.9 });
  cutUndo.set(f, [...(cutUndo.get(f) ?? []), f.mesh]);
  f.mesh = mesh;
  cutting.pts = []; cutting.view = null;
  c.viewport.setLasso?.(null);
  resetDerived(c);
  c.setStatus('');
  showScans(c, { bite: true, spread: true });
  c.refresh();
}

// ---------- 1 불러오기 ----------
const load: Step = {
  render(c) {
    const input = el('input', { type: 'file', multiple: '', accept: '.stl,.ply,.obj' }) as HTMLInputElement;
    const drop = el('div', { class: 'drop' }, S.load.drop);
    drop.onclick = () => input.click();
    const take = async (fl: FileList | null) => {
      if (!fl) return;
      const files = await Promise.all(Array.from(fl).map(async (f) => ({ name: f.name, buffer: await f.arrayBuffer() })));
      void c.run(() => (c.loadFiles ? c.loadFiles(files) : load.addFiles!(c, files)));
    };
    input.onchange = () => take(input.files);
    drop.ondragover = (e) => e.preventDefault();
    drop.ondrop = (e) => { e.preventDefault(); void take(e.dataTransfer?.files ?? null); };
    const list = el('div', { class: 'files' });
    c.state.files.forEach((f, i) => {
      const sel = el('select', { 'data-role': String(i) }) as HTMLSelectElement;
      for (const r of ['upper', 'lower', 'bite', 'die', 'none'] as const) {
        const o = el('option', { value: r }, S.load.role[r]);
        if ((f.role ?? 'none') === r) o.setAttribute('selected', '');
        sel.append(o);
      }
      sel.onchange = () => {
        const r = sel.value === 'none' ? null : (sel.value as Role);
        if (r && r !== 'die') c.state.files.forEach((g) => { if (g.role === r) g.role = null; });
        f.role = r;
        c.state.layout = null;
        resetDerived(c);
        void c.run(async () => { await attachDies(c); showScans(c, { bite: true, spread: true }); });
        showScans(c, { bite: true, spread: true });
        enableMove(c, 'load');
        c.viewport.fit();
        c.refresh();
      };
      const rm = el('button', { 'data-act': 'remove', 'data-i': String(i), title: S.load.remove }, '✕');
      rm.onclick = () => {
        if (cutting?.f === f) stopCut(c);
        c.state.files.splice(i, 1);
        c.state.layout = null;
        resetDerived(c);
        showScans(c, { bite: true, spread: true });
        enableMove(c, 'load');
        if (c.state.files.length) c.viewport.fit();
        c.refresh();
      };
      const name = el('span', {}, f.name);
      if (f.holesFilled) name.append(el('small', { class: 'filled' }, ` ${S.load.holesFilled(f.holesFilled)}`));
      const row = el('div', { class: 'file' }, name, sel);
      if (f.role !== 'die') {
        const cb = el('button', { 'data-act': 'cut', 'data-i': String(i), title: S.load.cut, class: cutting?.f === f ? 'on' : '' }, '✂');
        cb.onclick = () => { if (cutting?.f === f) stopCut(c); else startCut(c, f); c.refresh(); };
        row.append(cb);
        if (cutUndo.get(f)?.length) {
          const ub = el('button', { 'data-act': 'cut-undo', 'data-i': String(i), title: S.load.cutUndo }, '↶');
          ub.onclick = () => {
            f.mesh = cutUndo.get(f)!.pop()!;
            resetDerived(c); showScans(c, { bite: true, spread: true }); c.refresh();
          };
          row.append(ub);
        }
      }
      row.append(rm);
      list.append(row);
      if (cutting?.f === f) list.append(cutBox(c));
    });
    if (bothArches(c.state)) {
      // occlusion is optional: without it each arch is made on its own and the occlusion step is passed over
      const box = el('input', { type: 'checkbox', 'data-act': 'occlusion-toggle' }) as HTMLInputElement;
      box.checked = c.state.occlusionMode === 'align';
      box.onchange = () => { c.state.occlusionMode = box.checked ? 'align' : 'skip'; resetDerived(c); showScans(c, { bite: true, spread: true }); c.refresh(); };
      list.append(el('label', { class: 'check' }, box, el('span', {}, S.load.occlusion)));
    }
    const hint = !load.canNext(c) ? S.load.needBoth : c.state.files.some((f) => !f.role) ? S.load.pickRole : '';
    return el('div', {}, drop, input, list, el('p', { class: 'hint' }, hint), el('p', { class: 'hint' }, S.load.moveHelp));
  },
  canNext: (c) => !!upperMesh(c.state) || !!lowerMesh(c.state),
  async addFiles(c, files) {
    c.setStatus(S.load.reading);
    for (const f of files) {
      const raw = await c.backend.call('readMesh', f.buffer, f.name);
      // keep every piece for now: a die/abutment inside the scan file may be small next to the scan
      const cleaned = await c.backend.call('cleanMesh', raw, { minIslandRatio: 0 });
      const parts = await c.backend.call('splitComponents', cleaned);
      const main = parts[0];
      const dies: IndexedMesh[] = [];
      const asDie = new Map<IndexedMesh, IndexedMesh>();
      for (const p of parts.slice(1)) {
        if (await c.backend.call('looksLikeDie', p)) { dies.push(p); asDie.set(p, p); continue; }
        // an abutment exported open (screw hole, bottom): capped and used as a die
        const closed = p.indices.length < 0.3 * main.indices.length ? await c.backend.call('closeOpenDie', p) : null;
        if (closed) { dies.push(closed); asDie.set(p, closed); }
      }
      // a file that is itself one tooth-sized piece (closed, or an open abutment) is a die
      if (!dies.length && parts.length === 1) {
        const die = await c.backend.call('looksLikeDie', main) ? main : await c.backend.call('closeOpenDie', main);
        if (die) { c.state.files.push({ name: f.name, mesh: die, role: 'die' }); continue; }
      }
      // other small loose bits (scan debris) are dropped: keep pieces ≥ 2% of the scan
      const keep = parts.filter((p, i) => i === 0 || (!asDie.has(p) && p.indices.length >= 0.02 * main.indices.length));
      let scan = keep.length === 1 ? main : await c.backend.call('cleanMesh', mergeMeshes(keep), {});
      // gaps the scanner missed inside the scan are closed right away; the outer edge stays open
      const { mesh, filled } = await c.backend.call('fillHoles', scan, {});
      scan = mesh;
      let role = await c.backend.call('guessRole', f.name);
      if (role && c.state.files.some((g) => g.role === role)) role = null;
      const entry: LoadedFile = { name: f.name, mesh: scan, role, holesFilled: filled };
      c.state.files.push(entry);
      dies.forEach((d, k) => c.state.files.push({ name: S.load.dieOf(f.name, k + 1), mesh: d, role: 'die', parent: entry }));
    }
    await attachDies(c);
    c.state.layout = null;
    resetDerived(c);
    c.setStatus('');
    showScans(c, { bite: true, spread: true });
    enableMove(c, 'load');
    c.viewport.fit();
  },
  enter: async (c) => { clearOverlays(c); showScans(c, { bite: true, spread: true }); enableMove(c, 'load'); },
  leave: (c) => {
    stopCut(c);
    c.viewport.setMovable(null, null);
    // no occlusion: the arches are set apart here, since the occlusion step is passed over
    if (bothArches(c.state) && c.state.occlusionMode === 'skip') setApart(c);
  },
};

// ---------- 2 교합 ----------
/** Which scan each pick goes on. With a bite: upper×3, bite×3 (bite→upper), then lower×3, bite×3 (lower→bite). */
function pickSequence(s: AppState): string[] {
  const r = (id: string) => [id, id, id];
  return biteMesh(s) ? [...r('upper'), ...r('bite'), ...r('lower'), ...r('bite')] : [...r('lower'), ...r('upper')];
}
const scanName = (id: string) => (id === 'bite' ? S.load.role.bite : id === 'upper' ? S.arch.upper : S.arch.lower);

const occlusion: Step = {
  async enter(c) {
    const s = c.state;
    clearOverlays(c);
    showScans(c, { bite: !!biteMesh(s) });
    if (!bothArches(s)) return;
    enableMove(c, 'occlusion');
    c.setStatus(S.occlusion.checking);
    s.occlusion = await c.backend.call('occlusionStatus', upperMesh(s)!, lowerMesh(s)!);
    c.setStatus('');
    s.picks = [];
    c.viewport.interaction = {
      // the next pick may sit behind another scan (e.g. the see-through bite): only the scan asked for is hit
      pickable: () => {
        if (s.occlusion?.inOcclusion) return null;
        const seq = pickSequence(s);
        return s.picks.length < seq.length ? [seq[s.picks.length]] : null;
      },
      click: (hit) => {
        if (s.occlusion?.inOcclusion) return;
        const seq = pickSequence(s);
        if (s.picks.length >= seq.length || hit.id !== seq[s.picks.length]) return;
        s.picks.push(hit.point);
        c.viewport.setPoints('picks', s.picks, COLOR.pick, 0.6);
        c.refresh();
      },
    };
  },
  leave: (c) => { c.viewport.interaction = null; c.viewport.setMovable(null, null); c.viewport.setPoints('picks', [], 0); c.viewport.setClip(null); },
  render(c) {
    const s = c.state;
    const out = el('div', {});
    if (!bothArches(s)) return el('div', {}, el('p', {}, S.occlusion.single));
    if (!s.occlusion) return out;
    out.append(el('p', { class: 'hint' }, S.occlusion.moveHelp));
    if (s.occlusion.inOcclusion) {
      out.append(el('p', {}, S.occlusion.ok));
    } else {
      const seq = pickSequence(s);
      out.append(el('p', {}, S.occlusion.notOk));
      if (s.picks.length < seq.length) out.append(el('p', { class: 'hint' }, S.occlusion.pickOn((s.picks.length % 3) + 1, scanName(seq[s.picks.length]))));
      const go = el('button', { class: 'primary' }, S.occlusion.align);
      go.disabled = s.picks.length < seq.length;
      go.onclick = () => c.run(() => align(c));
      const reset = el('button', {}, S.occlusion.reset);
      reset.onclick = () => { s.picks = []; s.alignMsg = ''; c.viewport.setPoints('picks', [], 0); c.refresh(); };
      // scans that already sit together (e.g. merged with a bite scan, slight overlap from scan error) can go on as they are
      const keep = el('button', { 'data-act': 'keep' }, S.occlusion.keep);
      keep.onclick = () => { s.picks = []; c.viewport.setPoints('picks', [], 0); s.alignMsg = S.occlusion.kept; c.refresh(); };
      out.append(el('div', { class: 'row' }, go, reset), el('div', { class: 'row' }, keep));
      if (s.alignMsg) out.append(el('p', {}, s.alignMsg));
    }
    if (s.occlusion.overlapArea > 0) out.append(el('p', { class: 'hint' }, S.occlusion.overlap));
    const clip = el('input', { type: 'checkbox' }) as HTMLInputElement;
    clip.onchange = () => {
      if (!clip.checked) { c.viewport.setClip(null); return; }
      const u = upperMesh(s)!;
      let cx = 0;
      for (let i = 0; i < u.positions.length; i += 3) cx += u.positions[i] / (u.positions.length / 3);
      c.viewport.setClip({ point: [cx, 0, 0], normal: [1, 0, 0] });
    };
    out.append(el('label', { class: 'field' }, clip, el('span', {}, S.occlusion.section)));
    return out;
  },
  skip: (c) => !bothArches(c.state) || c.state.occlusionMode === 'skip',
  canNext: (c) => !bothArches(c.state) || c.state.occlusionMode === 'skip' || (!!c.state.occlusion && (c.state.occlusion.inOcclusion || !!c.state.alignMsg)),
};

/** No occlusion: move the lower 10mm to the side of the upper (along x) so each is worked on and made on its own. */
function setApart(c: Ctx) {
  const s = c.state;
  const up = upperMesh(s)!, low = byRoleRaw(s, 'lower')!;
  let uHi = -Infinity, lLo = Infinity;
  for (let i = 0; i < up.positions.length; i += 3) uHi = Math.max(uHi, up.positions[i]);
  for (let i = 0; i < low.positions.length; i += 3) lLo = Math.min(lLo, low.positions[i]);
  const lower = translate(low, [uHi + 10 - lLo, 0, 0]);
  if (!s.aligned.lower || s.aligned.bite) {
    s.aligned = { lower, bite: null };
    invalidate(c);
    for (const a of ['upper', 'lower'] as const) { s.trim[a].line = null; s.trim[a].points = []; }
    s.margins = []; s.marginEdit = null;
    s.frameBase = null;
  }
  s.occlusion = null; s.picks = []; s.alignMsg = '';
  showScans(c);
}

async function align(c: Ctx) {
  const s = c.state;
  const lower = byRoleRaw(s, 'lower')!;
  const bite = byRoleRaw(s, 'bite');
  const P = s.picks;
  if (bite) {
    const r = await c.backend.call('alignWithBite', lower, bite,
      { upper: P.slice(0, 3), biteForUpper: P.slice(3, 6), lower: P.slice(6, 9), biteForLower: P.slice(9, 12) }, upperMesh(s)!);
    s.aligned = { lower: r.lower, bite: r.bite };
    s.alignMsg = S.occlusion.aligned(r.rms);
  } else {
    const T = await c.backend.call('kabsch', P.slice(0, 3), P.slice(3, 6));
    s.aligned = { lower: applyMat4(lowerMesh(s)!, T), bite: null };
    s.alignMsg = S.occlusion.aligned(0);
  }
  invalidate(c);
  for (const a of ['upper', 'lower'] as const) { s.trim[a].line = null; s.trim[a].points = []; }
  s.margins = []; s.marginEdit = null;
  s.frameBase = null;
  s.occlusion = { ...(await c.backend.call('occlusionStatus', upperMesh(s)!, lowerMesh(s)!)), inOcclusion: false };
  s.picks = [];
  c.viewport.setPoints('picks', [], 0);
  showScans(c, { bite: !!bite });
}

// ---------- 3 베이스 ----------
async function frameOf(c: Ctx, a: Arch): Promise<Frame> {
  const s = c.state, f = s.frameBase![a];
  return s.tilt.roll || s.tilt.pitch ? c.backend.call('tiltFrame', f, s.tilt.roll, s.tilt.pitch) : f;
}

function archMesh(s: AppState, a: Arch) { return a === 'upper' ? upperMesh(s)! : lowerMesh(s)!; }

function linePoints(m: IndexedMesh, path: Uint32Array): Vec3[] {
  return Array.from(path, (v) => [m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]] as Vec3);
}

function drawTrim(c: Ctx, a: Arch) {
  const t = c.state.trim[a];
  const m = archMesh(c.state, a);
  c.viewport.setLoop(`trim-${a}`, t.line ? linePoints(m, t.line.pathVerts) : [], COLOR.line);
  c.viewport.setPoints(`pts-${a}`, t.mode === 'manual' ? t.points : [], COLOR.pick, 0.5);
}

const STROKE_STEP_MM = 3;
const dist3 = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Straight-line preview shown at once while the surface path is being computed. */
function drawPreview(c: Ctx, a: Arch, extra: Vec3[] = []) {
  const pts = [...c.state.trim[a].points, ...extra];
  c.viewport.setLoop(`trim-${a}`, pts, COLOR.line);
  c.viewport.setPoints(`pts-${a}`, pts, COLOR.pick, 0.5);
}

/** Recompute the trim line; edits that arrive while it runs are folded into one more pass instead of queueing one per click. */
const trimBusy: Record<Arch, boolean> = { upper: false, lower: false };
const trimDirty: Record<Arch, boolean> = { upper: false, lower: false };
function scheduleTrim(c: Ctx, a: Arch) {
  invalidate(c);
  drawPreview(c, a);
  if (trimBusy[a]) { trimDirty[a] = true; return; }
  trimBusy[a] = true;
  void c.run(async () => {
    try {
      do { trimDirty[a] = false; await updateTrim(c, a); } while (trimDirty[a]);
    } finally { trimBusy[a] = false; }
  });
}

async function updateTrim(c: Ctx, a: Arch) {
  invalidate(c);
  const s = c.state, t = s.trim[a], m = archMesh(s, a);
  if (t.mode === 'auto') t.line = await c.backend.call('autoTrimLine', m, t.inset);
  else if (t.points.length >= 3) t.line = await c.backend.call('pathFromControlPoints', m, t.points);
  else t.line = null;
  drawTrim(c, a);
  await updateHeight(c, a);
}

async function updateHeight(c: Ctx, a: Arch) {
  invalidate(c);
  const s = c.state, t = s.trim[a];
  if (!s.height[a].auto || !t.line) return;
  const f = await frameOf(c, a);
  const cut = await c.backend.call('cutAlongTrim', archMesh(s, a), t.line, f, a);
  s.height[a].value = await c.backend.call('autoHeight', cut, f, a, {});
}

// ---------- 3 마진 (ditch below preps / abutments; optional) ----------
function drawMargins(c: Ctx) {
  const s = c.state;
  for (let i = 0; i < 20; i++) { c.viewport.setLoop(`margin-${i}`, [], 0); c.viewport.setPoints(`mpts-${i}`, [], 0); }
  s.margins.forEach((m, i) => {
    const mesh = archMesh(s, m.arch);
    c.viewport.setLoop(`margin-${i}`, m.line ? linePoints(mesh, m.line.pathVerts) : m.points, COLOR.margin);
    c.viewport.setPoints(`mpts-${i}`, i === s.marginEdit ? m.points : [], COLOR.pick, 0.3);
  });
}

/** Which way a die's top points (toward the teeth): +z of the lower arch's own plane, -z of the upper's. */
const upDir = new WeakMap<IndexedMesh, Vec3>();
async function occlusalUp(c: Ctx, a: Arch): Promise<Vec3> {
  const m = archMesh(c.state, a);
  let u = upDir.get(m);
  if (!u) {
    const z = (await c.backend.call('fitSingleArchFrame', m, a)).z;
    u = a === 'lower' ? z : [-z[0], -z[1], -z[2]];
    upDir.set(m, u);
  }
  return u;
}

/** Dies of the arches present, each with its arch and where it is now. */
function diesNow(s: AppState) {
  return s.files.flatMap((f) => {
    const a = f.role === 'die' ? dieArch(f) : null;
    return a && presentArches(s).includes(a) ? [{ f, arch: a, mesh: dieNow(s, f, a) }] : [];
  });
}

/** Ditch rings around the dies that have ditching on (cached per die position, arch and groove size). */
const cutterCache = new WeakMap<IndexedMesh, { key: string; cut: IndexedMesh | null }>();
const viewCache = new WeakMap<IndexedMesh, { key: string; cut: IndexedMesh | null }>();
async function dieCutters(c: Ctx, forView = false): Promise<{ arch: Arch; mesh: IndexedMesh | null; f: LoadedFile }[]> {
  const s = c.state, out = [];
  for (const d of diesNow(s)) {
    if (d.f.ditch === false) continue;
    const scan = archMesh(s, d.arch);
    const key = `${s.ditch.widthMm}/${s.ditch.depthMm}/${s.ditch.marginDepthMm ?? 0}/${s.files.indexOf(d.f)}/${forView}`;
    const cache = forView ? viewCache : cutterCache;
    let hit = cache.get(d.mesh);
    if (!hit || hit.key !== key || (hit as { scan?: IndexedMesh }).scan !== scan) {
      const cut = await c.backend.call('dieDitchCutter', d.mesh, scan, await occlusalUp(c, d.arch), s.ditch, forView);
      hit = { key, cut, scan } as typeof hit;
      cache.set(d.mesh, hit!);
    }
    out.push({ arch: d.arch, mesh: hit!.cut, f: d.f });
  }
  return out;
}

/** Margin step preview: pink rings where the gum around dies will be cut; drawn margins show the ditched scan. */
async function previewDitch(c: Ctx) {
  const s = c.state;
  const cuts = await dieCutters(c, true);
  for (let i = 0; i < 20; i++) c.viewport.setMesh(`ditch-${i}`, cuts[i]?.mesh ?? null, COLOR.margin, 0.45);
  for (const a of presentArches(s)) {
    let m = archMesh(s, a);
    for (const mg of s.margins) if (mg.arch === a && mg.line) m = await c.backend.call('ditchBelowMargin', m, mg.line.pathVerts, s.ditch);
    c.viewport.setMesh(a, m, COLOR[a]);
  }
}
let previewBusy = false, previewDirty = false;
function schedulePreview(c: Ctx) {
  if (previewBusy) { previewDirty = true; return; }
  previewBusy = true;
  void c.run(async () => {
    try { do { previewDirty = false; await previewDitch(c); } while (previewDirty); } finally { previewBusy = false; }
  });
}

const marginBusy = new Set<number>();
const marginDirty = new Set<number>();
function scheduleMargin(c: Ctx, i: number) {
  invalidate(c);
  drawMargins(c);
  if (marginBusy.has(i)) { marginDirty.add(i); return; }
  marginBusy.add(i);
  void c.run(async () => {
    try {
      do {
        marginDirty.delete(i);
        const m = c.state.margins[i];
        if (!m) break;
        m.line = m.points.length >= 3 ? await c.backend.call('pathFromControlPoints', archMesh(c.state, m.arch), m.points) : null;
        drawMargins(c);
      } while (marginDirty.has(i));
      schedulePreview(c);
    } finally { marginBusy.delete(i); }
  });
}

const margin: Step = {
  async enter(c) {
    const s = c.state;
    clearOverlays(c);
    showScans(c);
    drawMargins(c);
    schedulePreview(c);
    let drag: { i: number; k: number } | null = null;
    let stroke: Vec3[] | null = null;
    const nearest = (ev: MouseEvent) => {
      const i = s.marginEdit;
      if (i === null) return null;
      let best: { i: number; k: number } | null = null, bd = 12;
      s.margins[i].points.forEach((p, k) => { const d = c.viewport.screenDistance(ev, p); if (d < bd) { bd = d; best = { i, k }; } });
      return best as { i: number; k: number } | null;
    };
    const editing = () => (s.marginEdit === null ? null : s.margins[s.marginEdit]);
    c.viewport.interaction = {
      pickable: () => { const m = editing(); return m ? [m.arch] : null; },
      down: (hit, ev) => {
        drag = nearest(ev);
        if (drag) return true;
        const m = editing();
        if (!m || !hit || hit.id !== m.arch) return false;
        stroke = [hit.point];
        return true;
      },
      move: (hit) => {
        const m = editing();
        if (!m || !hit || hit.id !== m.arch) return;
        if (drag) { m.points[drag.k] = hit.point; drawMargins(c); return; }
        if (stroke && dist3(stroke[stroke.length - 1], hit.point) >= 0.7) {
          stroke.push(hit.point);
          c.viewport.setLoop(`margin-${s.marginEdit}`, [...m.points, ...stroke], COLOR.margin);
        }
      },
      up: () => {
        const i = s.marginEdit;
        if (i === null) { drag = null; stroke = null; return; }
        if (drag) { drag = null; scheduleMargin(c, i); return; }
        if (!stroke) return;
        s.margins[i].points.push(...stroke);
        stroke = null;
        scheduleMargin(c, i);
      },
      context: (_hit, ev) => {
        const n = nearest(ev);
        if (!n) return;
        s.margins[n.i].points.splice(n.k, 1);
        scheduleMargin(c, n.i);
      },
    };
  },
  leave: (c) => {
    const s = c.state;
    // a margin that was started but never closed is dropped
    s.margins = s.margins.filter((m) => m.line);
    s.marginEdit = null;
    c.viewport.interaction = null;
    for (let i = 0; i < 20; i++) { c.viewport.setPoints(`mpts-${i}`, [], 0); c.viewport.setMesh(`ditch-${i}`, null); }
    showScans(c);
  },
  render(c) {
    const s = c.state;
    const out = el('div', {}, el('h3', {}, S.margin.title), el('p', { class: 'hint' }, S.margin.help));
    const dies = diesNow(s);
    if (dies.length) {
      out.append(el('p', {}, S.margin.dies));
      const count: Record<string, number> = {};
      for (const d of dies) {
        count[d.arch] = (count[d.arch] ?? 0) + 1;
        const box = el('input', { type: 'checkbox', 'data-act': 'die-ditch', 'data-i': String(s.files.indexOf(d.f)) }) as HTMLInputElement;
        box.checked = d.f.ditch !== false;
        box.onchange = () => { d.f.ditch = box.checked; invalidate(c); schedulePreview(c); };
        const rm = el('input', { type: 'checkbox', 'data-act': 'die-removable', 'data-i': String(s.files.indexOf(d.f)) }) as HTMLInputElement;
        rm.checked = !!d.f.removable;
        rm.onchange = () => { d.f.removable = rm.checked; invalidate(c); };
        out.append(el('div', { class: 'die-row' },
          el('b', {}, S.margin.dieItem(S.arch[d.arch], count[d.arch])),
          el('label', { class: 'check' }, box, el('span', {}, S.margin.ditchIt)),
          el('label', { class: 'check' }, rm, el('span', {}, S.margin.removable))));
      }
    }
    out.append(el('p', { class: 'hint' }, S.margin.drawn));
    s.margins.forEach((m, i) => {
      const name = el('span', {}, `${S.arch[m.arch]} ${S.margin.item(i + 1)}${m.line ? '' : ` ${S.margin.drawing}`}`);
      const edit = el('button', { class: i === s.marginEdit ? 'on' : '' }, S.margin.edit);
      edit.onclick = () => { s.marginEdit = i === s.marginEdit ? null : i; drawMargins(c); c.refresh(); };
      const rm = el('button', { 'data-act': 'remove-margin', title: S.load.remove }, '✕');
      rm.onclick = () => { s.margins.splice(i, 1); s.marginEdit = null; invalidate(c); drawMargins(c); schedulePreview(c); c.refresh(); };
      out.append(el('div', { class: 'file' }, name, edit, rm));
    });
    const add = el('div', { class: 'row' });
    for (const a of presentArches(s)) {
      const b = el('button', { 'data-act': 'add-margin', 'data-arch': a }, S.margin.add(S.arch[a]));
      b.onclick = () => { s.margins.push({ arch: a, points: [], line: null }); s.marginEdit = s.margins.length - 1; drawMargins(c); c.refresh(); };
      add.append(b);
    }
    out.append(add);
    if (s.marginEdit !== null) out.append(el('p', { class: 'hint' }, S.margin.drawHelp));
    out.append(
      numberField(S.margin.width, s.ditch.widthMm, 0.1, 0.3, 3, (v) => { s.ditch.widthMm = v; invalidate(c); schedulePreview(c); c.refresh(); }, 'widthMm'),
      numberField(S.margin.depth, s.ditch.depthMm, 0.1, 0.2, 3, (v) => { s.ditch.depthMm = v; invalidate(c); schedulePreview(c); c.refresh(); }, 'depthMm'),
      ...(dies.length ? [numberField(S.margin.marginDepth, s.ditch.marginDepthMm ?? 0, 0.1, 0, 3, (v) => { s.ditch.marginDepthMm = v; invalidate(c); schedulePreview(c); c.refresh(); }, 'marginDepthMm')] : []),
      el('p', { class: 'hint' }, S.margin.previewHelp), previewButton(c),
    );
    return out;
  },
  canNext: (c) => c.state.margins.every((m) => m.line || m.points.length === 0),
};

/** Occlusal plane(s) and trim lines (automatic where possible). Returns the arches that need a hand-drawn line. */
async function prepareBase(c: Ctx, redoAuto: boolean): Promise<Arch[]> {
  const s = c.state;
  c.setStatus(S.base.computing);
  if (!s.frameBase || redoAuto) {
    if (bothArches(s) && s.occlusionMode === 'align') {
      const f = await c.backend.call('fitOcclusalFrame', upperMesh(s)!, lowerMesh(s)!);
      s.frameBase = { upper: f, lower: f };
    } else {
      // each arch on its own (only one, or occlusion skipped): each gets its own plane
      const fr: Partial<Record<Arch, Frame>> = {};
      for (const a of presentArches(s)) fr[a] = await c.backend.call('fitSingleArchFrame', archMesh(s, a), a);
      s.frameBase = { upper: (fr.upper ?? fr.lower)!, lower: (fr.lower ?? fr.upper)! };
    }
  }
  const noAuto: Arch[] = [];
    for (const a of presentArches(s)) {
      if (s.trim[a].line && (s.trim[a].mode !== 'auto' || !redoAuto)) continue;
      try { await updateTrim(c, a); } catch {
        // e.g. a scan that is already a closed model (has a base): no open edge to start an automatic line from
        s.trim[a].mode = 'manual'; s.trim[a].points = []; s.trim[a].line = null;
        drawTrim(c, a);
        noAuto.push(a);
      }
    }
  return noAuto;
}

const base: Step = {
  async enter(c) {
    const s = c.state;
    clearOverlays(c);
    showScans(c);
    let drag: { a: Arch; i: number } | null = null;
    let stroke: { a: Arch; pts: Vec3[] } | null = null;
    const nearestPoint = (ev: MouseEvent) => {
      let best: { a: Arch; i: number } | null = null, bd = 12;
      for (const a of presentArches(s)) {
        if (s.trim[a].mode !== 'manual') continue;
        s.trim[a].points.forEach((p, i) => { const d = c.viewport.screenDistance(ev, p); if (d < bd) { bd = d; best = { a, i }; } });
      }
      return best as { a: Arch; i: number } | null;
    };
    const manualArch = (hit: { id: string } | null) =>
      hit && presentArches(s).includes(hit.id as Arch) && s.trim[hit.id as Arch].mode === 'manual' ? (hit.id as Arch) : null;
    const insertPoint = (a: Arch, p: Vec3) => {
      const pts = s.trim[a].points;
      // insert after the nearest existing point so the loop keeps its order
      let at = pts.length;
      if (pts.length >= 2) {
        let bd = Infinity;
        pts.forEach((q, i) => { const d = dist3(q, p); if (d < bd) { bd = d; at = i + 1; } });
      }
      pts.splice(at, 0, p);
    };
    c.viewport.interaction = {
      // left button in manual mode: on a point = move it; on the model = draw (a click adds one point, a drag draws freehand)
      down: (hit, ev) => {
        drag = nearestPoint(ev);
        if (drag) return true;
        const a = manualArch(hit);
        if (!a) return false;
        stroke = { a, pts: [hit!.point] };
        return true;
      },
      move: (hit) => {
        if (drag) {
          if (!hit || hit.id !== drag.a) return;
          s.trim[drag.a].points[drag.i] = hit.point;
          drawPreview(c, drag.a);
          return;
        }
        if (stroke && hit && hit.id === stroke.a && dist3(stroke.pts[stroke.pts.length - 1], hit.point) >= STROKE_STEP_MM) {
          stroke.pts.push(hit.point);
          drawPreview(c, stroke.a, stroke.pts);
        }
      },
      up: () => {
        if (drag) { const a = drag.a; drag = null; scheduleTrim(c, a); return; }
        if (!stroke) return;
        const { a, pts } = stroke;
        stroke = null;
        if (pts.length === 1) insertPoint(a, pts[0]);
        else s.trim[a].points.push(...pts);
        scheduleTrim(c, a);
      },
      click: (hit) => {
        const a = manualArch(hit);
        if (!a) return;
        insertPoint(a, hit.point);
        scheduleTrim(c, a);
      },
      context: (_hit, ev) => {
        const n = nearestPoint(ev);
        if (!n) return;
        s.trim[n.a].points.splice(n.i, 1);
        scheduleTrim(c, n.a);
      },
    };
    // computed after the mouse is wired up, so drawing by hand works even if the automatic line cannot be made
    const noAuto = await prepareBase(c, true);
    c.setStatus(noAuto.length ? S.base.noAuto : '');
  },
  leave: (c) => { c.viewport.interaction = null; },
  render(c) {
    const s = c.state;
    const out = el('div', {});
    // label engraved on the front of the base (same text on each model)
    const txt = el('input', { type: 'text', 'data-field': 'label', maxlength: '24', placeholder: S.base.labelHint, value: s.label.text }) as HTMLInputElement;
    txt.onchange = () => { s.label.text = txt.value; invalidate(c); };
    out.append(el('h3', {}, S.base.label), txt,
      numberField(S.base.labelHeight, s.label.heightMm, 0.5, 2, 6, (v) => { s.label.heightMm = v; invalidate(c); c.refresh(); }, 'labelHeight'),
      numberField(S.base.labelDepth, s.label.depthMm, 0.1, 0.3, 1.2, (v) => { s.label.depthMm = v; invalidate(c); c.refresh(); }, 'labelDepth'));
    // hollow (open bottom) is set here too
    out.append(el('h3', {}, S.hollow.title),
      numberField(S.hollow.wall, s.hollow.wall, 0.1, 1, 5, (v) => { s.hollow.wall = v; invalidate(c); c.refresh(); }, 'wall'));
    const vb = el('input', { type: 'checkbox', 'data-act': 'vents' }) as HTMLInputElement;
    vb.checked = s.hollow.ventCount > 0;
    vb.onchange = () => { s.hollow.ventCount = vb.checked ? 4 : 0; invalidate(c); c.refresh(); };
    out.append(el('label', { class: 'check' }, vb, el('span', {}, S.hollow.vents)));
    if (s.hollow.ventCount > 0) out.append(numberField(S.hollow.ventDia, s.hollow.ventDia, 0.5, 1.5, 6, (v) => { s.hollow.ventDia = v; invalidate(c); c.refresh(); }, 'ventDia'));
    for (const a of presentArches(s)) {
      const t = s.trim[a];
      out.append(el('h3', {}, `${S.arch[a]} ${S.base.trim}`));
      const mode = el('div', { class: 'row' });
      for (const m of ['auto', 'manual'] as const) {
        const b = el('button', { class: t.mode === m ? 'on' : '' }, m === 'auto' ? S.base.auto : S.base.manual);
        b.onclick = () => { t.mode = m; if (m === 'manual') t.points = []; void c.run(() => updateTrim(c, a)); };
        mode.append(b);
      }
      out.append(mode);
      if (t.mode === 'auto') {
        out.append(numberField(S.base.inset, t.inset, 0.1, 0, 5, (v) => { t.inset = v; void c.run(() => updateTrim(c, a)); }));
      } else {
        const fromAuto = el('button', {}, S.base.loadAuto);
        fromAuto.onclick = () => c.run(async () => {
          const auto = await c.backend.call('autoTrimLine', archMesh(s, a), t.inset);
          t.points = auto.controlPoints;
          await updateTrim(c, a);
        });
        out.append(el('p', { class: 'hint' }, S.base.manualHelp), fromAuto);
      }
      const h = s.height[a];
      out.append(numberField(`${S.arch[a]} ${S.base.height}`, h.value, 0.5, 8, 40, (v) => { h.value = v; h.auto = false; invalidate(c); c.refresh(); }));
      const reset = el('button', {}, S.base.autoHeight);
      reset.disabled = h.auto;
      reset.onclick = () => { h.auto = true; void c.run(() => updateHeight(c, a)); };
      out.append(reset);
    }
    out.append(previewButton(c));
    return out;
  },
  canNext: (c) => presentArches(c.state).every((a) => !!c.state.trim[a].line),
};

/** Turn the view to look at the teeth from the front and above (the scans' own axes can point anywhere). */
async function lookAtTeeth(c: Ctx) {
  const s = c.state, a = presentArches(s)[0];
  if (!a || !s.frameBase || !c.viewport.fitFrom) return;
  const f = await frameOf(c, a);
  const up: Vec3 = bothArches(s) || a === 'lower' ? f.z : [-f.z[0], -f.z[1], -f.z[2]];
  c.viewport.fitFrom([f.y[0] + 1.2 * up[0], f.y[1] + 1.2 * up[1], f.y[2] + 1.2 * up[2]], up);
}

/** Build the models now and show them (margin and base steps). */
function previewButton(c: Ctx) {
  const b = el('button', { 'data-act': 'preview', class: 'primary' }, S.hollow.preview);
  b.onclick = () => c.run(async () => {
    const noAuto = await prepareBase(c, false);
    if (noAuto.length && noAuto.length === presentArches(c.state).length) { c.setStatus(S.base.noAuto); return; }
    await build(c);
    await lookAtTeeth(c);
  });
  return b;
}

function showResultOrScans(c: Ctx) {
  const r = c.state.result;
  if (!r) { showScans(c); return; }
  c.viewport.setMesh('upper', r.upper ?? null, COLOR.upper, 1, true);
  c.viewport.setMesh('lower', r.lower ?? null, COLOR.lower, 1, true);
  c.viewport.setMesh('bite', null);
  // removable dies are shown as the pieces that will be printed, in place of the scanned die
  const rd = diesNow(c.state).filter((d) => d.f.removable);
  (r.dies ?? []).forEach((p, k) => { if (rd[k]) c.viewport.setMesh(`die-${c.state.files.indexOf(rd[k].f)}`, p.mesh, COLOR.die[p.arch], 1, true); });
}

function labelParams(s: AppState) {
  const polys = textPolygons(s.label.text, s.label.heightMm);
  return polys ? { polys, depthMm: s.label.depthMm } : null;
}

async function build(c: Ctx) {
  const s = c.state;
  s.error = null;
  c.viewport.setPoints('problems', [], 0);
  c.setStatus(S.export.building);
  const params = {
    frame: await frameOf(c, presentArches(s)[0]),
    trim: Object.fromEntries(presentArches(s).map((a) => [a, s.trim[a].line!])),
    height: { upper: s.height.upper.auto ? 'auto' as const : s.height.upper.value, lower: s.height.lower.auto ? 'auto' as const : s.height.lower.value },
    margins: s.margins.filter((m) => m.line).map((m) => ({ arch: m.arch, pathVerts: m.line!.pathVerts })),
    ditch: s.ditch,
    dies: diesNow(s).map((d) => ({ arch: d.arch, mesh: d.mesh, removable: !!d.f.removable })),
    ditchCutters: (await dieCutters(c)).flatMap((d) => (d.mesh ? [{ arch: d.arch, mesh: d.mesh }] : [])),
    label: labelParams(s),
    hollow: s.hollow, hinge: null, // the user does not use the printed hinge (2026-12-12)
  };
  // each model is built on its own, so one that fails does not stop the other from being saved
  const result: BuildResult = {};
  const fails: string[] = [], problems: Vec3[] = [];
  for (const a of presentArches(s)) {
    try {
      const r = await c.backend.call('buildModels', a === 'upper' ? upperMesh(s) : null, a === 'lower' ? lowerMesh(s) : null, { ...params, frame: await frameOf(c, a) });
      result[a] = r[a];
      if (r.dies) (result.dies ??= []).push(...r.dies);
    } catch (e) {
      fails.push((e as Error).message);
      problems.push(...(((e as { problems?: Vec3[] }).problems ?? []) as Vec3[]));
    }
  }
  if (!result.upper && !result.lower) { s.result = null; throw Object.assign(new Error(fails.join(' · ')), { problems }); }
  s.result = result;
  c.setStatus(fails.length ? S.export.partial(fails.join(' · ')) : S.export.done);
  clearOverlays(c);
  showResultOrScans(c);
  c.viewport.setPoints('problems', problems, COLOR.bad, 0.8);
  c.viewport.fit();
}


// ---------- 5 내보내기 (hinge step removed 2026-12-12: not used) ----------
const exportStep: Step = {
  async enter(c) { if (!c.state.result) await build(c); await lookAtTeeth(c); },
  render(c) {
    const s = c.state;
    const out = el('div', {});
    const fmt = el('select', {}) as HTMLSelectElement;
    for (const f of ['stl', 'ply', 'obj'] as const) {
      const o = el('option', { value: f }, f.toUpperCase());
      if (s.format === f) o.setAttribute('selected', '');
      fmt.append(o);
    }
    fmt.onchange = () => { s.format = fmt.value as AppState['format']; };
    out.append(el('label', { class: 'field' }, el('span', {}, S.export.format), fmt));
    const pose = el('input', { type: 'checkbox', 'data-act': 'pose' }) as HTMLInputElement;
    pose.checked = s.pose;
    pose.onchange = () => { s.pose = pose.checked; };
    out.append(el('label', { class: 'check' }, pose, el('span', {}, S.export.pose)));
    for (const a of presentArches(s)) {
      const b = el('button', { 'data-act': 'download', class: 'primary' }, S.export.download(S.arch[a]));
      b.disabled = !s.result?.[a];
      b.onclick = () => c.run(async () => save(c, s.pose ? await posed(c, { arch: a }) : s.result![a]!, `${S.arch[a]}_model`));
      out.append(b);
    }
    const n: Record<string, number> = {};
    (s.result?.dies ?? []).forEach((p) => {
      n[p.arch] = (n[p.arch] ?? 0) + 1;
      const label = S.export.dieName(S.arch[p.arch], n[p.arch]);
      const b = el('button', { 'data-act': 'download-die', class: 'primary' }, S.export.download(label));
      b.onclick = () => c.run(async () => save(c, s.pose ? await posed(c, { die: p }) : p.mesh, label));
      out.append(b);
    });
    if (s.result) {
      // everything on one Saturn 3 Ultra plate, in one file
      const all = el('button', { 'data-act': 'download-plate' }, S.export.plate);
      all.onclick = () => c.run(async () => {
        const items = [...presentArches(s).filter((a) => s.result![a]).map((a) => posed(c, { arch: a })), ...(s.result!.dies ?? []).map((d) => posed(c, { die: d }))];
        const { mesh, fits } = await c.backend.call('layoutPlate', await Promise.all(items), SATURN3_ULTRA);
        await save(c, mesh, S.export.plateName);
        c.setStatus(fits ? S.export.plateOk : S.export.plateTooBig);
      });
      out.append(all);
    }
    const cases = c.cases?.() ?? [];
    if (cases.length > 1) {
      // every patient's finished models on one plate
      const ready = cases.filter((k) => k.state.result);
      const every = el('button', { 'data-act': 'download-plate-all' }, S.export.plateAll(ready.length, cases.length)) as HTMLButtonElement;
      every.disabled = !ready.length;
      every.onclick = () => c.run(async () => {
        const items: Promise<IndexedMesh>[] = [];
        for (const k of ready) {
          const kc: Ctx = { ...c, state: k.state };
          const r = k.state.result!;
          items.push(...presentArches(k.state).filter((a) => r[a]).map((a) => posed(kc, { arch: a })), ...(r.dies ?? []).map((d) => posed(kc, { die: d })));
        }
        const { mesh, fits } = await c.backend.call('layoutPlate', await Promise.all(items), SATURN3_ULTRA);
        await save({ ...c, caseName: undefined }, mesh, S.export.plateAllName);
        c.setStatus(fits ? S.export.plateOk : S.export.plateTooBig);
      });
      out.append(every);
      const missing = cases.filter((k) => !k.state.result && k.state.files.length).map((k) => k.name);
      if (missing.length) out.append(el('p', { class: 'hint' }, S.export.notBuilt(missing)));
    }
    if (!s.result && s.error) out.append(el('p', { class: 'error' }, S.export.failed));
    return out;
  },
  canNext: () => false,
};

/** A model (base down, front toward +Y) or a removable die (post down), set on the plate and centred. */
async function posed(c: Ctx, what: { arch?: Arch; die?: { mesh: IndexedMesh; up: Vec3 } }): Promise<IndexedMesh> {
  if (what.die) return c.backend.call('printPose', what.die.mesh, what.die.up);
  const a = what.arch!, f = await frameOf(c, a);
  const up: Vec3 = a === 'lower' ? f.z : [-f.z[0], -f.z[1], -f.z[2]];
  return c.backend.call('printPose', c.state.result![a]!, up, f.y);
}

async function save(c: Ctx, m: IndexedMesh, base: string) {
  const s = c.state;
  const buf = s.format === 'stl' ? await c.backend.call('writeBinaryStl', m)
    : s.format === 'ply' ? await c.backend.call('writePly', m) : await c.backend.call('writeObj', m);
  const url = URL.createObjectURL(new Blob([buf]));
  const name = c.caseName ? `${c.caseName}_${base}` : base;
  const link = el('a', { href: url, download: `${name}.${s.format}` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const STEPS: Step[] = [load, occlusion, margin, base, exportStep];

function mergeMeshes(parts: IndexedMesh[]): IndexedMesh {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.positions.length; ni += p.indices.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let o = 0, oi = 0;
  for (const p of parts) {
    pos.set(p.positions, o);
    for (let k = 0; k < p.indices.length; k++) idx[oi + k] = p.indices[k] + o / 3;
    o += p.positions.length; oi += p.indices.length;
  }
  return { positions: pos, indices: idx };
}
