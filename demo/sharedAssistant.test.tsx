// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { AiAssistant, AiSettings, DEFAULT_SETTINGS, createBrowserAiStore, createEndpoint, createIndexedDbImageStore, createModel, normalizeConfig, resolveSelection, useAssistant, useResolvedTheme, type AiConfig, type AssistantController, type AssistantRunner, type AssistantSnapshot, type AssistantStorage } from '../src';
import type { SpeechRecognitionLike, SpeechRecognitionResultEventLike } from '../src/speechRecognition';

afterEach(() => vi.unstubAllGlobals());

it('disables the built-in message queue by default', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  let release: () => void;
  const runner: AssistantRunner = async () => { await new Promise<void>(resolve => { release = resolve; }); };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('ignored'); });
    expect(assistant!.messageQueueEnabled).toBe(false);
    expect(assistant!.queuedMessages).toEqual([]);
    await act(async () => { release!(); await running!; });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', '']);
  } finally { await act(async () => root.unmount()); }
});

it('finishes already queued messages after the queue is disabled', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  let release: () => void;
  const runner: AssistantRunner = async (entries, events) => {
    if (entries.length === 1) await new Promise<void>(resolve => { release = resolve; });
    events.onText('answer');
  };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness({ enabled }: { enabled: boolean }) { assistant = useAssistant(runner, storage, { messageQueue: enabled }); return null; }
  try {
    await act(async () => { root.render(<Harness enabled />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); root.render(<Harness enabled={false} />); });
    expect(assistant!.messageQueueEnabled).toBe(false);
    await act(async () => { release!(); await running!; });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'answer', 'queued', 'answer']);
    expect(assistant!.queuedMessages).toEqual([]);
  } finally { await act(async () => root.unmount()); }
});

it('queues messages in order and sends them together after the current run', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  let release: (() => void) | undefined;
  const runner: AssistantRunner = async (entries, events) => {
    if (entries.length === 1) await new Promise<void>(resolve => { release = resolve; });
    events.onText('answer');
  };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage, { messageQueue: true }); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('one'); await assistant!.send('remove'); await assistant!.send('two'); });
    expect(assistant!.queuedMessages?.map(item => item.prompt)).toEqual(['one', 'remove', 'two']);
    await act(async () => { assistant!.removeQueuedMessage?.(assistant!.queuedMessages![1].id); });
    await act(async () => { release!(); await running!; });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'answer', 'one\ntwo', 'answer']);
    expect(assistant!.queuedMessages).toEqual([]);
  } finally { await act(async () => root.unmount()); }
});

it('persists sessions, streams tool activity, and regenerates a tool reply on request', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const saved: { current: AssistantSnapshot | null } = { current: null };
  const storage: AssistantStorage = { load: async () => saved.current, save: async snapshot => { saved.current = snapshot; } };
  const runner: AssistantRunner = async (_messages, events) => {
    events.onTool({ id: 'tool', name: 'read', arguments: '{}', status: 'running' });
    events.onTool({ id: 'tool', name: 'read', arguments: '{}', status: 'success', result: 'ok' });
    events.onReasoning('reason');
    events.onText('answer');
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    expect(assistant!.loading).toBe(false);
    await act(async () => { await assistant!.send('question'); });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['question', 'answer']);
    expect(assistant!.entries[1].activity?.find(item => item.type === 'reasoning')).toMatchObject({ text: 'reason' });
    expect(assistant!.entries[1].tools?.[0].status).toBe('success');
    expect(assistant!.entries[1].activity?.map(item => item.type)).toEqual(['tool', 'reasoning', 'text']);
    expect(assistant!.canRegenerate).toBe(true);
    await act(async () => { await assistant!.regenerate(); });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['question', 'answer']);
    expect(assistant!.entries[1].tools?.[0].status).toBe('success');
    await expect(assistant!.send('image', [{ image: { id: 'img', name: 'image.png', type: 'image/png', size: 1 }, blob: new Blob() }])).rejects.toThrow('Image storage is unavailable');
    const first = assistant!.activeSessionId;
    await act(async () => { await assistant!.newSession(); });
    expect(assistant!.sessions).toHaveLength(2);
    await act(async () => { await assistant!.selectSession(first!); });
    expect(assistant!.entries[1].content).toBe('answer');
    await act(async () => { await Promise.resolve(); });
    expect(saved.current).toMatchObject({ activeSessionId: first });
  } finally { await act(async () => root.unmount()); }
});

