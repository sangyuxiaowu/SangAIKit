import type { AssistantActivityEvent, AssistantSession, ChatEntry, RequestUsage, ToolEvent } from './assistantTypes';
import { appendReasoningActivity, sumUsage } from './conversationUtils';
import { generateId } from './id';
import { imageMimeType } from './imageAttachments';
import type { SessionImage } from './sessionTypes';
import type { AssistantRunner, AssistantSnapshot, AssistantStorage } from './useAssistant';

export interface RunAssistantTaskOptions {
  runner: AssistantRunner;
  prompt: string;
  systemPrompt?: string;
  /** Host-registered tool names allowed for this task; omitted means no tools. */
  enabledTools?: readonly string[];
  /** Append a successful exchange to an existing assistant session. Defaults to false. */
  recordInHistory?: boolean;
  sessionId?: string;
  storage?: AssistantStorage;
  signal?: AbortSignal;
  onText?: (chunk: string) => void;
}

const historyQueues = new WeakMap<AssistantStorage, Promise<void>>();

async function serializeHistoryWrite<T>(storage: AssistantStorage, task: () => Promise<T>): Promise<T> {
  const previous = historyQueues.get(storage) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  historyQueues.set(storage, current);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (historyQueues.get(storage) === current) historyQueues.delete(storage);
  }
}

export function runAssistantTask(options: RunAssistantTaskOptions): Promise<string> {
  if (options.recordInHistory && options.storage) {
    return serializeHistoryWrite(options.storage, () => runAssistantTaskCore(options));
  }
  return runAssistantTaskCore(options);
}

async function runAssistantTaskCore(options: RunAssistantTaskOptions): Promise<string> {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error('Prompt must not be empty.');

  const enabledTools = options.enabledTools ?? [];
  if (enabledTools.some(name => !name.trim())) throw new Error('Enabled tool names must not be empty.');
  const uniqueTools = [...new Set(enabledTools.map(name => name.trim()))];
  const recordInHistory = options.recordInHistory ?? false;
  if (recordInHistory && (!options.storage || !options.sessionId)) {
    throw new Error('Recording history requires storage and an existing session ID.');
  }

  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();

  let snapshot: AssistantSnapshot | null = null;
  let storedSession: AssistantSession | undefined;
  if (recordInHistory) {
    snapshot = await options.storage!.load();
    storedSession = snapshot?.sessions.find(session => session.id === options.sessionId);
    if (!snapshot || !storedSession) throw new Error('The requested history session was not found.');
  }

  const sessionId = storedSession?.id ?? generateId();
  const userEntry: ChatEntry = { id: generateId(), role: 'user', content: prompt };
  const responseEntry: ChatEntry = { id: generateId(), role: 'assistant', content: '' };
  const previousEntries = storedSession?.entries ?? [];
  const runSession: AssistantSession = {
    ...(storedSession ?? {
      id: sessionId,
      title: prompt.slice(0, 30),
      updatedAt: Date.now(),
      entries: [],
      requests: []
    }),
    entries: [...previousEntries, userEntry, responseEntry],
    enabledTools: uniqueTools,
    ...(options.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {})
  };
  const previousHistory = storedSession?.responseItems ?? [];
  let nextHistory = previousHistory;
  let historyWasUpdated = false;
  let text = '';
  const tools = new Map<string, ToolEvent>();
  const requests = new Map<string, RequestUsage>();
  const activity: AssistantActivityEvent[] = [];
  const savedImages: { sessionId: string; imageId: string }[] = [];
  const startedAt = Date.now();

  const cleanSavedImages = async () => {
    if (savedImages.length) await options.storage?.images?.deleteImages(savedImages);
  };

  try {
    await options.runner([...previousEntries, userEntry], {
      signal,
      session: runSession,
      history: previousHistory,
      generateTitle: false,
      onTitle: () => {},
      onHistory: items => {
        nextHistory = [...items];
        historyWasUpdated = true;
      },
      onText: chunk => {
        text += chunk;
        const last = activity.at(-1);
        if (last?.type === 'text') activity[activity.length - 1] = { ...last, text: last.text + chunk };
        else activity.push({ id: generateId(), type: 'text', text: chunk });
        options.onText?.(chunk);
      },
      onReasoning: (chunk, itemId) => {
        activity.splice(0, activity.length, ...appendReasoningActivity(activity, chunk, itemId));
      },
      onTool: tool => {
        if (!tools.has(tool.id)) activity.push({ id: tool.id, type: 'tool', toolId: tool.id });
        tools.set(tool.id, tool);
      },
      onUsage: request => requests.set(request.id, request),
      onLimit: () => {},
      shouldYield: () => false,
      loadImage: imageId => options.storage?.images?.loadImage(sessionId, imageId) ?? Promise.resolve(null),
      saveImage: async (blob, name): Promise<SessionImage> => {
        if (!recordInHistory || !options.storage?.images) {
          throw new Error('Saving generated images requires history recording and image storage.');
        }
        signal.throwIfAborted();
        if (!blob.size || blob.size > 25 * 1024 * 1024) throw new Error('Invalid image size.');
        const image: SessionImage = { id: generateId(), name, type: imageMimeType(blob.type), size: blob.size };
        await options.storage.images.saveImage(sessionId, image.id, blob);
        savedImages.push({ sessionId, imageId: image.id });
        signal.throwIfAborted();
        responseEntry.images = [...(responseEntry.images ?? []), image];
        return image;
      },
      askQuestions: async (_questions, questionSignal) => {
        questionSignal.throwIfAborted();
        throw new Error('Interactive questions are unavailable in headless assistant tasks.');
      }
    });
    signal.throwIfAborted();

    const completedAt = Date.now();
    const taskRequests = [...requests.values()].map(request => ({ ...request, entryId: responseEntry.id }));
    const usage = sumUsage(taskRequests);
    Object.assign(responseEntry, {
      content: text,
      tools: [...tools.values()],
      ...(activity.length ? { activity } : {}),
      ...(nextHistory.length ? { responseItemCount: nextHistory.length } : {}),
      ...(usage ? { usage } : {}),
      ...(completedAt > startedAt ? { durationMs: completedAt - startedAt } : {})
    });

    if (recordInHistory) {
      const updatedSession: AssistantSession = {
        ...storedSession!,
        updatedAt: completedAt,
        entries: [...previousEntries, userEntry, responseEntry],
        requests: [...storedSession!.requests, ...taskRequests],
        ...(historyWasUpdated ? { responseItems: nextHistory } : {})
      };
      const updatedSnapshot: AssistantSnapshot = {
        ...snapshot!,
        sessions: snapshot!.sessions.map(session => session.id === sessionId ? updatedSession : session)
      };
      await options.storage!.save(updatedSnapshot);
    }

    return text;
  } catch (error) {
    try {
      await cleanSavedImages();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Assistant task failed and generated image cleanup also failed.');
    }
    throw error;
  }
}
