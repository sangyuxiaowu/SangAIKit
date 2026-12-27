// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { AiAssistant, AiSettings, DEFAULT_SETTINGS, createEndpoint, createImageModel, createModel, normalizeConfig, resolveSelection, useAssistant, type AiConfig, type AssistantController, type AssistantRunner, type AssistantStorage, type UseAssistantOptions } from '../src';
import { forkDemoConversation, loadDemoImage, useDemoAssistant } from './useDemoAssistant';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

function regenerationFixture(options?: UseAssistantOptions) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const session = {
    id: 'session-1', title: 'First', updatedAt: 1,
    entries: [
      { id: 'user-1', role: 'user' as const, content: 'Question' },
      { id: 'assistant-1', role: 'assistant' as const, content: 'Answer', tools: [{ id: 'tool-1', name: 'write', arguments: '{}', status: 'success' as const }] }
    ],
    requests: [], responseItems: [{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer' }]
  };
  const snapshot = { sessions: [session, { ...session, id: 'session-2' }], activeSessionId: session.id };
  const storage: AssistantStorage = { load: vi.fn(async () => structuredClone(snapshot)), save: vi.fn(async () => {}) };
  const runner = vi.fn<AssistantRunner>(async (_entries, events) => { events.onText('New answer'); });
  const root = createRoot(document.createElement('div'));
  let assistant: AssistantController;
  function Harness({ currentStorage }: { currentStorage: AssistantStorage }) { assistant = useAssistant(runner, currentStorage, options); return null; }
  return { root, storage, runner, snapshot, get assistant() { return assistant; }, render: (currentStorage = storage) => root.render(<Harness currentStorage={currentStorage} />) };
}

it('offers an internal confirmation before regeneration', async () => {
  const beforeRegenerate = vi.fn<NonNullable<UseAssistantOptions['beforeRegenerate']>>(async context => {
    return context.confirm('重新生成可能再次执行文档操作，是否继续？', {
      title: '确认重新生成',
      confirmLabel: '继续',
      cancelLabel: '取消'
    });
  });
  const fixture = regenerationFixture({ beforeRegenerate });

  try {
    await act(async () => fixture.render());
    let task!: Promise<void>;
    await act(async () => {
      task = fixture.assistant.regenerate();
    });

    expect(fixture.assistant.confirmation).toMatchObject({
      title: '确认重新生成',
      message: '重新生成可能再次执行文档操作，是否继续？'
    });
    await act(async () => {
      fixture.assistant.confirmation!.resolve(false);
      await task;
    });
    expect(fixture.assistant.confirmation).toBeNull();
  } finally { await act(async () => fixture.root.unmount()); }
});

it('allows retry with tools by default and validates every approved regeneration', async () => {
  const beforeRegenerate = vi.fn<NonNullable<UseAssistantOptions['beforeRegenerate']>>(async () => true);
  const fixture = regenerationFixture({ beforeRegenerate });
  try {
    await act(async () => fixture.render());
    await act(async () => { await fixture.assistant.retry(); });
    expect(beforeRegenerate).toHaveBeenCalledOnce();
    expect(beforeRegenerate.mock.calls[0][0]).toMatchObject({ session: { id: 'session-1' }, userEntry: { id: 'user-1' }, assistantEntry: { id: 'assistant-1', tools: [{ id: 'tool-1' }] } });
    expect(fixture.runner).toHaveBeenCalledOnce();
    expect(fixture.assistant.entries.map(entry => entry.content)).toEqual(['Question', 'New answer']);
    await act(async () => { await fixture.assistant.regenerate(); });
    expect(beforeRegenerate).toHaveBeenCalledTimes(2);
  } finally { await act(async () => fixture.root.unmount()); }
});

it('keeps the conversation unchanged when the host rejects or throws', async () => {
  const beforeRegenerate = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('Host refused'));
  const fixture = regenerationFixture({ beforeRegenerate });
  try {
    await act(async () => fixture.render());
    await act(async () => { await fixture.assistant.regenerate(); });
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
    expect(fixture.runner).not.toHaveBeenCalled();
    await act(async () => { await fixture.assistant.retry(); });
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
    expect(fixture.assistant.executionError?.message).toContain('Host refused');
    expect(fixture.runner).not.toHaveBeenCalled();
    expect(fixture.storage.save).not.toHaveBeenCalled();
  } finally { await act(async () => fixture.root.unmount()); }
});