it('does not send an old request into a newly selected store', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const first: AssistantStorage = { load: async () => null, save: vi.fn(async () => {}) };
  const secondSnapshot: AssistantSnapshot = { activeSessionId: 'new', sessions: [{ id: 'new', title: 'Other', updatedAt: 1, entries: [], requests: [] }] };
  const second: AssistantStorage = { load: async () => secondSnapshot, save: vi.fn(async () => {}) };
  let release: (() => void) | undefined;
  const runner: AssistantRunner = async (_messages, events) => { await new Promise<void>(resolve => { release = resolve; }); events.onText('stale'); };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness({ storage }: { storage: AssistantStorage }) { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness storage={first} />); });
    await act(async () => { void assistant!.send('old'); });
    expect(assistant!.busy).toBe(true);
    await act(async () => { root.render(<Harness storage={second} />); });
    expect(assistant!.busy).toBe(false);
    await act(async () => { release!(); });
    expect(assistant!.entries).toEqual([]);
    expect(second.save).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it('marks running tools from a restored session as interrupted', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const saved: AssistantSnapshot = { activeSessionId: 'session', sessions: [{ id: 'session', title: 'Test', updatedAt: 1, requests: [], entries: [
    { id: 'reply', role: 'assistant', content: '', tools: [{ id: 'tool', name: 'work', arguments: '{}', status: 'running' }] }
  ] }] };
  const storage: AssistantStorage = { load: async () => saved, save: vi.fn(async () => {}) };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(async () => {}, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    expect(assistant!.entries[0].tools?.[0]).toMatchObject({ status: 'error', result: 'The previous operation was interrupted.' });
    expect(storage.save).toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

it('allows a generic host to save settings without unrelated capability tabs', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const endpoint = createEndpoint('openai');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: 'Original' };
  const onSave = vi.fn(async () => {});
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<AiSettings config={config} onSave={onSave} onBack={() => {}} english={false}
      store={{ loadConfig: async () => config }} onKeyChanged={async () => {}} createEndpoint={createEndpoint} createModel={createModel}
      normalizeConfig={normalizeConfig} resolveSelection={resolveSelection} defaults={DEFAULT_SETTINGS} features={{ backgroundRemoval: false }} showTurnLimits={false} supportsVision={false} />); });
    expect(host.querySelector('#ai-settings-tab-images')).toBeNull();
    expect(host.querySelector('#ai-settings-tab-removal')).toBeNull();
    expect(host.querySelector('#ai-settings-tab-skills')).toBeNull();
    expect(host.querySelector('#ai-settings-tab-other')).toBeNull();
    expect(host.querySelector('button[role="switch"][aria-label="Vision"]')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('#ai-settings-tab-prompt')!.click(); });
    const textarea = host.querySelector<HTMLTextAreaElement>('[role="tabpanel"] textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Updated');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ systemPrompt: 'Updated' }));
  } finally {
    await act(async () => root.unmount());
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('stores and deletes images without affecting other sessions', async () => {
  const store = createIndexedDbImageStore(`shared-images-${crypto.randomUUID()}`);
  const image = new NodeBlob(['image'], { type: 'image/png' }) as unknown as Blob;
  await store.saveImage('first', 'one', image);
  await store.saveImage('first', 'two', image);
  await store.saveImage('second', 'one', image);
  expect((await store.loadImage('first', 'one'))?.size).toBe(image.size);
  await store.deleteImages([{ sessionId: 'first', imageId: 'one' }]);
  expect(await store.loadImage('first', 'one')).toBeNull();
  await store.deleteSessionImages('first');
  expect(await store.loadImage('first', 'two')).toBeNull();
  expect((await store.loadImage('second', 'one'))?.size).toBe(image.size);
});

it('stores attachments and generated images with their session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const images = createIndexedDbImageStore(`shared-chat-images-${crypto.randomUUID()}`);
  const storage: AssistantStorage = { load: async () => null, save: async () => {}, images };
  const runner: AssistantRunner = async (entries, events) => {
    const blob = await events.loadImage(entries[0].images![0].id);
    expect(blob?.size).toBe(5);
    const generated = await events.saveImage(blob!, 'generated.png');
    events.onTool({ id: 'tool', name: 'generate_image', arguments: '{}', status: 'success', image: generated });
    events.onHistory([{ role: 'user', content: [{ type: 'input_image', image_url: 'attachment://upload' }] },
      { type: 'function_call_output', output: [{ type: 'input_image', image_url: `attachment://${generated.id}` }] }]);
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    const blob = new NodeBlob(['image'], { type: 'image/png' }) as unknown as Blob;
    await act(async () => { await assistant!.send('image', [{ image: { id: 'upload', name: 'upload.png', type: 'image/png', size: 5 }, blob }]); });
    expect(assistant!.entries[0].images?.[0].id).toBe('upload');
    expect(assistant!.entries[1].images?.[0].name).toBe('generated.png');
    expect(assistant!.entries[1].tools?.[0].image?.id).toBe(assistant!.entries[1].images?.[0].id);
    expect(assistant!.canRegenerate).toBe(true);
    const sessionId = assistant!.activeSessionId!;
    const generatedId = assistant!.entries[1].images![0].id;
    expect((await images.loadImage(sessionId, 'upload'))?.size).toBe(5);
    await act(async () => { expect(await assistant!.deleteImages!([{ sessionId, imageId: generatedId }])).toBe(true); });
    expect(await images.loadImage(sessionId, generatedId)).toBeNull();
    expect(assistant!.entries[1].tools?.[0].image).toBeUndefined();
    expect(JSON.stringify(assistant!.sessions[0].responseItems)).toContain('[Chat image deleted by user]');
    expect(JSON.stringify(assistant!.sessions[0].responseItems)).not.toContain(`attachment://${generatedId}`);
    await act(async () => { await assistant!.regenerate(); });
    expect(assistant!.entries[0].images?.[0].id).toBe('upload');
    expect((await images.loadImage(sessionId, 'upload'))?.size).toBe(5);
    expect(assistant!.entries[1].images?.[0].name).toBe('generated.png');
    const archivedId = assistant!.entries[1].images![0].id;
    await act(async () => { await assistant!.regenerate(); });
    expect(assistant!.sessions[0].galleryEntries?.[0].images?.[0].id).toBe(archivedId);
    expect(assistant!.sessions[0].galleryEntries?.[0].tools?.[0].image?.id).toBe(archivedId);
    expect((await images.loadImage(sessionId, archivedId))?.size).toBe(5);
    await act(async () => { expect(await assistant!.deleteImages!([{ sessionId, imageId: archivedId }])).toBe(true); });
    expect(await images.loadImage(sessionId, archivedId)).toBeNull();
    expect(assistant!.sessions[0].galleryEntries).toEqual([]);
    await act(async () => { await assistant!.deleteSession(sessionId); });
    expect(await images.loadImage(sessionId, 'upload')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('does not call the model when saving the new turn fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const images = createIndexedDbImageStore(`failed-save-images-${crypto.randomUUID()}`);
  const storage: AssistantStorage = { load: async () => null, save: async () => { throw new Error('Storage full'); }, images };
  const runner = vi.fn(async () => {});
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    const sessionId = assistant!.activeSessionId!;
    const blob = new NodeBlob(['image'], { type: 'image/png' }) as unknown as Blob;
    await act(async () => { await expect(assistant!.send('image', [{ image: { id: 'failed-upload', name: 'upload.png', type: 'image/png', size: 5 }, blob }])).rejects.toThrow('Storage full'); });
    expect(runner).not.toHaveBeenCalled();
    expect(assistant!.entries).toEqual([]);
    expect(await images.loadImage(sessionId, 'failed-upload')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('encrypts credentials and preserves them when rotating the browser key', async () => {
  const endpoint = createEndpoint('openai');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  const databaseName = `browser-ai-${crypto.randomUUID()}`;
  const store = createBrowserAiStore({ databaseName, defaultConfig: () => config, normalizeConfig });
  expect(await store.encryption.status()).toBe('missing');
  const withSecret = { ...config, endpoints: [{ ...endpoint, apiKey: 'secret-value' }] };
  await expect(store.saveConfig(withSecret)).rejects.toThrow('Create or import');
  const initial = await store.encryption.generate('create');
  initial.fill(0);
  await store.saveConfig(withSecret);
  expect((await store.loadConfig()).endpoints[0].apiKey).toBe('secret-value');
  const reopened = createBrowserAiStore({ databaseName, defaultConfig: () => config, normalizeConfig });
  expect((await reopened.loadConfig()).endpoints[0].apiKey).toBe('secret-value');
  const database = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(databaseName); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const storedConfig = await new Promise<AiConfig>((resolve, reject) => { const request = database.transaction('settings').objectStore('settings').get('config'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  database.close();
  expect(storedConfig.endpoints[0].apiKey).toBe('');
  const replacement = await store.encryption.generate('rotate');
  replacement.fill(0);
  expect((await store.loadConfig()).endpoints[0].apiKey).toBe('secret-value');
  expect(await store.encryption.status()).toBe('ready');
});

it('persists legacy and configured quick snippets in the browser store', async () => {
  const endpoint = createEndpoint('openai');
  const config: AiConfig = {
    endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '',
    quickSnippets: ['Legacy', { label: 'Short', text: 'First line\nSecond line', sendImmediately: true }, { label: 'Default' }]
  };
  const databaseName = `quick-snippets-${crypto.randomUUID()}`;
  const store = createBrowserAiStore({ databaseName, defaultConfig: () => config, normalizeConfig });
  await store.saveConfig(config);
  const reopened = createBrowserAiStore({ databaseName, defaultConfig: () => ({ ...config, quickSnippets: [] }), normalizeConfig });
  expect((await reopened.loadConfig()).quickSnippets).toEqual(config.quickSnippets);
});

it('follows changes to the system color scheme', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let change: ((event: { matches: boolean }) => void) | undefined;
  const remove = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: (_type: string, callback: typeof change) => { change = callback; }, removeEventListener: remove }));
  const host = document.createElement('div');
  const root = createRoot(host);
  function Harness() { return <span>{useResolvedTheme('system')}</span>; }
  try {
    await act(async () => { root.render(<Harness />); });
    expect(host.textContent).toBe('light');
    await act(async () => { change!({ matches: true }); });
    expect(host.textContent).toBe('dark');
  } finally { await act(async () => root.unmount()); }
  expect(remove).toHaveBeenCalled();
});

it('uses host features without saving them and permits zero limits', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const endpoint = createEndpoint('openai');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: 'Original', maxToolRounds: 24, maxImageFailures: 3 };
  const onSave = vi.fn(async (_value: AiConfig) => {});
  const renderFonts = vi.fn(() => null);
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (fontManagement: boolean, onlineFonts: boolean) => root.render(<AiSettings config={config} onSave={onSave} onBack={() => {}} english={false}
    features={{ imageGeneration: false, skills: false, quickSnippets: false, fontManagement, onlineFonts }}
    store={{ loadConfig: async () => config }} onKeyChanged={async () => {}} createEndpoint={createEndpoint} createModel={createModel}
    normalizeConfig={normalizeConfig} resolveSelection={resolveSelection} defaults={DEFAULT_SETTINGS} initialSecurity
    renderImageModels={() => null} renderSkills={() => null} renderFonts={renderFonts} />);
  try {
    await act(async () => { render(false, true); });
    expect(host.querySelector('[id^="ai-feature-"]')).toBeNull();
    expect(renderFonts).not.toHaveBeenCalled();
    expect(host.querySelector('#ai-settings-tab-images')).toBeNull();
    expect(host.querySelector('#ai-settings-tab-skills')).toBeNull();
    expect(host.querySelector('#ai-settings-tab-snippets')).toBeNull();
    await act(async () => { render(true, false); });
    expect(renderFonts).toHaveBeenLastCalledWith([], expect.any(Function), false, { localFonts: true, onlineFonts: false });
    for (const id of ['ai-max-tool-rounds', 'ai-max-image-failures']) {
      const field = host.querySelector<HTMLInputElement>(`#${id}`)!;
      expect(field.min).toBe('0');
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '0'); field.dispatchEvent(new Event('input', { bubbles: true })); });
    }
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ maxToolRounds: 0, maxImageFailures: 0 }));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('features');
  } finally {
    await act(async () => root.unmount());
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('allows a host without frontend credentials and displays host send errors', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const send = vi.fn<AssistantController['send']>(async () => {});
  const controller: AssistantController = {
    entries: [], sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null, canRegenerate: false,
    send, stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const enter = async (value: string) => {
    await act(async () => {
      const textarea = host.querySelector('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  };
  try {
    await act(async () => root.render(<AiAssistant
      assistant={controller} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask a question"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null}
    />));
    await enter('Hello');
    await submit();
    expect(send).toHaveBeenCalledWith('Hello', []);
    send.mockRejectedValueOnce(new Error('Host authorization required'));
    await enter('Preserve this draft');
    await submit();
    expect(host.querySelector('textarea')?.value).toBe('Preserve this draft');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Host authorization required');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('does not show speech input when the browser API is unavailable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('SpeechRecognition', undefined);
  vi.stubGlobal('webkitSpeechRecognition', undefined);
  const controller: AssistantController = {
    entries: [], sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send: vi.fn(async () => {}), stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AiAssistant
      assistant={controller} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null}
    />));
    expect(host.querySelector('[aria-label="Voice input"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('shows supported speech input by default and inserts the final transcript', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let recognition: FakeSpeechRecognition | undefined;
  class FakeSpeechRecognition implements SpeechRecognitionLike {
    continuous = false;
    interimResults = false;
    lang = '';
    onresult: SpeechRecognitionLike['onresult'] = null;
    onerror: SpeechRecognitionLike['onerror'] = null;
    onend: SpeechRecognitionLike['onend'] = null;
    start = vi.fn();
    stop = vi.fn(() => this.onend?.());
    abort = vi.fn();
    constructor() { recognition = this; }
  }
  vi.stubGlobal('webkitSpeechRecognition', FakeSpeechRecognition);
  const controller: AssistantController = {
    entries: [], sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send: vi.fn(async () => {}), stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AiAssistant
      assistant={controller} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null}
    />));
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Voice input"]')!;
    expect(button).toBeTruthy();
    expect(button.nextElementSibling).toBe(host.querySelector('button[title="Send message (Ctrl+Enter)"]'));
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    await act(async () => button.click());
    expect(recognition).toMatchObject({ continuous: true, interimResults: true, lang: 'en-US' });
    expect(recognition?.start).toHaveBeenCalledOnce();
    expect(host.querySelector('.cf-ai-composer-box')?.classList.contains('is-listening')).toBe(true);
    expect(host.querySelector('[role="status"].cf-ai-speech-status')?.textContent).toContain('Listening for speech');
    const results: SpeechRecognitionResultEventLike['results'] = [
      { isFinal: true, length: 1, 0: { transcript: 'Captured words' } }
    ];
    await act(async () => {
      recognition?.onresult?.({ resultIndex: 0, results });
      host.querySelector<HTMLButtonElement>('[aria-label="Stop voice input"]')!.click();
    });
    expect(host.querySelector('textarea')?.value).toBe('Captured words');
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    expect(host.querySelector('.cf-ai-composer-box')?.classList.contains('is-listening')).toBe(false);
    vi.useFakeTimers();
    const textarea = host.querySelector('textarea')!;
    const previousRecognition = recognition;
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(599);
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(1);
    });
    expect(recognition).toBe(previousRecognition);
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 10 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 20 }));
      vi.advanceTimersByTime(600);
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    });
    expect(recognition).toBe(previousRecognition);
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(600);
    });
    const heldRecognition = recognition!;
    expect(heldRecognition).not.toBe(previousRecognition);
    expect(heldRecognition.start).toHaveBeenCalledOnce();
    expect(host.querySelector('.cf-ai-speech-status')?.textContent).toContain('Listening for speech');
    await act(async () => {
      heldRecognition.onresult?.({ resultIndex: 0, results });
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    });
    expect(heldRecognition.stop).toHaveBeenCalledOnce();
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    expect(textarea.value).toBe('Captured wordsCaptured words');
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
      vi.advanceTimersByTime(600);
    });
    expect(recognition).toBe(heldRecognition);
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(600);
    });
    const blurredRecognition = recognition!;
    await act(async () => window.dispatchEvent(new Event('blur')));
    expect(blurredRecognition.stop).toHaveBeenCalledOnce();
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Voice input"]')!.click());
    const failedRecognition = recognition!;
    await act(async () => {
      failedRecognition.onresult?.({ resultIndex: 0, results });
      failedRecognition.onerror?.({ error: 'network' });
      failedRecognition.onend?.();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Speech recognition failed: network');
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(600);
    });
    const disabledRecognition = recognition!;
    await act(async () => root.render(<AiAssistant
      assistant={controller} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]} features={{ speechRecognition: false }}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null}
    />));
    expect(host.querySelector('[aria-label="Voice input"]')).toBeNull();
    expect(disabledRecognition.abort).toHaveBeenCalledOnce();
    expect(host.querySelector('.cf-ai-speech-status')).toBeNull();
    await act(async () => {
      textarea.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(600);
    });
    expect(recognition).toBe(disabledRecognition);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    host.remove();
  }
});

