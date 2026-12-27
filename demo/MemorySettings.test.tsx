// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import MemorySettings from '../src/MemorySettings';
import { createIndexedDbMemoryStore, createMemoryStore, normalizeMemoryEntry, type MemoryKindDefinition } from '../src/memory';

let cleanup = () => {};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function setup(projectId: string | null = 'novel', kinds?: readonly MemoryKindDefinition[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const store = createMemoryStore([
    normalizeMemoryEntry({ id: 'g1', content: '偏好第三人称', kind: 'preference' }),
    normalizeMemoryEntry({ id: 'p1', content: '主角左手有疤', scope: 'project', projectId: 'novel', kind: 'setting' }),
    normalizeMemoryEntry({ id: 'p2', content: '别的作品设定', scope: 'project', projectId: 'other' })
  ]);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<MemorySettings store={store} projectId={projectId ?? undefined} kinds={kinds} english />));
  cleanup = () => { act(() => root.unmount()); container.remove(); };
  const click = async (name: string) => {
    const button = [...container.querySelectorAll('button')].find(item => item.textContent?.includes(name) || item.getAttribute('aria-label') === name);
    expect(button, name).toBeTruthy();
    await act(async () => button!.click());
  };
  const fill = async (field: Element, value: string) => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const byLabel = (text: string) => document.getElementById([...container.querySelectorAll('label')].find(item => item.textContent?.includes(text))!.htmlFor)!;
  return { container, store, click, fill, byLabel };
}

it('lists global and current project memories but hides other projects', async () => {
  const { container } = await setup();
  expect(container.textContent).toContain('偏好第三人称');
  expect(container.textContent).toContain('主角左手有疤');
  expect(container.textContent).not.toContain('别的作品设定');
});

it('manages only global memories without a project', async () => {
  const { container } = await setup(null);
  expect(container.textContent).toContain('偏好第三人称');
  expect(container.textContent).not.toContain('主角左手有疤');
});

it('creates, pins and deletes a memory through the store', async () => {
  const { container, store, click, fill, byLabel } = await setup();
  await click('New Memory');
  await fill(byLabel('Content'), '反派知晓身世');
  await fill(byLabel('Tags'), '反派, 身世');
  await click('Save');
  const created = (await store.list()).find(entry => entry.content === '反派知晓身世')!;
  expect(created).toMatchObject({ scope: 'project', projectId: 'novel', source: 'user', kind: 'fact', tags: ['反派', '身世'] });
  expect(container.textContent).toContain('反派知晓身世');
  await click('Pin');
  expect((await store.list()).some(entry => entry.pinned)).toBe(true);
  await click('Delete');
  await click('Confirm delete');
  expect((await store.list()).length).toBe(3);
});

it('offers general memory kinds for new memories', async () => {
  const { click, byLabel } = await setup();
  await click('New Memory');
  const kinds = [...byLabel('Kind').querySelectorAll('option')].map(option => option.value);
  expect(kinds).toContain('decision');
  expect(kinds).toContain('task');
  expect(kinds).not.toContain('foreshadowing');
});

it('uses host kind labels and keeps unconfigured kinds editable', async () => {
  const kinds = [{ id: 'character', label: { zh: '人物', en: 'Character' }, description: '人物档案' }];
  const { container, store, click, fill, byLabel } = await setup('novel', kinds);
  expect(container.textContent).toContain('preference');
  await click('Edit');
  expect((byLabel('Kind') as HTMLSelectElement).value).toBe('preference');
  await fill(byLabel('Content'), '更新偏好');
  await click('Save');
  expect((await store.list()).find(entry => entry.id === 'g1')?.kind).toBe('preference');
  await click('New Memory');
  expect(byLabel('Kind').textContent).toContain('Character');
  expect((byLabel('Kind') as HTMLSelectElement).value).toBe('character');
  await fill(byLabel('Content'), '新人物');
  await click('Save');
  expect((await store.list()).find(entry => entry.content === '新人物')?.kind).toBe('character');
});

it('persists custom kinds in IndexedDB', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = createIndexedDbMemoryStore('custom-memory-kinds');
  const entry = normalizeMemoryEntry({ content: '人物档案', kind: 'character' });
  await store.upsert(entry);
  expect((await createIndexedDbMemoryStore('custom-memory-kinds').list())[0].kind).toBe('character');
});

it('requires confirmation before clearing and keeps other projects untouched', async () => {
  const { store, click } = await setup();
  await click('Clear all memories');
  expect((await store.list()).length).toBe(3);
  await click('Confirm clear');
  expect((await store.list()).map(entry => entry.id)).toEqual(['p2']);
});

it('reports validation errors without writing', async () => {
  const { container, store, click } = await setup();
  await click('New Memory');
  await click('Save');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Memory content');
  expect((await store.list()).length).toBe(3);
});