it('blocks competing operations while the host callback is pending', async () => {
  let release: (allowed: boolean) => void = () => {};
  const beforeRegenerate = vi.fn(() => new Promise<boolean>(resolve => { release = resolve; }));
  const fixture = regenerationFixture({ beforeRegenerate });
  try {
    await act(async () => fixture.render());
    let task: Promise<void>;
    await act(async () => { task = fixture.assistant.regenerate(); });
    expect(fixture.assistant.busy).toBe(true);
    expect(fixture.assistant.canRegenerate).toBe(false);
    await act(async () => {
      await fixture.assistant.regenerate();
      await fixture.assistant.send('Other');
      await fixture.assistant.selectSession('session-2');
      await fixture.assistant.startSession?.();
      await fixture.assistant.renameSession('session-1', 'Changed');
      await fixture.assistant.deleteSession('session-1');
      await fixture.assistant.setSessionTools?.(['other']);
      await fixture.assistant.reloadConfig();
    });
    expect(beforeRegenerate).toHaveBeenCalledOnce();
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
    expect(fixture.assistant.activeSessionId).toBe('session-1');
    expect(fixture.runner).not.toHaveBeenCalled();
    await act(async () => { release(true); await task!; });
    expect(fixture.runner).toHaveBeenCalledOnce();
    expect(fixture.assistant.busy).toBe(false);
  } finally { await act(async () => fixture.root.unmount()); }
});

it('waits for an in-progress host callback and does not regenerate after stop', async () => {
  let release: (allowed: boolean) => void = () => {};
  const fixture = regenerationFixture({ beforeRegenerate: () => new Promise<boolean>(resolve => { release = resolve; }) });
  try {
    await act(async () => fixture.render());
    let task: Promise<void>;
    await act(async () => { task = fixture.assistant.regenerate(); });
    await act(async () => fixture.assistant.stop());
    expect(fixture.assistant.busy).toBe(true);
    await act(async () => { release(true); await task!; });
    expect(fixture.runner).not.toHaveBeenCalled();
    expect(fixture.assistant.busy).toBe(false);
    expect(fixture.assistant.executionError?.message).toContain('side effects may not have been rolled back');
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
  } finally { await act(async () => fixture.root.unmount()); }
});

it('does not execute after storage changes during host validation', async () => {
  let release: (allowed: boolean) => void = () => {};
  const fixture = regenerationFixture({ beforeRegenerate: () => new Promise<boolean>(resolve => { release = resolve; }) });
  const replacement: AssistantStorage = { load: vi.fn(async () => structuredClone(fixture.snapshot)), save: vi.fn(async () => {}) };
  try {
    await act(async () => fixture.render());
    let task: Promise<void>;
    await act(async () => { task = fixture.assistant.regenerate(); });
    await act(async () => fixture.render(replacement));
    expect(fixture.assistant.busy).toBe(true);
    await act(async () => { release(true); await task!; });
    expect(fixture.runner).not.toHaveBeenCalled();
    expect(replacement.save).not.toHaveBeenCalled();
    expect(fixture.assistant.executionError?.message).toContain('side effects may not have been rolled back');
    expect(fixture.assistant.busy).toBe(false);
  } finally { await act(async () => fixture.root.unmount()); }
});

it('reports failed persistence without claiming host side effects were rolled back', async () => {
  const fixture = regenerationFixture({ beforeRegenerate: async () => true });
  vi.mocked(fixture.storage.save).mockRejectedValueOnce(new Error('Disk unavailable'));
  try {
    await act(async () => fixture.render());
    await act(async () => { await fixture.assistant.regenerate(); });
    expect(fixture.runner).not.toHaveBeenCalled();
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
    expect(fixture.assistant.executionError?.message).toContain('Disk unavailable');
    expect(fixture.assistant.executionError?.message).toContain('side effects may not have been rolled back');
    expect(fixture.assistant.configError).toContain('Disk unavailable');
  } finally { await act(async () => fixture.root.unmount()); }
});

