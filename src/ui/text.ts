import { bitmapContours } from '../geom/label';

const PX = 120; // font size used for tracing (a 3mm label → ~0.03mm per pixel)
const FONT = `bold ${PX}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;

/**
 * Outlines of `text` written with the system font, scaled so the ink is heightMm tall (mm, y up, starting at 0,0).
 * Uses the computer's own fonts, so Korean works offline. null when the text is empty or there is no canvas.
 */
export function textPolygons(text: string, heightMm: number): number[][][] | null {
  text = text.trim();
  if (!text || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.font = FONT;
  const w = Math.ceil(ctx.measureText(text).width) + 20, h = Math.ceil(PX * 1.6);
  cv.width = w; cv.height = h;
  ctx.font = FONT;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 10, h / 2);
  const img = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  let top = h, bottom = -1;
  for (let i = 0; i < w * h; i++) if (img[4 * i + 3] > 127) { mask[i] = 1; const r = Math.floor(i / w); top = Math.min(top, r); bottom = Math.max(bottom, r); }
  if (bottom < 0) return null;
  const s = heightMm / (bottom - top + 1);
  return bitmapContours(mask, w, h).map((p) => simplify(p, 0.6).map(([x, y]) => [x * s, (y - (h - bottom - 1)) * s]));
}

/** Douglas–Peucker on a closed loop. */
function simplify(loop: number[][], tol: number): number[][] {
  if (loop.length < 8) return loop;
  const keep = new Uint8Array(loop.length);
  const rec = (a: number, b: number) => {
    const [ax, ay] = loop[a], [bx, by] = loop[b];
    const L = Math.hypot(bx - ax, by - ay) || 1;
    let best = -1, bd = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - loop[i][1]) - (ax - loop[i][0]) * (by - ay)) / L;
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; rec(a, best); rec(best, b); }
  };
  const mid = loop.length >> 1;
  keep[0] = keep[mid] = 1;
  rec(0, mid); rec(mid, loop.length - 1);
  // closing segment back to the start
  keep[loop.length - 1] = 1;
  const out = loop.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : loop;
}
