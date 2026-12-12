import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';

const DIST = join(__dirname, '../../dist');
// strings that are URLs but never fetched (XML namespaces, links inside warning texts)
const NOT_FETCHED = [/^https?:\/\/www\.w3\.org\//, /^https?:\/\/threejs\.org\//, /^https?:\/\/github\.com\//, /^https?:\/\/rolldown\.rs\//, /^https?:\/\/vite\.dev\//, /^https:\/\/bit\.ly\/wb-/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
}

beforeAll(() => { execSync('npx vite build', { cwd: join(__dirname, '../..'), stdio: 'pipe' }); }, 120000);

it('build has no external urls', () => {
  const found: string[] = [];
  for (const f of files(DIST).filter((f) => /\.(html|js|css|webmanifest)$/.test(f))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/https?:\/\/[^\s"'`)<>\\]+/g)) {
      if (!NOT_FETCHED.some((r) => r.test(m[0]))) found.push(`${f.split('dist/')[1]}: ${m[0]}`);
    }
  }
  expect(found).toEqual([]);
});

it('wasm is bundled and precached for offline use', () => {
  const all = files(DIST);
  const wasm = all.find((f) => f.endsWith('.wasm'));
  expect(wasm).toBeTruthy();
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  expect(sw).toContain(wasm!.split('/').pop()!);
  expect(sw).toMatch(/geom\.worker-[\w-]+\.js/);
  expect(sw).toContain('index.html');
  const manifest = JSON.parse(readFileSync(join(DIST, 'manifest.webmanifest'), 'utf8'));
  expect(manifest.name).toBe('모델 빌더');
  expect(readFileSync(join(DIST, 'index.html'), 'utf8')).toContain('manifest.webmanifest');
});

it('page blocks the browser right-click menu even before scripts run, and shows its build', () => {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  expect(html).toMatch(/<body[^>]*oncontextmenu="return false"/);
  const js = files(DIST).filter((f) => /assets\/index-.*\.js$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('');
  expect(js).toContain('data-build');
});
