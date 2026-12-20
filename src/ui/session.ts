import type { IndexedMesh } from '../geom/mesh';
import { initialState, type AppState, type LoadedFile } from './state';

/** Key–value storage for the saved session (IndexedDB in the app, a Map in tests). */
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

export function memoryStore(): Store {
  const m = new Map<string, unknown>();
  return {
    get: async (k) => m.get(k),
    set: async (k, v) => { m.set(k, structuredClone(v)); },
    del: async (k) => { m.delete(k); },
  };
}

/** IndexedDB store; falls back to memory (nothing kept) where IndexedDB is missing. */
export function idbStore(name = 'dental-model-builder'): Store {
  if (typeof indexedDB === 'undefined') return memoryStore();
  const db = new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  const tx = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest) => {
    const d = await db;
    return new Promise<T>((ok, fail) => {
      const req = f(d.transaction('kv', mode).objectStore('kv'));
      req.onsuccess = () => ok(req.result as T);
      req.onerror = () => fail(req.error);
    });
  };
  return {
    get: (k) => tx('readonly', (s) => s.get(k)),
    set: async (k, v) => { await tx('readwrite', (s) => s.put(v, k)); },
    del: async (k) => { await tx('readwrite', (s) => s.delete(k)); },
  };
}

/** Meshes are stored once each under their own key; the session record refers to them by id. */
const meshId = new WeakMap<IndexedMesh, number>();
let nextId = Date.now();
const idOf = (m: IndexedMesh) => { let i = meshId.get(m); if (i === undefined) { i = nextId++; meshId.set(m, i); } return i; };

interface Saved {
  v: 1; step: number; savedAt: number; meshIds: number[];
  files: (Omit<LoadedFile, 'mesh' | 'parent'> & { mesh: number; parent: number })[];
  aligned: { lower: number | null; bite: number | null };
  rest: Partial<AppState>;
}

/** Fields kept as they are (everything that is not a mesh, a link between files, or derived on the fly). */
const PLAIN: (keyof AppState)[] = ['occlusionMode', 'occlusion', 'picks', 'alignMsg', 'frameBase', 'tilt', 'trim', 'height',
  'display', 'margins', 'ditch', 'label', 'hollow', 'format', 'pose'];

/** mesh ids already written, per store */
const written = new WeakMap<Store, Set<number>>();
const savedIn = (st: Store) => { let x = written.get(st); if (!x) { x = new Set(); written.set(st, x); } return x; };

/** Save the work (meshes only when new). Nothing loaded = the saved session is removed. */
export async function saveSession(store: Store, s: AppState, step: number, key = 'session', keep?: Set<number>) {
  if (!s.files.length) { await clearOne(store, key, keep); return; }
  const savedIds = savedIn(store);
  const meshes = new Map<number, IndexedMesh>();
  const ref = (m: IndexedMesh | null) => { if (!m) return null; const i = idOf(m); meshes.set(i, m); return i; };
  const files = s.files.map((f) => {
    const { mesh, parent, ...rest } = f;
    return { ...rest, mesh: ref(mesh)!, parent: parent ? s.files.indexOf(parent) : -1 };
  });
  const aligned = { lower: ref(s.aligned.lower), bite: ref(s.aligned.bite) };
  for (const [i, m] of meshes) if (!savedIds.has(i)) { await store.set(`mesh:${i}`, { positions: m.positions, indices: m.indices }); savedIds.add(i); }
  const rest: Partial<AppState> = {};
  for (const k of PLAIN) (rest as Record<string, unknown>)[k] = s[k];
  const old = (await store.get(key)) as Saved | undefined;
  const rec: Saved = { v: 1, step, savedAt: Date.now(), meshIds: [...meshes.keys()], files, aligned, rest: JSON.parse(JSON.stringify(rest, typed)) };
  await store.set(key, rec);
  for (const i of old?.meshIds ?? []) if (!meshes.has(i) && !keep?.has(i)) { await store.del(`mesh:${i}`); savedIds.delete(i); }
}

async function clearOne(store: Store, key: string, keep?: Set<number>) {
  const old = (await store.get(key)) as Saved | undefined;
  if (!old) return;
  await store.del(key);
  for (const i of old.meshIds) if (!keep?.has(i)) { await store.del(`mesh:${i}`); savedIn(store).delete(i); }
}

const caseKey = (i: number) => (i === 0 ? 'session' : `session:${i}`);
interface CasesMeta { n: number; cur: number; names: string[]; keys: string[] }

