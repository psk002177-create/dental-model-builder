import { handle, type ApiName, type API } from '../../src/worker/rpc';
import { getManifold } from '../../src/geom/manifold';
import { BackendError, type Backend, type ProgressFn } from '../../src/ui/backend';

type Fn<K extends ApiName> = (typeof API)[K];

/** Backend that runs the worker API on the test thread. */
export class InlineBackend implements Backend {
  private id = 0;
  onProgress: ProgressFn = () => {};
  async call<K extends ApiName>(fn: K, ...args: Parameters<Fn<K>>): Promise<Awaited<ReturnType<Fn<K>>>> {
    await getManifold();
    const r = await handle({ id: ++this.id, fn, args }, (s, p) => this.onProgress(s, p));
    if (!r.ok) throw new BackendError(r.error ?? '오류', r.problems);
    return r.result as Awaited<ReturnType<Fn<K>>>;
  }
}