it('reports a failed regeneration save even when storage changes during that save', async () => {
  let rejectSave: (error: Error) => void = () => {};
  let saveStarted: () => void = () => {};
  const started = new Promise<void>(resolve => { saveStarted = resolve; });
  const fixture = regenerationFixture({ beforeRegenerate: async () => true });
  vi.mocked(fixture.storage.save).mockImplementationOnce(() => { saveStarted(); return new Promise<void>((_resolve, reject) => { rejectSave = reject; }); });
  const replacement: AssistantStorage = { load: vi.fn(async () => structuredClone(fixture.snapshot)), save: vi.fn(async () => {}) };
  try {
    await act(async () => fixture.render());
    let task: Promise<void>;
    await act(async () => { task = fixture.assistant.regenerate(); await started; });
    await act(async () => fixture.render(replacement));
    await act(async () => { rejectSave(new Error('Disk unavailable')); await task!; });
    expect(fixture.runner).not.toHaveBeenCalled();
    expect(fixture.assistant.sessions).toEqual(fixture.snapshot.sessions);
    expect(fixture.assistant.executionError?.message).toContain('Disk unavailable');
    expect(fixture.assistant.executionError?.message).toContain('side effects may not have been rolled back');
  } finally { await act(async () => fixture.root.unmount()); }
});

it('keeps queued messages when the completed response cannot be saved', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const storage: AssistantStorage = {
    load: async () => null,
    save: async snapshot => {
      if (snapshot.sessions[0].entries.at(-1)?.content === 'Done') throw new Error('Disk full');
    }
  };
  const runner = vi.fn<AssistantRunner>(async (_entries, events) => { await gate; events.onText('Done'); });
  let assistant: AssistantController;
  const root = createRoot(document.createElement('div'));
  function Harness() { assistant = useAssistant(runner, storage, { messageQueue: true }); return null; }
  try {
    await act(async () => root.render(<Harness />));
    let task: Promise<void>;
    await act(async () => { task = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); release(); await task!; });
    expect(runner).toHaveBeenCalledOnce();
    expect(assistant!.queuedMessages?.map(item => item.prompt)).toEqual(['queued']);
    expect(assistant!.configError).toContain('Disk full');
  } finally { await act(async () => root.unmount()); }
});

it('restores queued messages when their initial save fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const storage: AssistantStorage = {
    load: async () => null,
    save: async snapshot => {
      if (snapshot.sessions[0].entries.some(entry => entry.role === 'user' && entry.content === 'queued')) throw new Error('Disk full');
    }
  };
  const runner = vi.fn<AssistantRunner>(async (_entries, events) => { await gate; events.onText('Done'); });
  let assistant: AssistantController;
  const root = createRoot(document.createElement('div'));
  function Harness() { assistant = useAssistant(runner, storage, { messageQueue: true }); return null; }
  try {
    await act(async () => root.render(<Harness />));
    let task: Promise<void>;
    await act(async () => { task = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); release(); await task!; });
    expect(runner).toHaveBeenCalledOnce();
    expect(assistant!.queuedMessages?.map(item => item.prompt)).toEqual(['queued']);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'Done']);
    expect(assistant!.configError).toContain('Disk full');
  } finally { await act(async () => root.unmount()); }
});

it('rejects flush until the active request stops', async () => {
  const fixture = regenerationFixture({ messageQueue: true });
  vi.mocked(fixture.runner).mockImplementationOnce(async (_entries, events) => new Promise((_resolve, reject) => {
    events.signal.addEventListener('abort', () => reject(events.signal.reason), { once: true });
  }));
  try {
    await act(async () => fixture.render());
    let task: Promise<void>;
    await act(async () => { task = fixture.assistant.send('Question'); });
    await expect(fixture.assistant.flush!()).rejects.toThrow('busy');
    await act(async () => { fixture.assistant.stop(); await task!; });
    await act(async () => { await fixture.assistant.flush!(); });
  } finally { await act(async () => fixture.root.unmount()); }
});

it('flushes pending session changes and surfaces persistence errors', async () => {
  const fixture = regenerationFixture();
  try {
    await act(async () => fixture.render());
    await act(async () => { await fixture.assistant.renameSession('session-1', 'Renamed'); });
    await act(async () => { await fixture.assistant.flush!(); });
    expect(vi.mocked(fixture.storage.save).mock.calls.at(-1)?.[0].sessions[0].title).toBe('Renamed');
    vi.mocked(fixture.storage.save).mockRejectedValueOnce(new Error('Disk unavailable'));
    await act(async () => { await expect(fixture.assistant.flush!()).rejects.toThrow('Disk unavailable'); });
    expect(fixture.assistant.configError).toContain('Disk unavailable');
    await act(async () => { await fixture.assistant.flush!(); });
    expect(fixture.assistant.configError).toBe('');
  } finally { await act(async () => fixture.root.unmount()); }
});