it('uses quick snippet labels, message text, and send mode while retaining legacy behavior', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const send = vi.fn<AssistantController['send']>(async () => {});
  const controller: AssistantController = {
    entries: [], sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send, stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AiAssistant assistant={controller}
      floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }}
      quickSnippets={['Legacy', { label: 'Default' }, { label: 'Edit', text: 'Expanded prompt' }, { label: 'Send', text: 'Actual message', sendImmediately: true }, { label: 'Blank', text: '  ', sendImmediately: true }]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />));
    const buttons = host.querySelectorAll<HTMLButtonElement>('.cf-ai-quick-btn');
    const textarea = host.querySelector('textarea')!;
    expect(Array.from(buttons, button => button.textContent)).toEqual([
      expect.stringContaining('Legacy'), expect.stringContaining('Default'),
      expect.stringContaining('Edit'), expect.stringContaining('Send'), expect.stringContaining('Blank')
    ]);
    await act(async () => buttons[0].click());
    expect(textarea.value).toBe('Legacy');
    await act(async () => buttons[1].click());
    expect(textarea.value).toBe('Default');
    await act(async () => buttons[2].click());
    expect(textarea.value).toBe('Expanded prompt');
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValueOnce(new Error('Send failed'));
    await act(async () => buttons[3].click());
    expect(send).toHaveBeenCalledWith('Actual message', []);
    expect(textarea.value).toBe('Actual message');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Send failed');
    await act(async () => buttons[3].click());
    expect(send).toHaveBeenCalledTimes(2);
    expect(textarea.value).toBe('');
    await act(async () => buttons[4].click());
    expect(send).toHaveBeenLastCalledWith('Blank', []);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('accepts five image attachments when configured', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }));
  const send = vi.fn<AssistantController['send']>(async () => {});
  const controller: AssistantController = {
    entries: [], sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send, stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AiAssistant assistant={controller}
      floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: true } }} quickSnippets={[]} imageToolsEnabled maxImageAttachments={5}
      loadImage={async () => null} createImageUpload={async file => ({ image: { id: file.name, name: file.name, type: 'image/png', size: file.size }, blob: file })}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={() => null} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />));
    const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: Array.from({ length: 5 }, (_, index) => new File(['image'], `${index}.png`, { type: 'image/png' })) });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(host.querySelectorAll('button[aria-label^="Remove image:"]')).toHaveLength(5);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Attach image"]')!.disabled).toBe(true);
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(send.mock.calls[0][1]).toHaveLength(5);
  } finally { await act(async () => root.unmount()); }
});

