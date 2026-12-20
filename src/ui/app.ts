import type { Backend } from './backend';
import { initialState, type AppState } from './state';
import { S } from './strings.ko';
import { STEPS, attachDies, type Ctx } from './steps';
import { patientKey } from '../geom/roles';
import { NullViewport, type ViewportLike } from './viewport-types';
import { clearSession, loadCases, memoryStore, peekSession, saveCases, type Store } from './session';

/** viewport: an instance, or a factory given the 3D view element */
export interface AppDeps { backend: Backend; viewport?: ViewportLike | ((host: HTMLElement) => ViewportLike); store?: Store }

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

/** One patient's work: its own files, settings and step. */
export interface Case { name: string; key: string; state: AppState; step: number }

export function createApp(root: HTMLElement, deps: AppDeps) {
  const cases: Case[] = [{ name: '', key: '', state: initialState(), step: 0 }];
  let cur = 0;
  let state: AppState = cases[0].state;
  let step = 0;
  let busy: Promise<unknown> = Promise.resolve();

  root.innerHTML = '';
  const bar = el('nav', { class: 'steps' });
  const caseBar = el('div', { class: 'cases' });
  const view = el('div', { class: 'view' });
  const panel = el('aside', { class: 'panel' });
  const body = el('div', { class: 'panel-body' });
  const status = el('div', { class: 'status' });
  const prevBtn = el('button', { 'data-act': 'prev' }, S.prev);
  const nextBtn = el('button', { 'data-act': 'next', class: 'primary' }, S.next);
  panel.append(body, status, el('div', { class: 'nav' }, prevBtn, nextBtn));
  const layers = el('div', { class: 'layers' });
  view.append(layers);
  root.append(bar, caseBar, el('main', {}, view, panel));
  // right button rotates the view: the browser's own menu must never open inside the app
  root.addEventListener('contextmenu', (e) => {
    const t = e.target as Element | null;
    if (!t?.closest?.('input, textarea')) e.preventDefault();
  });
  const viewport = typeof deps.viewport === 'function' ? deps.viewport(view) : deps.viewport ?? new NullViewport();

  const ctx: Ctx = {
    get state() { return state; },
    get caseName() { return cases.length > 1 ? cases[cur].name || undefined : undefined; },
    cases: () => cases.map((k) => ({ name: k.name, state: k === cases[cur] ? state : k.state })),
    loadFiles: (files) => addFiles(files),
    backend: deps.backend, viewport,
    refresh: () => render(),
    run: (task) => {
      const p = busy.then(task).catch((e: Error & { problems?: unknown }) => {
        state.error = { message: e.message, problems: (e.problems as never) ?? [] };
      }).finally(render);
      busy = p;
      render();
      return p;
    },
    setStatus: (s) => { state.status = s; status.textContent = s; },
  };
  deps.backend.onProgress = (s, pct) => ctx.setStatus(`${S.export.building} ${pct}%`);

  function render() {
    bar.replaceChildren(...S.steps.map((t, i) => {
      const skipped = !!STEPS[i].skip?.(ctx);
      const tab = el('button', { 'data-step': String(i), 'data-n': String(i + 1), class: i === step ? 'on' : skipped ? 'skip' : i < step ? 'done' : '' }, t) as HTMLButtonElement;
      tab.disabled = skipped && i !== step;
      tab.onclick = () => void jump(i);
      return tab;
    }), el('span', { class: 'build', 'data-build': '' }, `버전 ${__BUILD__}`));
    renderCases();
    body.replaceChildren(STEPS[step].render(ctx));
    if (pending && step === 0 && !state.files.length) body.prepend(resumeBox(pending));
    scheduleSave();
    renderLayers();
    status.textContent = state.error ? state.error.message : state.status;
    status.className = state.error ? 'status error' : 'status';
    prevBtn.disabled = step === 0;
    nextBtn.disabled = step === STEPS.length - 1 || !STEPS[step].canNext(ctx);
  }

  /** Patient tabs (shown once there is more than one case). */
  function renderCases() {
    // a case whose files were all removed goes away (unless it is the only one or the one open)
    for (let i = cases.length - 1; i >= 0; i--) if (i !== cur && !cases[i].state.files.length && cases.length > 1) { cases.splice(i, 1); if (i < cur) cur--; }
    caseBar.hidden = cases.length < 2;
    caseBar.replaceChildren(el('span', { class: 'label' }, S.cases.label), ...cases.map((k, i) => {
      const b = el('button', { 'data-case': String(i), class: i === cur ? 'on' : '' }, k.name || S.cases.none, el('small', {}, ` ${(i === cur ? step : k.step) + 1}/${STEPS.length}`));
      b.onclick = () => void selectCase(i);
      return b;
    }));
  }

  async function selectCase(i: number) {
    await busy;
    if (i === cur || !cases[i]) return;
    STEPS[step].leave?.(ctx);
    cases[cur].step = step;
    cur = i; state = cases[i].state; step = cases[i].step;
    state.error = null; state.status = '';
    viewport.clearAll?.();
    render();
    if (STEPS[step].enter) await ctx.run(() => STEPS[step].enter!(ctx));
    viewport.fit();
    render();
  }

  /** Files are sorted into cases by the patient name in their file name; each case gets the files that are its own. */
  async function addFiles(files: { name: string; buffer: ArrayBuffer }[]) {
    const groups = new Map<string, typeof files>();
    for (const f of files) { const k = patientKey(f.name); groups.set(k, [...(groups.get(k) ?? []), f]); }
    const start = cur;
    let first: number | null = null;
    for (const [key, group] of groups) {
      let i = key ? cases.findIndex((k) => k.key === key) : -1;
      if (i < 0) {
        if (!key || !cases[cur].state.files.length && !cases[cur].key) i = cur;
        else { cases.push({ name: key, key, state: initialState(), step: 0 }); i = cases.length - 1; }
      }
      if (key && !cases[i].key) { cases[i].key = key; cases[i].name = key; }
      first ??= i;
      const keep = state;
      state = cases[i].state;
      try {
        await STEPS[0].addFiles!(ctx, group);
        // a file that is only a die (e.g. "구강 3.stl") has no case of its own: it goes with the case open before
        if (i !== start && state.files.length && state.files.every((f) => f.role === 'die')) {
          const moved = state.files.splice(0);
          cases.splice(i, 1);
          if (first === i) first = start;
          state = cases[start].state;
          state.files.push(...moved);
          await attachDies(ctx);
        }
      } finally { state = keep; }
    }
    if (first !== null && first !== cur) {
      cases[cur].step = step; cur = first; state = cases[cur].state; step = cases[cur].step;
      viewport.clearAll?.();
    }
    if (STEPS[step].enter) await STEPS[step].enter!(ctx);
    viewport.fit();
  }

  /** top-left list of loaded scans: a checkbox shows/hides each, a slider fades it out to the right */
  function renderLayers() {
    const rows = state.files.map((f, i) => {
      const id = f.role === 'upper' || f.role === 'lower' || f.role === 'bite' ? f.role : f.role === 'die' ? `die-${i}` : `file-${i}`;
      const arch = f.parent?.role ?? f.attach;
      const label = f.role === 'die' ? (arch === 'upper' || arch === 'lower' ? `${S.load.role.die} · ${S.load.role[arch]}` : S.load.role.die)
        : f.role ? `${S.load.role[f.role]} · ${f.name}` : f.name;
      const d = (state.display[id] ??= { on: true, fade: 0 });
      const box = el('input', { type: 'checkbox' }) as HTMLInputElement;
      box.checked = d.on;
      box.onchange = () => { d.on = box.checked; viewport.setDisplay(id, d); };
      const fade = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(d.fade), title: S.layers.fade }) as HTMLInputElement;
      fade.oninput = () => { d.fade = +fade.value; viewport.setDisplay(id, d); };
      return el('div', { 'data-layer': id, class: 'layer' }, el('label', { title: f.name }, box, el('span', {}, label)), fade);
    });
    layers.replaceChildren(...rows);
    layers.hidden = !rows.length;
  }

  // ---- saved work: kept as it goes, offered again when the page is opened ----
  const store = deps.store ?? memoryStore();
  let pending: { files: string[]; step: number; savedAt: number } | null = null;
  let ready: Promise<unknown> = peekSession(store).then((p) => { pending = p; render(); }).catch(() => {});
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<unknown> = Promise.resolve();
  function scheduleSave() {
    if (pending) return; // the saved work is not overwritten before the user has chosen
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; void saveNow(); }, 800);
  }
  function saveNow() {
    saving = saving.then(() => busy).then(() => {
      if (pending) return undefined;
      cases[cur].step = step;
      return saveCases(store, cases, cur);
    }).catch(() => {});
    return saving;
  }
  function resumeBox(p: { files: string[]; step: number; savedAt: number }) {
    const when = new Date(p.savedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const go = el('button', { 'data-act': 'resume', class: 'primary' }, S.session.resume);
    go.onclick = () => { ready = ctx.run(async () => {
      const r = await loadCases(store);
      pending = null;
      if (!r) return;
      cases.splice(0, cases.length, ...r.cases);
      cur = Math.min(r.cur, cases.length - 1);
      state = cases[cur].state; step = 0;
      state.result = null; state.error = null;
      viewport.fit();
    }).then(() => goto(Math.min(STEPS.length - 1, cases[cur].step))).then(() => viewport.fit()); };
    const no = el('button', { 'data-act': 'discard' }, S.session.discard);
    no.onclick = () => { pending = null; saving = saving.then(() => clearSession(store)); render(); };
    return el('div', { class: 'resume' }, el('b', {}, S.session.title), el('p', {}, S.session.what(p.files, when, S.steps[p.step] ?? '')), el('div', { class: 'row' }, go, no));
  }

  async function goto(i: number) {
    await busy;
    STEPS[step].leave?.(ctx);
    step = i;
    state.error = null;
    state.status = '';
    render();
    if (STEPS[step].enter) await ctx.run(() => STEPS[step].enter!(ctx));
    render();
  }

  /** Top-bar jump: back goes straight there; forward walks each step (so each one computes its defaults) and stops where a step can't continue. */
  async function jump(i: number) {
    await busy;
    if (i <= step) { if (i !== step) await goto(i); return; }
    while (step < i && STEPS[step].canNext(ctx) && !state.error) await goto(neighbour(1));
    await bringOthers();
  }

  /** Going forward: every other case that is behind walks along to the same step, stopping where it can't continue. */
  async function forward() {
    await goto(neighbour(1));
    await bringOthers();
  }
  async function bringOthers() {
    await busy;
    const target = step;
    const behind = cases.map((k, i) => i).filter((i) => i !== cur && cases[i].step < target && cases[i].state.files.length);
    if (!behind.length) return;
    const home = { cur, state, step };
    await ctx.run(async () => {
      try {
        for (const i of behind) {
          cur = i; state = cases[i].state; step = cases[i].step;
          state.error = null;
          viewport.clearAll?.();
          home.state.status = `${S.cases.catchUp(cases[i].name)}`;
          status.textContent = home.state.status;
          try {
            if (STEPS[step].enter) await STEPS[step].enter!(ctx);
            while (step < target && neighbour(1) <= target && STEPS[step].canNext(ctx) && !state.error) {
              STEPS[step].leave?.(ctx);
              step = neighbour(1);
              if (STEPS[step].enter) await STEPS[step].enter!(ctx);
            }
            STEPS[step].leave?.(ctx);
          } catch (e) {
            state.error = { message: (e as Error).message, problems: [] };
          }
          cases[i].step = step;
        }
      } finally {
        cur = home.cur; state = home.state; step = home.step;
        state.status = '';
        viewport.clearAll?.();
      }
      if (STEPS[step].enter) await STEPS[step].enter!(ctx);
    });
  }

  /** The next / previous step, passing over steps that do not apply (e.g. occlusion with one arch or when skipped). */
  function neighbour(dir: 1 | -1) {
    let i = step + dir;
    while (i > 0 && i < STEPS.length - 1 && STEPS[i].skip?.(ctx)) i += dir;
    return Math.max(0, Math.min(STEPS.length - 1, i));
  }

  // the browser's back button (or a mouse back button) goes to the previous step instead of leaving the page
  if (typeof history !== 'undefined') {
    history.pushState({ app: 1 }, '');
    window.addEventListener('popstate', () => {
      history.pushState({ app: 1 }, '');
      if (step > 0) void goto(neighbour(-1));
    });
  }
  // closing or reloading the page with work loaded asks first
  window.addEventListener('beforeunload', (e) => {
    if (!state.files.length) return;
    e.preventDefault();
    e.returnValue = '';
  });

  prevBtn.onclick = () => goto(neighbour(-1));
  nextBtn.onclick = () => forward();
  view.dataset.viewport = '1';
  render();

  return {
    get step() { return step; },
    get state() { return state; },
    viewEl: view,
    next: () => forward(),
    prev: () => goto(neighbour(-1)),
    addFiles: (files: { name: string; buffer: ArrayBuffer }[]) => ctx.run(() => addFiles(files)),
    get cases() { return cases.map((k, i) => ({ name: k.name, step: i === cur ? step : k.step })); },
    selectCase,
    whenIdle: () => busy,
    whenReady: async () => { await ready; await busy; },
    flushSave: async () => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } await saveNow(); },
  };
}