it('keeps the existing narrow stop callback compatible with AssistantController', () => {
  const stop = vi.fn<(source?: 'user_stop' | 'panel_closed') => void>();
  const controller: Pick<AssistantController, 'stop'> = { stop };
  controller.stop('panel_closed');
  expect(stop).toHaveBeenCalledWith('panel_closed');
});

it('marks a real Responses sender turn continuable when it reaches the tool limit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(
    `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: {
      status: 'completed', output: [{ type: 'function_call', call_id: 'call-1', name: 'read_workspace', arguments: '{}' }]
    } })}\n\n`,
    { headers: { 'Content-Type': 'text/event-stream' } }
  )));
  const endpoint = createEndpoint('custom');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.models[0].modelId = 'test-model';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', maxToolRounds: 1 };
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  let assistant: AssistantController;
  function Harness() {
    assistant = useDemoAssistant(config);
    return <AiAssistant assistant={assistant} floating={{ style: { left: 20, top: 20, width: 420, height: 640 }, minimized: false,
      setMinimized: () => {}, headerEvents: { onPointerDown: () => {} }, resizeEvents: { onPointerDown: () => {} }, resizeByKeyboard: () => {} }}
      language="zh" open title="助手" emptyTitle="就绪" emptyDescription="开始" quickSnippets={[]}
      active={{ model: endpoint.models[0] }} loadImage={async () => null} createImageUpload={async () => { throw new Error('unused'); }}
      imageModelForTool={() => undefined} sumUsage={() => undefined} renderMarkdown={text => <p>{text}</p>}
      renderUsage={() => null} renderModelControls={() => null} renderSettings={() => null} />;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => { await assistant!.send('Inspect workspace'); });
    expect(assistant!.executionError).toBeNull();
    expect(assistant!.entries.at(-1)?.continuable).toBe(true);
    expect(assistant!.entries.at(-1)?.content).toContain('工具调用上限');
    expect(host.querySelector('.cf-ai-continue-btn')?.textContent).toContain('继续');
    expect(fetch).toHaveBeenCalledOnce();
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('marks a limited response as continuable and clears it on the next turn', async () => {
  const fixture = regenerationFixture();
  vi.mocked(fixture.runner).mockImplementationOnce(async (_entries, events) => { events.onText('Limit'); events.onLimit(); });
  try {
    await act(async () => fixture.render());
    await act(async () => { await fixture.assistant.send('Continue the work'); });
    expect(fixture.assistant.entries.at(-1)?.continuable).toBe(true);
    await act(async () => { await fixture.assistant.send('Continue'); });
    expect(fixture.assistant.entries.at(-3)?.continuable).toBe(false);
  } finally { await act(async () => fixture.root.unmount()); }
});

it('yields the local demo after its simulated tool batch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const endpoint = createEndpoint('custom');
  endpoint.id = 'local-demo';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); });
    await act(async () => { await assistant!.send('queued'); await vi.advanceTimersByTimeAsync(350); });
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', '', 'queued', '']);
    expect(assistant!.entries[1].tools?.[0].status).toBe('success');
    expect(assistant!.entries[1].activity?.map(item => item.type)).toEqual(['tool']);
    await act(async () => { await vi.runAllTimersAsync(); await running!; });
    expect(assistant!.entries[3].content).toContain('queued');
  } finally { await act(async () => root.unmount()); }
});

it('interrupts a completed message and sends the queued input with its history', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let stream: ReadableStreamDefaultController<Uint8Array>;
  let ready: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (requests.length === 1) return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; ready(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"next"}]}]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.apiKey = 'test';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); await started; });
    await act(async () => { await assistant!.send('queued'); });
    const message = { type: 'message', id: 'm1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'partial' }] };
    const output = [{ type: 'response.output_text.delta', delta: 'partial' }, { type: 'response.output_item.done', output_index: 0, item: message }];
    await act(async () => { stream!.enqueue(new TextEncoder().encode(output.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))); await running!; });
    expect(requests).toHaveLength(2);
    expect(requests[0].title).toBeUndefined();
    expect((requests[1].input as Array<{ role?: string }>).map(item => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', 'partial', 'queued', 'next']);
    expect(assistant!.sessions[0].requests[0].status).toBe('aborted');
  } finally { await act(async () => root.unmount()); }
});

