import { expect, test } from 'bun:test';
import { runAssistantTask } from './assistantTask';
import type { AssistantSession } from './assistantTypes';
import type { AssistantRunner, AssistantSnapshot, AssistantStorage } from './useAssistant';

function createSession(): AssistantSession {
  return {
    id: 'session-1',
    title: 'Existing session',
    updatedAt: 1,
    entries: [
      { id: 'old-user', role: 'user', content: 'Earlier question' },
      { id: 'old-assistant', role: 'assistant', content: 'Earlier answer' }
    ],
    requests: [],
    responseItems: [{ type: 'message', role: 'assistant', content: 'Earlier answer' }],
    systemPrompt: 'Session prompt',
    enabledTools: ['session-tool']
  };
}

test('runs a one-off task with supplied prompt and tool allowlist without touching history', async () => {
  let seenSession: AssistantSession | undefined;
  const runner: AssistantRunner = async (messages, events) => {
    seenSession = events.session;
    expect(messages.map(message => message.content)).toEqual(['Summarize this']);
    expect(events.history).toEqual([]);
    events.onText('Summary');
  };
  const storage: AssistantStorage = {
    load: async () => { throw new Error('History must not be loaded.'); },
    save: async () => { throw new Error('History must not be saved.'); }
  };

  const chunks: string[] = [];
  const result = await runAssistantTask({
    runner,
    storage,
    prompt: '  Summarize this  ',
    systemPrompt: 'Use the host voice.',
    enabledTools: ['summarize'],
    onText: chunk => chunks.push(chunk)
  });

  expect(result).toBe('Summary');
  expect(chunks).toEqual(['Summary']);
  expect(seenSession).toMatchObject({ systemPrompt: 'Use the host voice.', enabledTools: ['summarize'] });
});

test('appends successful task exchanges to the requested session without changing its settings', async () => {
  const session = createSession();
  const saved: { snapshot?: AssistantSnapshot } = {};
  const snapshot: AssistantSnapshot = { sessions: [session], activeSessionId: session.id };
  const storage: AssistantStorage = {
    load: async () => snapshot,
    save: async next => { saved.snapshot = next; }
  };
  let seenSession: AssistantSession | undefined;
  const runner: AssistantRunner = async (messages, events) => {
    seenSession = events.session;
    expect(messages.map(message => message.content)).toEqual(['Earlier question', 'Earlier answer', 'Classify this']);
    expect(events.history).toEqual(session.responseItems);
    events.onTool({ id: 'call-1', name: 'classify', arguments: '{}', status: 'running' });
    events.onTool({ id: 'call-1', name: 'classify', arguments: '{}', status: 'success', result: 'ok' });
    events.onUsage({
      id: 'request-1', endpoint: '/api/ai', model: 'host-model', createdAt: 2, status: 'completed',
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 }
    });
    events.onText('Classification');
    events.onHistory([{ type: 'message', role: 'assistant', content: 'Classification' }]);
  };

  const result = await runAssistantTask({
    runner,
    storage,
    sessionId: session.id,
    recordInHistory: true,
    prompt: 'Classify this',
    systemPrompt: 'Task-specific prompt',
    enabledTools: ['classify']
  });

  expect(result).toBe('Classification');
  expect(seenSession).toMatchObject({ systemPrompt: 'Task-specific prompt', enabledTools: ['classify'] });
  expect(saved.snapshot?.sessions[0]).toMatchObject({
    systemPrompt: 'Session prompt',
    enabledTools: ['session-tool'],
    entries: [
      ...session.entries,
      { role: 'user', content: 'Classify this' },
      { role: 'assistant', content: 'Classification', tools: [{ id: 'call-1', status: 'success' }], usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } }
    ],
    responseItems: [{ type: 'message', role: 'assistant', content: 'Classification' }]
  });
  const requests = saved.snapshot?.sessions[0].requests ?? [];
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ id: 'request-1' });
  expect(requests[0].entryId).toBeTruthy();
});

test('does not record a failed task', async () => {
  let saves = 0;
  const session = createSession();
  const storage: AssistantStorage = {
    load: async () => ({ sessions: [session], activeSessionId: session.id }),
    save: async () => { saves += 1; }
  };
  const runner: AssistantRunner = async () => { throw new Error('Task failed.'); };

  await expect(runAssistantTask({
    runner,
    storage,
    sessionId: session.id,
    recordInHistory: true,
    prompt: 'Fail'
  })).rejects.toThrow('Task failed.');
  expect(saves).toBe(0);
});

test('serializes recorded tasks using the same storage instance', async () => {
  const session = createSession();
  let snapshot: AssistantSnapshot = { sessions: [session], activeSessionId: session.id };
  const storage: AssistantStorage = {
    load: async () => snapshot,
    save: async next => { snapshot = next; }
  };
  let startFirst!: () => void;
  let finishFirst!: () => void;
  const firstStarted = new Promise<void>(resolve => { startFirst = resolve; });
  const firstGate = new Promise<void>(resolve => { finishFirst = resolve; });
  const runner: AssistantRunner = async (messages, events) => {
    const prompt = messages.at(-1)!.content;
    if (prompt === 'First') {
      startFirst();
      await firstGate;
    } else {
      expect(messages.some(message => message.content === 'First')).toBe(true);
    }
    events.onText(prompt);
  };
  const run = (prompt: string) => runAssistantTask({
    runner, storage, sessionId: session.id, recordInHistory: true, prompt
  });

  const first = run('First');
  await firstStarted;
  const second = run('Second');
  await Promise.resolve();
  finishFirst();
  await Promise.all([first, second]);

  expect(snapshot.sessions[0].entries.slice(-4).map(entry => entry.content))
    .toEqual(['First', 'First', 'Second', 'Second']);
});

test('requires a target session when history recording is enabled', async () => {
  const runner: AssistantRunner = async () => {};
  await expect(runAssistantTask({ runner, prompt: 'Save me', recordInHistory: true }))
    .rejects.toThrow('Recording history requires storage and an existing session ID.');
});
