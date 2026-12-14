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
export async function saveSession(store: Store, s: AppState, step: number) {
  if (!s.files.length) { await clearSession(store); return; }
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
  const old = (await store.get('session')) as Saved | undefined;
  const rec: Saved = { v: 1, step, savedAt: Date.now(), meshIds: [...meshes.keys()], files, aligned, rest: JSON.parse(JSON.stringify(rest, typed)) };
  await store.set('session', rec);
  for (const i of old?.meshIds ?? []) if (!meshes.has(i)) { await store.del(`mesh:${i}`); savedIds.delete(i); }
}

export async function clearSession(store: Store) {
  const old = (await store.get('session')) as Saved | undefined;
  if (!old) return;
  await store.del('session');
  for (const i of old.meshIds) { await store.del(`mesh:${i}`); savedIn(store).delete(i); }
}

/** What was saved, for the "pick up where you left off" prompt. */
export async function peekSession(store: Store): Promise<{ files: string[]; step: number; savedAt: number } | null> {
  const r = (await store.get('session')) as Saved | undefined;
  return r?.v === 1 && r.files.length ? { files: r.files.filter((f) => f.parent < 0).map((f) => f.name), step: r.step, savedAt: r.savedAt } : null;
}

export async function loadSession(store: Store): Promise<{ state: AppState; step: number } | null> {
  const r = (await store.get('session')) as Saved | undefined;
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
