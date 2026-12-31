import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

await rm('dist/lib', { recursive: true, force: true });
for await (const css of new Bun.Glob('**/*.css').scan('src')) {
  const target = join('dist/lib', css);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join('src', css), target);
}
await mkdir('dist/generated', { recursive: true });
await copyFile('generated/sang-ai-utilities.css', 'dist/generated/sang-ai-utilities.css');