it('uses a DeepSeek title on the first turn and persists the fallback if none is returned', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const response = { status: 'completed', ...(requests.length === 1 ? { title: '北京天气' } : {}),
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] };
    return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('deepseek');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', autoConversationTitle: true };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('北京明天天气如何'); });
    expect(requests[0].title).toEqual({ enabled: true });
    expect(assistant!.sessions[0].title).toBe('北京天气');
    await act(async () => { await assistant!.send('后天呢'); });
    expect(requests[1].title).toBeUndefined();
    expect(assistant!.sessions[0].title).toBe('北京天气');
    await act(async () => { await assistant!.newSession(); await assistant!.send('没有返回标题'); });
    expect(requests[2].title).toEqual({ enabled: true });
    expect(assistant!.sessions.find(session => session.id === assistant!.activeSessionId)?.title).toBe('没有返回标题');
    await act(async () => { await assistant!.flush?.(); });
    expect(JSON.parse(localStorage.getItem('sang-ai-kit-demo-snapshot-v2')!).sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: '北京天气' }), expect.objectContaining({ title: '没有返回标题' })
    ]));
  } finally { await act(async () => root.unmount()); }
});

it('keeps auto titles disabled by default even for DeepSeek', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","title":"Ignored","output":[{"type":"message","content":[{"type":"output_text","text":"Done"}]}]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('deepseek');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('Original'); });
    expect(requests).toHaveLength(1);
    expect(requests[0].title).toBeUndefined();
    expect(assistant!.sessions[0].title).toBe('Original');
  } finally { await act(async () => root.unmount()); }
});

it('generates generic titles without blocking subsequent messages or overwriting manual renames', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: Record<string, unknown>[] = [];
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const backgroundStarted = new Promise<void>(resolve => { started = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    requests.push(body);
    if (!body.stream) {
      started();
      await gate;
      return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Generated' }] }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', autoConversationTitle: true };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config, undefined, undefined, undefined, { language: 'en' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('Question'); await backgroundStarted; });
    expect(assistant!.busy).toBe(false);
    expect(assistant!.sessions[0].title).toBe('Question');
    await act(async () => { await assistant!.send('Next'); await assistant!.renameSession(assistant!.activeSessionId!, 'Manual'); });
    expect(requests).toHaveLength(3);
    expect(requests.filter(request => request.stream === false)).toHaveLength(1);
    expect(requests[1]).toMatchObject({ reasoning: { effort: 'none' }, store: false });
    expect(JSON.stringify(requests[1].input)).toContain('Use English.');
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(assistant!.sessions[0].title).toBe('Manual');
    expect(assistant!.sessions[0].requests).toHaveLength(2);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['Question', 'Done', 'Next', 'Done']);
  } finally { release(); await act(async () => root.unmount()); }
});

it('persists a generic title after the chat has completed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (!body.stream) return new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '简短标题' }] }] }), { headers: { 'Content-Type': 'application/json' } });
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Done"}]}]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '', autoConversationTitle: true };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('Original'); await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(assistant!.sessions[0].title).toBe('简短标题');
    await act(async () => { await assistant!.flush?.(); });
    const saved = JSON.parse(localStorage.getItem('sang-ai-kit-demo-snapshot-v2')!) as { sessions: { title: string; entries: unknown[]; requests: unknown[] }[] };
    expect(saved.sessions[0].title).toBe('简短标题');
    expect(saved.sessions[0].entries).toHaveLength(2);
    expect(saved.sessions[0].requests).toHaveLength(1);
  } finally { await act(async () => root.unmount()); }
});

it('does not replace explicit or manually renamed session titles', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage: AssistantStorage = { load: async () => null, save: async () => {} };
  const flags: boolean[] = [];
  let release: () => void;
  const runner: AssistantRunner = async (_entries, events) => {
    flags.push(events.generateTitle);
    if (events.generateTitle) await new Promise<void>(resolve => { release = resolve; });
    events.onTitle('Generated');
    events.onText('Done');
  };
  let assistant: ReturnType<typeof useAssistant>;
  function Harness() { assistant = useAssistant(runner, storage); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.newSession({ title: 'Custom' }); await assistant!.send('Question'); });
    expect(flags).toEqual([false]);
    expect(assistant!.sessions.find(session => session.id === assistant!.activeSessionId)?.title).toBe('Custom');
    await act(async () => { await assistant!.newSession({ title: '新对话' }); await assistant!.send('Question'); });
    expect(flags).toEqual([false, false]);
    expect(assistant!.sessions.find(session => session.id === assistant!.activeSessionId)?.title).toBe('新对话');
    await act(async () => { await assistant!.newSession(); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('Question'); });
    await act(async () => { await assistant!.renameSession(assistant!.activeSessionId!, 'Renamed'); release!(); await running!; });
    expect(flags).toEqual([false, false, true]);
    expect(assistant!.sessions.find(session => session.id === assistant!.activeSessionId)?.title).toBe('Renamed');
  } finally { await act(async () => root.unmount()); }
});