/** Remove all saved work. */
export async function clearSession(store: Store) {
  const meta = (await store.get('cases')) as CasesMeta | undefined;
  for (let i = 0; i < Math.max(1, meta?.n ?? 1); i++) await clearOne(store, caseKey(i));
  await store.del('cases');
}

/** Save every case (each under its own key) and which one is open. */
export async function saveCases(store: Store, cases: { name: string; key: string; state: AppState; step: number }[], cur: number) {
  const old = (await store.get('cases')) as CasesMeta | undefined;
  // meshes still used by some case are never deleted while another case's record is rewritten
  const keep = new Set<number>();
  for (const k of cases) for (const m of [...k.state.files.map((f) => f.mesh), k.state.aligned.lower, k.state.aligned.bite]) if (m) keep.add(idOf(m));
  for (let i = 0; i < cases.length; i++) await saveSession(store, cases[i].state, cases[i].step, caseKey(i), keep);
  for (let i = cases.length; i < (old?.n ?? 0); i++) await clearOne(store, caseKey(i), keep);
  await store.set('cases', { n: cases.length, cur, names: cases.map((k) => k.name), keys: cases.map((k) => k.key) } satisfies CasesMeta);
}

/** What was saved, for the "pick up where you left off" prompt. */
export async function peekSession(store: Store): Promise<{ files: string[]; step: number; savedAt: number } | null> {
  const meta = (await store.get('cases')) as CasesMeta | undefined;
  const files: string[] = [];
  let step = 0, savedAt = 0;
  for (let i = 0; i < (meta?.n ?? 1); i++) {
    const r = (await store.get(caseKey(i))) as Saved | undefined;
    if (r?.v !== 1 || !r.files.length) continue;
    files.push(...r.files.filter((f) => f.parent < 0).map((f) => f.name));
    if (i === (meta?.cur ?? 0)) step = r.step;
    savedAt = Math.max(savedAt, r.savedAt);
  }
  return files.length ? { files, step, savedAt } : null;
}

async function loadOne(store: Store, key: string): Promise<{ state: AppState; step: number } | null> {
  const r = (await store.get(key)) as Saved | undefined;
  if (!r || r.v !== 1) return null;
  const meshes = new Map<number, IndexedMesh>();
  for (const i of r.meshIds) {
    const m = (await store.get(`mesh:${i}`)) as IndexedMesh | undefined;
    if (!m) return null;
    meshes.set(i, m); meshId.set(m, i); savedIn(store).add(i);
  }
  const s = initialState();
  Object.assign(s, JSON.parse(JSON.stringify(r.rest), untyped));
  s.files = r.files.map((f) => ({ ...f, mesh: meshes.get(f.mesh)!, parent: undefined }) as LoadedFile);
  r.files.forEach((f, i) => { if (f.parent >= 0) s.files[i].parent = s.files[f.parent]; });
  s.aligned = { lower: r.aligned.lower === null ? null : meshes.get(r.aligned.lower)!, bite: r.aligned.bite === null ? null : meshes.get(r.aligned.bite)! };
  return { state: s, step: r.step };
}

/** The first saved case (older saves hold just one). */
export async function loadSession(store: Store) { return loadOne(store, 'session'); }

/** Every saved case and which one was open. */
export async function loadCases(store: Store): Promise<{ cases: { name: string; key: string; state: AppState; step: number }[]; cur: number } | null> {
  const meta = (await store.get('cases')) as CasesMeta | undefined;
  const out: { name: string; key: string; state: AppState; step: number }[] = [];
  let cur = 0;
  for (let i = 0; i < (meta?.n ?? 1); i++) {
    const r = await loadOne(store, caseKey(i));
    if (!r) continue;
    if (i === (meta?.cur ?? 0)) cur = out.length;
    out.push({ name: meta?.names[i] ?? '', key: meta?.keys[i] ?? '', state: r.state, step: r.step });
  }
  return out.length ? { cases: out, cur } : null;
}

// typed arrays inside trim lines / margins survive the JSON round trip
function typed(_k: string, v: unknown) {
  if (v instanceof Uint32Array) return { __u32: Array.from(v) };
  if (v instanceof Float32Array) return { __f32: Array.from(v) };
  return v;
}
function untyped(_k: string, v: unknown) {
  if (v && typeof v === 'object' && '__u32' in v) return Uint32Array.from((v as { __u32: number[] }).__u32);
  if (v && typeof v === 'object' && '__f32' in v) return Float32Array.from((v as { __f32: number[] }).__f32);
  return v;
}