it('preserves the reply when an attachment needed for regeneration is missing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const images = createIndexedDbImageStore(`missing-redo-images-${crypto.randomUUID()}`);
  const storage: AssistantStorage = { load: async () => null, save: async () => {}, images };
  const runner = vi.fn(async (_entries, events) => events.onText('answer')) as AssistantRunner;
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    const blob = new NodeBlob(['image'], { type: 'image/png' }) as unknown as Blob;
    await act(async () => { await assistant!.send('image', [{ image: { id: 'upload', name: 'upload.png', type: 'image/png', size: 5 }, blob }]); });
    await images.deleteImages([{ sessionId: assistant!.activeSessionId!, imageId: 'upload' }]);
    await act(async () => { await assistant!.regenerate(); });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['image', 'answer']);
    expect(assistant!.executionError?.message).toContain('Image attachment not found');
    expect(runner).toHaveBeenCalledOnce();
  } finally { await act(async () => root.unmount()); }
});

it('shows regeneration by default only on the last assistant reply and honors a host override', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const regenerate = vi.fn(async () => {});
  const controller: AssistantController = {
    entries: [{ id: 'old', role: 'assistant', content: 'Old' }, { id: 'new', role: 'assistant', content: 'New' }],
    sessions: [], activeSessionId: null, busy: false, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send: async () => {}, stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = () => root.render(<AiAssistant assistant={controller}
    floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
    open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
    active={{ model: { supportsVision: false } }} quickSnippets={[]}
    loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
    imageModelForTool={() => undefined} sumUsage={() => undefined}
    renderMarkdown={content => content} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />);
  try {
    await act(async () => render());
    const buttons = host.querySelectorAll<HTMLButtonElement>('[aria-label="Regenerate (Redo)"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].closest('article')?.textContent).toContain('New');
    await act(async () => { buttons[0].click(); });
    expect(regenerate).toHaveBeenCalledOnce();
    controller.canRegenerate = false;
    await act(async () => render());
    expect(host.querySelector('[aria-label="Regenerate (Redo)"]')).toBeNull();
    controller.canRegenerate = true;
    await act(async () => render());
    expect(host.querySelectorAll('[aria-label="Regenerate (Redo)"]')).toHaveLength(1);
  } finally { await act(async () => root.unmount()); }
});

it('shows the thinking indicator only on the current assistant reply', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const controller: AssistantController = {
    entries: [
      { id: 'old', role: 'assistant', content: '', tools: [{ id: 'tool', name: 'read', arguments: '{}', status: 'success' }] },
      { id: 'queued', role: 'user', content: 'next' },
      { id: 'current', role: 'assistant', content: '' }
    ],
    sessions: [], activeSessionId: null, busy: true, loading: false, saving: false,
    loadError: '', keyError: false, configError: '', executionError: null, confirmation: null,
    send: async () => {}, stop: () => {}, newSession: async () => {}, selectSession: async () => {},
    renameSession: async () => {}, deleteSession: async () => {}, reloadConfig: async () => {},
    clearExecutionError: () => {}, retry: async () => {}, regenerate: async () => {}
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = () => root.render(<AiAssistant assistant={controller}
    floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
    open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
    active={{ model: { supportsVision: false } }} quickSnippets={[]}
    loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
    imageModelForTool={() => undefined} sumUsage={() => undefined}
    renderMarkdown={content => content} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />);
  try {
    await act(async () => render());
    const articles = host.querySelectorAll('article');
    expect(articles[0].textContent).not.toContain('Thinking and executing...');
    expect(articles[2].textContent).toContain('Thinking and executing...');
    expect(host.textContent?.match(/Thinking and executing\.\.\./g)).toHaveLength(1);
    controller.entries = controller.entries.slice(0, 2);
    await act(async () => render());
    expect(host.textContent).not.toContain('Thinking and executing...');
    controller.entries = [...controller.entries, { id: 'current', role: 'assistant', content: 'answer' }];
    await act(async () => render());
    expect(host.textContent).not.toContain('Thinking and executing...');
  } finally { await act(async () => root.unmount()); }
});

it('shows queued messages and restores them when stopping', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  const runner: AssistantRunner = async (_entries, events) => {
    await new Promise<void>(resolve => events.signal.addEventListener('abort', () => resolve(), { once: true }));
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() {
    assistant = useAssistant(runner, storage, { messageQueue: true });
    return <AiAssistant assistant={assistant} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={content => content} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />;
  }
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('one'); await assistant!.send('remove'); await assistant!.send('two'); });
    expect(host.querySelectorAll('.cf-ai-queued-message')).toHaveLength(3);
    await act(async () => { host.querySelectorAll<HTMLButtonElement>('[aria-label="Remove queued message"]')[1].click(); });
    const textarea = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'draft');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('button[title="Send message (Ctrl+Enter)"]')).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[title="Stop"]')!.click(); await running!; });
    expect(textarea.value).toBe('one\ntwo');
    expect(host.querySelectorAll('.cf-ai-queued-message')).toHaveLength(0);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('keeps unsent queues associated with their original session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  const runner: AssistantRunner = async (_entries, events) => {
    await new Promise<void>(resolve => events.signal.addEventListener('abort', () => resolve(), { once: true }));
  };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage, { messageQueue: true }); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    const first = assistant!.activeSessionId!;
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); assistant!.stop('panel_closed'); await running!; });
    await act(async () => { await assistant!.newSession(); });
    expect(assistant!.queuedMessages).toEqual([]);
    await act(async () => { await assistant!.selectSession(first); });
    expect(assistant!.queuedMessages?.map(item => item.prompt)).toEqual(['queued']);
  } finally { await act(async () => root.unmount()); }
});