it('keeps settings thinking switches and the current model state in sync', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const endpoint = createEndpoint('openai');
  endpoint.models[0].thinkingAvailable = false;
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  const onSave = vi.fn(async (_config: AiConfig) => {});
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AiSettings config={config} onSave={onSave} onBack={vi.fn()} english={false}
      store={{ loadConfig: async () => config }} onKeyChanged={async () => {}} createEndpoint={createEndpoint}
      createModel={createModel} normalizeConfig={normalizeConfig} resolveSelection={resolveSelection} defaults={DEFAULT_SETTINGS} />));
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="思考推理"]')!.click(); });
    const defaultSwitch = () => host.querySelector<HTMLButtonElement>('button[aria-label="默认开启"]')!;
    expect(defaultSwitch().getAttribute('aria-checked')).toBe('true');
    await act(async () => { defaultSwitch().click(); });
    expect(defaultSwitch().getAttribute('aria-checked')).toBe('false');
    await act(async () => { defaultSwitch().click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0][0].endpoints[0].models[0]).toMatchObject({
      thinkingAvailable: true, thinkingEnabled: true, defaultThinkingEnabled: true, reasoningEffort: 'medium'
    });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (scrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView);
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

it('calls a configured image provider and saves the result in the conversation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Blob', NodeBlob);
  let responseCalls = 0;
  let imageCalls = 0;
  vi.stubGlobal('fetch', vi.fn(async (target: string | URL | Request) => {
    const url = typeof target === 'string' ? target : target instanceof URL ? target.href : target.url;
    if (url.includes('/images/generations')) {
      imageCalls++;
      return new Response(JSON.stringify({ data: [{ b64_json: 'iVBORw0KGgoAAAAA' }] }), { headers: { 'Content-Type': 'application/json' } });
    }
    responseCalls++;
    const output = responseCalls === 1
      ? [{ type: 'function_call', call_id: 'image-call', name: 'generate_image', arguments: JSON.stringify({ modelConfigId: imageModel.id, prompt: 'A geometric poster' }) }]
      : [{ type: 'message', content: [{ type: 'output_text', text: 'Image ready' }] }];
    return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', output, usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14, input_tokens_details: { cached_tokens: 2 }, output_tokens_details: { reasoning_tokens: 1 } } } })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.apiKey = 'test';
  const imageModel = { ...createImageModel('gpt-image-2'), enabled: true, endpointId: endpoint.id };
  const config: AiConfig = { endpoints: [endpoint], imageModels: [imageModel], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: 'Use tools when needed.' };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('Create an image'); });
    expect(responseCalls).toBe(2);
    expect(imageCalls).toBe(1);
    expect(assistant!.entries[1].content).toBe('Image ready');
    expect(assistant!.entries[1].usage).toEqual({ inputTokens: 20, outputTokens: 8, totalTokens: 28, cachedTokens: 4, reasoningTokens: 2 });
    expect(assistant!.sessions[0].requests).toHaveLength(2);
    const image = assistant!.entries[1].images?.[0];
    expect(image?.type).toBe('image/png');
    expect(assistant!.entries[1].tools?.[0].image?.id).toBe(image?.id);
    expect((await loadDemoImage(assistant!.activeSessionId!, image!.id))?.size).toBe(12);
  } finally { await act(async () => root.unmount()); }
});

