import type { API, ApiName, Response } from '../worker/rpc';

type Fn<K extends ApiName> = (typeof API)[K];
export type ProgressFn = (step: string, pct: number) => void;

export interface Backend {
  call<K extends ApiName>(fn: K, ...args: Parameters<Fn<K>>): Promise<Awaited<ReturnType<Fn<K>>>>;
  onProgress: ProgressFn;
}

export class BackendError extends Error {
  constructor(message: string, readonly problems?: unknown) { super(message); }
}

function unwrap(res: Response) {
  if (!res.ok) throw new BackendError(res.error ?? '오류', res.problems);
  return res.result;
}

/** Runs geometry in a Web Worker so the screen never freezes. */
export class WorkerBackend implements Backend {
  private id = 0;
  private pending = new Map<number, (r: Response) => void>();
  onProgress: ProgressFn = () => {};
  constructor(private worker: Worker) {
    worker.onmessage = (ev) => {
      const d = ev.data;
      if (d.progress) { this.onProgress(d.progress.step, d.progress.pct); return; }
      this.pending.get(d.id)?.(d);
      this.pending.delete(d.id);
    };
  }
  call<K extends ApiName>(fn: K, ...args: Parameters<Fn<K>>) {
    const id = ++this.id;
    return new Promise<Awaited<ReturnType<Fn<K>>>>((resolve, reject) => {
      this.pending.set(id, (r) => { try { resolve(unwrap(r) as never); } catch (e) { reject(e); } });
      this.worker.postMessage({ id, fn, args });
    });
  }
}