it('returns a reserved queue when stopped during placeholder resolution', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  let releaseFirst: () => void;
  let releasePlaceholder: (value: string) => void;
  let placeholderStarted: () => void;
  const started = new Promise<void>(resolve => { placeholderStarted = resolve; });
  const runner: AssistantRunner = async (entries, events) => {
    if (entries.length === 1) await new Promise<void>(resolve => { releaseFirst = resolve; });
    events.onText('answer');
  };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() {
    assistant = useAssistant(runner, storage, { messageQueue: true, placeholders: { items: [{ key: 'name' }], resolve: async () => {
      placeholderStarted();
      return await new Promise<string>(resolve => { releasePlaceholder = resolve; });
    } } });
    return null;
  }
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('{{name}}'); releaseFirst!(); await started; });
    let recovered: ReturnType<NonNullable<AssistantController['takeQueuedMessages']>> = [];
    await act(async () => { recovered = assistant!.takeQueuedMessages!(); assistant!.stop(); releasePlaceholder!('resolved'); await running!; });
    expect(recovered.map(item => item.prompt)).toEqual(['{{name}}']);
    expect(assistant!.queuedMessages).toEqual([]);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'answer']);
  } finally { await act(async () => root.unmount()); }
});

it('preserves queued messages and the draft when the queue is disabled during a run', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  const runner: AssistantRunner = async (_entries, events) => {
    await new Promise<void>(resolve => events.signal.addEventListener('abort', () => resolve(), { once: true }));
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  let assistant: ReturnType<typeof useAssistant>;
  function Harness({ enabled }: { enabled: boolean }) {
    assistant = useAssistant(runner, storage, { messageQueue: enabled });
    return <AiAssistant assistant={assistant} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={content => content} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />;
  }
  try {
    await act(async () => { root.render(<Harness enabled />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); });
    const textarea = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'draft');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { root.render(<Harness enabled={false} />); });
    expect(textarea.disabled).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('button[title="Stop"]')).not.toBeNull();
    await act(async () => { await assistant!.send('ignored'); });
    expect(assistant!.queuedMessages?.map(item => item.prompt)).toEqual(['queued']);
    await act(async () => { host.querySelector<HTMLButtonElement>('button[title="Stop"]')!.click(); await running!; });
    expect(textarea.value).toBe('queued\ndraft');
  } finally { await act(async () => root.unmount()); }
});