it('orders reasoning and tool activity by response items across a turn', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let requestCount = 0;
  vi.stubGlobal('fetch', vi.fn(async () => {
    requestCount++;
    const output = requestCount === 1
      ? [{ type: 'reasoning', id: 'reasoning-1', summary: [] },
        { type: 'function_call', call_id: 'call-1', name: 'read_workspace', arguments: '{}' },
        { type: 'reasoning', id: 'reasoning-2', summary: [] }]
      : [{ type: 'reasoning', id: 'reasoning-3', summary: [{ type: 'summary_text', text: '完成思考' }] },
        { type: 'message', id: 'message-1', role: 'assistant', content: [{ type: 'output_text', text: '完成' }] }];
    const deltas = requestCount === 1
      ? [{ type: 'response.reasoning_summary_text.delta', item_id: 'reasoning-1', delta: '调用前' },
        { type: 'response.reasoning_summary_text.delta', item_id: 'reasoning-2', delta: '调用后' }]
      : [];
    const events = [...deltas, { type: 'response.completed', response: { status: 'completed', output } }];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.apiKey = 'test';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('继续'); });
    expect(assistant!.entries[1].activity).toEqual([
      { id: 'reasoning-1', type: 'reasoning', text: '调用前' },
      { id: 'call-1', type: 'tool', toolId: 'call-1' },
      { id: 'reasoning-2', type: 'reasoning', text: '调用后' },
      { id: 'reasoning-3', type: 'reasoning', text: '完成思考' },
      { id: 'message-1', type: 'text', text: '完成' }
    ]);
    expect(assistant!.sessions[0].responseItems).toHaveLength(7);
    await act(async () => root.unmount());
    const reopened = createRoot(document.createElement('div'));
    try {
      await act(async () => { reopened.render(<Harness />); });
      expect(assistant!.entries[1].activity?.map(item => item.type)).toEqual(['reasoning', 'tool', 'reasoning', 'reasoning', 'text']);
    } finally { await act(async () => reopened.unmount()); }
  } finally { await act(async () => root.unmount()); }
});

it('preserves response history across turns and allows redo after reopening', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const output = [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `Answer ${requests.length}` }] }];
    return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', output } })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.apiKey = 'test';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('First'); });
    expect(requests[0].reasoning).toEqual({ effort: 'none' });
    endpoint.models[0].thinkingEnabled = true;
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.send('Second'); });
    expect(requests[1].reasoning).toEqual({ effort: 'medium' });
    const second = requests[1].input as Array<{ role?: string; content?: unknown }>;
    expect(second.map(item => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(second[2].content).toBe('Second');
    expect(assistant!.canRegenerate).toBe(true);
    endpoint.models[0].reasoningEffort = 'high';
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await assistant!.regenerate(); });
    expect(requests[2].reasoning).toEqual({ effort: 'high' });
    const retried = requests[2].input as Array<{ role?: string; content?: unknown }>;
    expect(retried.map(item => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(retried[2].content).toBe('Second');
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['First', 'Answer 1', 'Second', 'Answer 3']);
    await act(async () => root.unmount());
    const reopened = createRoot(document.createElement('div'));
    try {
      await act(async () => { reopened.render(<Harness />); });
      expect(assistant!.entries).toHaveLength(4);
      expect(assistant!.canRegenerate).toBe(true);
      await act(async () => { await assistant!.regenerate(); });
      const restored = requests[3].input as Array<{ role?: string; content?: unknown }>;
      expect(restored.map(item => item.role)).toEqual(['user', 'assistant', 'user']);
      expect(restored[2].content).toBe('Second');
    } finally { await act(async () => reopened.unmount()); }
  } finally { await act(async () => root.unmount()); }
});

it('keeps demo turns when switching to a real model', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let input: Array<{ role?: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    input = (JSON.parse(String(init.body)) as { input: Array<{ role?: string }> }).input;
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const demo = createEndpoint('custom');
  demo.id = 'local-demo';
  const remote = createEndpoint('openai');
  remote.endpoint = 'https://example.com/v1';
  remote.apiKey = 'test';
  const config: AiConfig = { endpoints: [demo, remote], activeSelection: { endpointId: demo.id, modelId: demo.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness({ value }: { value: AiConfig }) { assistant = useDemoAssistant(value); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness value={config} />); });
    await act(async () => { await assistant!.send('Demo turn'); });
    await act(async () => { root.render(<Harness value={{ ...config, activeSelection: { endpointId: remote.id, modelId: remote.models[0].id } }} />); });
    await act(async () => { await assistant!.send('Real turn'); });
    expect(input.map(item => item.role)).toEqual(['user', 'assistant', 'user']);
  } finally { await act(async () => root.unmount()); }
});

