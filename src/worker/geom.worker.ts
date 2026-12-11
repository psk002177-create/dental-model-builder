/// <reference lib="webworker" />
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { getManifold } from '../geom/manifold';
import { handle, type Request } from './rpc';

const ready = getManifold(() => wasmUrl);

self.onmessage = async (ev: MessageEvent<Request>) => {
  await ready;
  const res = await handle(ev.data, (step, pct) => self.postMessage({ id: ev.data.id, progress: { step, pct } }));
  self.postMessage(res);
};
