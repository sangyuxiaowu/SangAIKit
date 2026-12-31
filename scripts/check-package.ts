import { $ } from 'bun';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [typescript = '7', vite = '8', lucide = '1'] = process.argv.slice(2);
const host = await mkdtemp(join(tmpdir(), 'sang-ai-consumer-'));
try {
  const pack = await $`npm pack --silent --pack-destination ${host}`.text();
  const tarball = pack.trim().split(/\r?\n/).at(-1)!;
  const run = $.cwd(host);
  await Bun.write(join(host, 'package.json'), '{"private":true,"type":"module"}');
  await run`npm install --no-audit --no-fund ${'./' + tarball} react@19 react-dom@19 openai@7 @types/react@19 @types/react-dom@19 typescript@${typescript} vite@${vite} lucide-react@${lucide}`;
  const installed = join(host, 'node_modules/sang-ai-kit');
  assert(!(await readdir(installed)).includes('src'), 'Source tree shipped in tarball');
  const { exports } = await Bun.file(join(installed, 'package.json')).json() as { exports: Record<string, string> };
  for (const target of Object.values(exports).filter(path => !path.includes('*'))) {
    assert(await Bun.file(join(installed, target)).exists(), `Missing export ${target}`);
    if (target.endsWith('.js')) {
      assert(await Bun.file(join(installed, target.replace(/\.js$/, '.d.ts'))).exists(), `Missing declarations for ${target}`);
    }
  }
  await copyFile('scripts/consumer.ts', join(host, 'main.ts'));
  await Bun.write(join(host, 'index.html'), '<script type="module" src="./main.ts"></script>');
  await run`npm exec -- tsc --noEmit --strict --noUnusedLocals --noUnusedParameters --module esnext --moduleResolution bundler --target es2022 --types vite/client main.ts`;
  await run`npm exec -- vite build`;
  const assets = await readdir(join(host, 'dist/assets'));
  for (const worker of ['inference.worker-', 'colorMatting.worker-']) {
    assert(assets.some(name => name.startsWith(worker) && name.endsWith('.js')), `Missing ${worker} asset`);
  }
  const css = (await Promise.all(assets.filter(name => name.endsWith('.css')).map(name =>
    readFile(join(host, 'dist/assets', name), 'utf8')))).join('');
  for (const selector of ['.sang-ai-settings', '.cai-chat', '.rounded-2xl']) {
    assert(css.includes(selector), `Missing packaged styles: ${selector}`);
  }
} finally {
  await rm(host, { recursive: true, force: true });
}