it('lets the host fork a conversation from a selected assistant response', async () => {
  const sessionId = 'source-session';
  const session = {
    id: sessionId,
    title: 'Source',
    updatedAt: 1,
    entries: [
      { id: 'user-1', role: 'user' as const, content: 'First' },
      { id: 'assistant-1', role: 'assistant' as const, content: 'Answer one', responseItemCount: 2 },
      { id: 'user-2', role: 'user' as const, content: 'Second' },
      { id: 'assistant-2', role: 'assistant' as const, content: 'Answer two', responseItemCount: 4 }
    ],
    requests: [
      { id: 'request-1', entryId: 'assistant-1', endpoint: 'https://example.com/v1', model: 'test', createdAt: 1, status: 'completed' as const },
      { id: 'request-2', entryId: 'assistant-2', endpoint: 'https://example.com/v1', model: 'test', createdAt: 2, status: 'completed' as const }
    ],
    responseItems: [
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Answer one' },
      { role: 'user', content: 'Second' },
      { role: 'assistant', content: 'Answer two' }
    ]
  };
  localStorage.setItem('sang-ai-kit-demo-snapshot-v2', JSON.stringify({ sessions: [session], activeSessionId: sessionId }));
  let saved: { sessions: typeof session[]; activeSessionId: string } | undefined;
  const assistant = {
    sessions: [session], activeSessionId: sessionId, busy: false, saving: false,
    reloadConfig: async () => {}
  } as unknown as AssistantController;
  await forkDemoConversation(assistant, { sessionId, entryId: 'assistant-1', responseItemCount: 2 }, async () => { saved = JSON.parse(localStorage.getItem('sang-ai-kit-demo-snapshot-v2') || 'null'); });
  expect(saved?.sessions).toHaveLength(2);
  const branch = saved!.sessions.find(item => item.id === saved!.activeSessionId)!;
  expect(branch.title).toBe('Source (分叉)');
  expect(branch.entries.map(entry => entry.id)).toEqual(['user-1', 'assistant-1']);
  expect(branch.responseItems).toEqual(session.responseItems.slice(0, 2));
  expect(branch.requests.map(request => request.id)).toEqual(['request-1']);
});

it('allows regeneration of the default local demo reply with its simulated tool', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const endpoint = createEndpoint('custom');
  endpoint.id = 'local-demo';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  const root = createRoot(document.createElement('div'));
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config); return null; }
  try {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { const task = assistant!.send('Test'); await vi.runAllTimersAsync(); await task; });
    expect(assistant!.entries[1].tools?.[0].name).toBe('demo_context');
    expect(assistant!.canRegenerate).toBe(true);
    const firstReply = assistant!.entries[1].id;
    await act(async () => { const task = assistant!.retry(); await vi.runAllTimersAsync(); await task; });
    expect(assistant!.entries[1].id).not.toBe(firstReply);
    expect(assistant!.entries[1].content).toContain('Test');
    expect(assistant!.entries[1].tools?.[0].name).toBe('demo_context');
  } finally { await act(async () => root.unmount()); vi.useRealTimers(); }
});

it('waits for all tools in a batch before sending the queued input', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let releaseTool: () => void;
  let toolStarted: () => void;
  const started = new Promise<void>(resolve => { toolStarted = resolve; });
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_target: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const output = requests.length === 1
      ? [{ type: 'function_call', call_id: 'a', name: 'first_tool', arguments: '{}' }, { type: 'function_call', call_id: 'b', name: 'second_tool', arguments: '{}' }]
      : [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] }];
    return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', output } })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  }));
  const endpoint = createEndpoint('openai');
  endpoint.endpoint = 'https://example.com/v1';
  endpoint.apiKey = 'test';
  const config: AiConfig = { endpoints: [endpoint], activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id }, systemPrompt: '' };
  let assistant: ReturnType<typeof useDemoAssistant>;
  function Harness() { assistant = useDemoAssistant(config, undefined, undefined, undefined, { hostTools: [
    { name: 'first_tool', description: 'First', parameters: { type: 'object', properties: {} }, execute: async () => { toolStarted(); await new Promise<void>(resolve => { releaseTool = resolve; }); return 'first'; } },
    { name: 'second_tool', description: 'Second', parameters: { type: 'object', properties: {} }, execute: async () => 'second' }
  ] }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Harness />); });
    let running: Promise<void>;
    await act(async () => { running = assistant!.send('first'); await started; });
    await act(async () => { await assistant!.send('queued'); });
    expect(requests).toHaveLength(1);
    await act(async () => { releaseTool!(); await running!; });
    expect(requests).toHaveLength(2);
    const input = requests[1].input as Array<{ type?: string; role?: string; call_id?: string }>;
    expect(input.map(item => item.type || item.role)).toEqual(['user', 'function_call', 'function_call', 'function_call_output', 'function_call_output', 'user']);
    expect(input.filter(item => item.type === 'function_call_output').map(item => item.call_id)).toEqual(['a', 'b']);
    expect(assistant!.entries.map(entry => entry.content)).toEqual(['first', '', 'queued', 'done']);
  } finally { await act(async () => root.unmount()); }
});