it('allows editing a draft but blocks submission while the queue is disabled', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let finishLoading: () => void;
  const storage: AssistantStorage = { load: async () => { await new Promise<void>(resolve => { finishLoading = resolve; }); return null; }, save: async () => {} };
  let release: () => void;
  const runner: AssistantRunner = async (entries, events) => {
    if (entries.length === 1) await new Promise<void>(resolve => { release = resolve; });
    events.onText('answer');
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() {
    assistant = useAssistant(runner, storage);
    return <AiAssistant assistant={assistant} floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
      open language="en" title="Assistant" emptyTitle="Ready" emptyDescription="Ask"
      active={{ model: { supportsVision: false } }} quickSnippets={[]}
      loadImage={async () => null} createImageUpload={async () => { throw new Error('not used'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined}
      renderMarkdown={content => content} renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />;
  }
  try {
    await act(async () => { root.render(<Harness />); });
    const textarea = host.querySelector('textarea')!;
    expect(assistant!.loading).toBe(true);
    expect(textarea.disabled).toBe(false);
    await act(async () => { finishLoading!(); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    expect(textarea.disabled).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'next draft');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(textarea.value).toBe('next draft');
    expect(host.querySelector('button[title="Stop"]')).not.toBeNull();
    expect(assistant!.queuedMessages).toEqual([]);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', '']);
    await act(async () => { release!(); await running!; });
    expect(textarea.value).toBe('next draft');
    expect(host.querySelector('button[title="Send message (Ctrl+Enter)"]')).not.toBeNull();
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'answer', 'next draft', 'answer']);
  } finally { await act(async () => root.unmount()); }
});