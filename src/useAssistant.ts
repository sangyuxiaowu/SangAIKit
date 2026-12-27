import { useEffect, useRef, useState } from 'react';
import type { AssistantController, AssistantSession, ChatEntry, ConfirmationHandler, ConfirmationOptions, ConfirmationRequest, ImageUpload, QueuedMessage, RequestUsage, StartSessionOptions, ToolEvent } from './assistantTypes';
import type { SessionImage } from './sessionTypes';
import type { ImageStore } from './imageStore';
import type { AiFeatures } from './features';
import type { AskQuestionsHandler, AskQuestionsRequest, AskQuestionsResult } from './askQuestions';
import { isPlaceholdersEnabled, resolvePlaceholders, type PlaceholderConfig } from './placeholders';
import { imageMimeType } from './imageAttachments';
import { generateId } from './id';
import { appendReasoningActivity, orderResponseActivity, sumUsage } from './conversationUtils';

export interface AssistantSnapshot {
  sessions: AssistantSession[];
  activeSessionId: string;
}

export interface AssistantStorage {
  load: () => Promise<AssistantSnapshot | null>;
  save: (snapshot: AssistantSnapshot) => Promise<void>;
  images?: ImageStore;
}

export interface UseAssistantOptions {
  /** Optional host placeholder list & value resolver configuration */
  placeholders?: PlaceholderConfig;
  /** Optional host feature switches (checks features.placeholders !== false) */
  features?: Partial<AiFeatures>;
  messageQueue?: boolean;
  interruptionMessage?: (source: string) => string;
  beforeRegenerate?: (context: RegenerateContext) => boolean | Promise<boolean>;
}

export interface RegenerateContext {
  session: AssistantSession;
  userEntry: ChatEntry;
  assistantEntry: ChatEntry;
  confirm: ConfirmationHandler;
}

export type AssistantRunner = (messages: ChatEntry[], events: {
  signal: AbortSignal;
  session: AssistantSession;
  history: unknown[];
  /** True only for the first turn of a session without an explicit title */
  generateTitle: boolean;
  onTitle: (title: string) => void;
  onHistory: (items: unknown[]) => void;
  onText: (text: string) => void;
  onReasoning: (text: string, itemId?: string) => void;
  onTool: (tool: ToolEvent) => void;
  onUsage: (request: RequestUsage) => void;
  onLimit: () => void;
  shouldYield: () => boolean;
  loadImage: (imageId: string) => Promise<Blob | null>;
  saveImage: (blob: Blob, name: string) => Promise<SessionImage>;
  askQuestions: AskQuestionsHandler;
}) => Promise<void>;

const createSession = (options?: StartSessionOptions): AssistantSession => ({
  id: crypto.randomUUID(),
  title: options?.title?.trim() || (options?.initialPrompt?.trim().slice(0, 30) || '新对话'),
  updatedAt: Date.now(),
  entries: [],
  requests: [],
  titleIsCustom: Boolean(options?.title?.trim()),
  ...(options?.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
  ...(options?.showSystemPrompt !== undefined ? { showSystemPrompt: options.showSystemPrompt } : {}),
  ...(options?.enabledTools !== undefined ? { enabledTools: [...new Set(options.enabledTools.map(name => name.trim()).filter(Boolean))] } : {})
});
const initialSnapshot = (): AssistantSnapshot => { const session = createSession(); return { sessions: [session], activeSessionId: session.id }; };

type SessionQueuedMessage = QueuedMessage & { sessionId: string };

export function useAssistant(runner: AssistantRunner, storage: AssistantStorage, options?: UseAssistantOptions): AssistantController & Required<Pick<AssistantController, 'flush'>> {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const current = useRef(snapshot);
  const [loading, setLoading] = useState(true);
  const loadingRef = useRef(true);
  const [loadError, setLoadError] = useState('');
  const [configError, setConfigError] = useState('');
  const [executionError, setExecutionError] = useState<{ message: string } | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<AskQuestionsRequest | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationRequest | null>(null);
  const pendingConfirmation = useRef<((accepted: boolean) => void) | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [queuedMessages, setQueuedMessages] = useState<SessionQueuedMessage[]>([]);
  const queue = useRef<SessionQueuedMessage[]>([]);
  const transitionQueue = useRef<SessionQueuedMessage[]>([]);
  const setQueue = (messages: SessionQueuedMessage[]) => { queue.current = messages; setQueuedMessages(messages); };
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef(Promise.resolve());
  const lastSaveError = useRef<string | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const regeneration = useRef<{ cancelled: boolean } | null>(null);
  const redo = useRef<{ sessionId: string; entryId: string; previousHistory: unknown[] } | null>(null);
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const save = (next: AssistantSnapshot) => {
    const data = structuredClone(next);
    const targetGeneration = generation.current;
    const operation = pendingSave.current.catch(() => {}).then(() => storage.save(data));
    pendingSave.current = operation.catch(error => {
      if (mounted.current && generation.current === targetGeneration) {
        lastSaveError.current = error instanceof Error ? error.message : 'Unable to save conversation.';
        setConfigError(lastSaveError.current);
      }
    });
    return operation;
  };
  const update = (next: AssistantSnapshot, immediate = false) => {
    current.current = next;
    setSnapshot(next);
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    if (immediate) void save(next).catch(() => {});
    else saveTimer.current = setTimeout(() => { saveTimer.current = null; void save(current.current).catch(() => {}); }, 300);
  };
  const modifySession = (id: string, change: (session: AssistantSession) => AssistantSession, immediate = false) => {
    update({ ...current.current, sessions: current.current.sessions.map(session => session.id === id ? change(session) : session) }, immediate);
  };
  const reload = async () => {
    const targetGeneration = generation.current;
    loadingRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const loaded = await storage.load();
      if (!mounted.current || generation.current !== targetGeneration) return;
      const valid = loaded?.sessions.length && loaded.sessions.some(session => session.id === loaded.activeSessionId);
      let interrupted = false;
      const restored = valid ? loaded! : initialSnapshot();
      const next = { ...restored, sessions: restored.sessions.map(session => ({ ...session, entries: session.entries.map(entry => ({ ...entry,
        tools: entry.tools?.map(tool => {
          if (tool.status !== 'running') return tool;
          interrupted = true;
          return { ...tool, status: 'error' as const, result: 'The previous operation was interrupted.' };
        })
      })) })) };
      current.current = next;
      setSnapshot(next);
      if (interrupted) void save(next).catch(() => {});
    } catch (error) {
      if (mounted.current && generation.current === targetGeneration) setLoadError(error instanceof Error ? error.message : 'Unable to load conversations.');
    } finally { if (mounted.current && generation.current === targetGeneration) { loadingRef.current = false; setLoading(false); } }
  };

  useEffect(() => {
    generation.current++;
    mounted.current = true;
    setBusy(Boolean(regeneration.current));
    setSaving(false);
    savingRef.current = false;
    setExecutionError(null);
    setPendingQuestion(null);
    pendingConfirmation.current?.(false);
    setConfirmation(null);
    setConfigError('');
    lastSaveError.current = null;
    setQueue([]);
    transitionQueue.current = [];
    redo.current = null;
    void reload();
    return () => {
      mounted.current = false;
      pendingConfirmation.current?.(false);
      generation.current++;
      request.current?.abort('assistant_disposed');
      request.current = null;
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; void save(current.current).catch(() => {}); }
    };
  }, [storage]);

  const confirm: ConfirmationHandler = (message, options?: ConfirmationOptions) => {
    if (!mounted.current) return Promise.resolve(false);
    pendingConfirmation.current?.(false);
    return new Promise<boolean>(resolve => {
      let settled = false;
      const finish = (accepted: boolean) => {
        if (settled) return;
        settled = true;
        if (pendingConfirmation.current === finish) pendingConfirmation.current = null;
        setConfirmation(previous => previous?.id === id ? null : previous);
        resolve(accepted);
      };
      pendingConfirmation.current = finish;
      const id = generateId();
      setConfirmation({
        id,
        message,
        ...options,
        resolve: finish
      });
    });
  };

  const run = async (
    prompt: string,
    previous: ChatEntry[],
    attachments: ImageUpload[] = [],
    historyOverride?: unknown[],
    reuseAttachments = false,
    previousResponse?: ChatEntry,
    preservedPlaceholders?: Pick<ChatEntry, 'rawContent' | 'sentContent' | 'placeholders'>,
    reservedMessages?: SessionQueuedMessage[],
    reportStaleFailure = false
  ) => {
    if (request.current || savingRef.current || loading || loadError) return;
    if (attachments.length && !storage.images) throw new Error('Image storage is unavailable.');
    const id = current.current.activeSessionId;
    const historyBefore = historyOverride ?? current.current.sessions.find(item => item.id === id)?.responseItems ?? [];
    redo.current = null;
    const abort = new AbortController();
    const targetGeneration = generation.current;
    const active = () => mounted.current && generation.current === targetGeneration;
    request.current = abort;
    setBusy(true);
    setConfigError('');
    setExecutionError(null);
    const response: ChatEntry = { id: crypto.randomUUID(), role: 'assistant', content: '' };
    const updateResponse = (change: (entry: ChatEntry) => ChatEntry) => modifySession(id, session => ({ ...session, updatedAt: Date.now(), entries: session.entries.map(entry => entry.id === response.id ? change(entry) : entry) }));
    let published = false;
    const previousSnapshot = current.current;
    const savedUploads: { sessionId: string; imageId: string }[] = [];
    let completed = false;
    let finalSaved = true;
    let reservedPublished = false;
    try {
      const sessionBeforeRun = current.current.sessions.find(item => item.id === id);
      let systemPromptPatch: Pick<AssistantSession, 'sentSystemPrompt' | 'systemPromptPlaceholders'> | undefined;
      if (
        sessionBeforeRun?.systemPrompt &&
        sessionBeforeRun.sentSystemPrompt === undefined &&
        !sessionBeforeRun.systemPromptPlaceholders?.length &&
        isPlaceholdersEnabled(optionsRef.current?.placeholders, optionsRef.current?.features)
      ) {
        const resolvedSystem = await resolvePlaceholders(
          sessionBeforeRun.systemPrompt,
          optionsRef.current?.placeholders,
          id,
          optionsRef.current?.features,
          'system'
        );
        abort.signal.throwIfAborted();
        if (!active()) throw new Error('The active storage has changed.');
        if (resolvedSystem.placeholders.length) {
          systemPromptPatch = {
            sentSystemPrompt: resolvedSystem.sentContent,
            systemPromptPlaceholders: resolvedSystem.placeholders
          };
        }
      }
      let placeholderFields: Pick<ChatEntry, 'rawContent' | 'sentContent' | 'placeholders'> = {};
      if (preservedPlaceholders) {
        placeholderFields = preservedPlaceholders;
      } else if (isPlaceholdersEnabled(optionsRef.current?.placeholders, optionsRef.current?.features)) {
        const resolved = await resolvePlaceholders(prompt, optionsRef.current?.placeholders, id, optionsRef.current?.features, 'user');
        abort.signal.throwIfAborted();
        if (!active()) throw new Error('The active storage has changed.');
        if (resolved.placeholders.length) {
          placeholderFields = {
            rawContent: resolved.rawContent,
            sentContent: resolved.sentContent,
            placeholders: resolved.placeholders
          };
        }
      }
      const user: ChatEntry = {
        id: crypto.randomUUID(),
        role: 'user',
        content: prompt,
        ...placeholderFields,
        ...(attachments.length ? { images: attachments.map(item => item.image) } : {})
      };
      for (const attachment of reuseAttachments ? [] : attachments) {
        abort.signal.throwIfAborted();
        await storage.images!.saveImage(id, attachment.image.id, attachment.blob);
        savedUploads.push({ sessionId: id, imageId: attachment.image.id });
      }
      abort.signal.throwIfAborted();
      if (!active()) throw new Error('The active storage has changed.');
      const galleryEntry = previousResponse && (previousResponse.images?.length || previousResponse.tools?.some(tool => tool.image))
        ? { content: '', images: previousResponse.images, tools: previousResponse.tools?.filter(tool => tool.image) }
        : undefined;
      const next = { ...current.current, sessions: current.current.sessions.map(session => session.id === id ? { ...session, ...systemPromptPatch, title: previous.length || session.titleIsCustom || (session.title && session.title !== '新对话') ? session.title : prompt.slice(0, 30), updatedAt: Date.now(), entries: [...previous.map(entry => entry.continuable ? { ...entry, continuable: false } : entry), user, response], responseItems: historyBefore,
        ...(galleryEntry ? { galleryEntries: [...(session.galleryEntries || []), galleryEntry] } : {}) } : session) };
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      current.current = next;
      setSnapshot(next);
      await save(next);
      abort.signal.throwIfAborted();
      if (!active()) throw new Error('The active storage has changed.');
      if (reservedMessages) {
        if (transitionQueue.current !== reservedMessages) throw new Error('Queued messages were retrieved before sending.');
        transitionQueue.current = [];
        reservedPublished = true;
      }
      published = true;
      redo.current = { sessionId: id, entryId: response.id, previousHistory: historyBefore };
      const activeSession = current.current.sessions.find(item => item.id === id)!;
      const generateTitle = Boolean(sessionBeforeRun && !sessionBeforeRun.entries.length && !sessionBeforeRun.titleIsCustom
        && (sessionBeforeRun.titleIsCustom === false || sessionBeforeRun.title === '新对话' || sessionBeforeRun.title === prompt.trim().slice(0, 30)));
      const fallbackTitle = activeSession.title;
      await runnerRef.current([...previous, user], {
        signal: abort.signal,
        session: activeSession,
        history: historyBefore,
        generateTitle,
        onTitle: title => {
          const trimmed = title.trim();
          if (generateTitle && trimmed && active() && !abort.signal.aborted) modifySession(id, session =>
            !session.titleIsCustom && session.title === fallbackTitle && session.entries.some(entry => entry.id === response.id)
              ? { ...session, title: trimmed, updatedAt: Date.now() } : session);
        },
        shouldYield: () => queue.current.some(item => item.sessionId === id),
        onHistory: items => { if (active() && !abort.signal.aborted) modifySession(id, session => ({ ...session, responseItems: items,
          entries: session.entries.map(entry => entry.id === response.id ? { ...entry, responseItemCount: items.length,
            activity: orderResponseActivity(items.slice(items.map(item => Boolean(item && typeof item === 'object' && 'role' in item && item.role === 'user')).lastIndexOf(true) + 1), entry.activity || []) } : entry)
        })); },
        onUsage: request => { if (active()) modifySession(id, session => {
          const requests = [...session.requests.filter(item => item.id !== request.id), { ...request, entryId: response.id }];
          const turnRequests = requests.filter(item => item.entryId === response.id);
          const durationMs = turnRequests.reduce((total, item) => total + (item.durationMs || 0), 0);
          return { ...session, requests, entries: session.entries.map(entry => entry.id === response.id ? { ...entry, usage: sumUsage(turnRequests), durationMs: durationMs || undefined } : entry) };
        }); },
        onLimit: () => { if (active() && !abort.signal.aborted) updateResponse(entry => ({ ...entry, continuable: true })); },
        loadImage: imageId => storage.images?.loadImage(id, imageId) ?? Promise.resolve(null),
        saveImage: async (blob, name) => {
          abort.signal.throwIfAborted();
          if (!storage.images) throw new Error('Image storage is unavailable.');
          if (!blob.size || blob.size > 25 * 1024 * 1024) throw new Error('Invalid image size.');
          const image: SessionImage = { id: generateId(), name, type: imageMimeType(blob.type), size: blob.size };
          await storage.images.saveImage(id, image.id, blob);
          try {
            abort.signal.throwIfAborted();
            if (!active()) throw new Error('The active storage has changed.');
          } catch (error) {
            await storage.images.deleteImages([{ sessionId: id, imageId: image.id }]).catch(() => {});
            throw error;
          }
          updateResponse(entry => ({ ...entry, images: [...(entry.images || []), image] }));
          return image;
        },
        askQuestions: (questions, signal, askOptions) => {
          signal.throwIfAborted();
          if (!active()) return Promise.reject(new Error('The active storage has changed.'));
          const questionId = generateId();
          const rawTimeout = askOptions?.timeoutSeconds ?? 0;
          const timeoutSeconds = Number.isSafeInteger(rawTimeout) && rawTimeout > 0 ? rawTimeout : 0;
          return new Promise<AskQuestionsResult>((resolve, reject) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const clearTimer = () => {
              if (timer) {
                clearTimeout(timer);
                timer = null;
              }
            };
            const finish = (result: AskQuestionsResult) => {
              if (settled) return;
              settled = true;
              clearTimer();
              signal.removeEventListener('abort', onAbort);
              setPendingQuestion(prev => (prev?.id === questionId ? null : prev));
              resolve(result);
            };
            const scheduleTimer = () => {
              clearTimer();
              if (timeoutSeconds <= 0) return;
              timer = setTimeout(() => {
                finish({
                  cancelled: false,
                  timedOut: true,
                  message: `用户当前无法在 ${timeoutSeconds} 秒内完成交互，提问已超时。请基于现有上下文与默认方案继续执行。`,
                  answers: {}
                });
              }, timeoutSeconds * 1000);
            };
            const onAbort = () => {
              if (settled) return;
              settled = true;
              clearTimer();
              setPendingQuestion(prev => (prev?.id === questionId ? null : prev));
              reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', onAbort, { once: true });
            const touch = () => {
              if (settled) return;
              const now = Date.now();
              scheduleTimer();
              setPendingQuestion(prev => (prev?.id === questionId ? { ...prev, lastActivityAt: now } : prev));
            };
            scheduleTimer();
            setPendingQuestion({
              id: questionId,
              questions,
              timeoutSeconds,
              lastActivityAt: Date.now(),
              touch,
              resolve: finish
            });
          });
        },
        onText: text => { if (active() && !abort.signal.aborted) updateResponse(entry => {
          const activity = [...(entry.activity || [])];
          const last = activity.at(-1);
          if (last?.type === 'text') activity[activity.length - 1] = { ...last, text: last.text + text };
          else activity.push({ id: crypto.randomUUID(), type: 'text', text });
          return { ...entry, content: entry.content + text, activity };
        }); },
        onReasoning: (text, itemId) => { if (active() && !abort.signal.aborted) updateResponse(entry => ({
          ...entry, activity: appendReasoningActivity(entry.activity || [], text, itemId)
        })); },
        onTool: tool => { if (active() && !abort.signal.aborted) updateResponse(entry => ({ ...entry,
          tools: [...(entry.tools || []).filter(item => item.id !== tool.id), tool],
          activity: entry.activity?.some(item => item.type === 'tool' && item.toolId === tool.id) ? entry.activity : [...(entry.activity || []), { id: tool.id, type: 'tool', toolId: tool.id }]
        })); }
      });
      abort.signal.throwIfAborted();
      completed = true;
    } catch (error) {
      if (!published) {
        if (active()) { current.current = previousSnapshot; setSnapshot(previousSnapshot); }
        if (savedUploads.length) await storage.images?.deleteImages(savedUploads).catch(() => {});
        if (active() && reservedMessages && (reservedPublished || transitionQueue.current === reservedMessages)) {
          transitionQueue.current = [];
          setQueue([...reservedMessages, ...queue.current]);
        }
        if (!abort.signal.aborted || (reportStaleFailure && generation.current !== targetGeneration)) throw error;
      }
      if (active() && abort.signal.aborted) {
        const source = typeof abort.signal.reason === 'string' ? abort.signal.reason : 'user_stop';
        const message = optionsRef.current?.interruptionMessage?.(source) ?? '已停止。';
        updateResponse(entry => ({ ...entry, content: `${entry.content}${entry.content ? '\n\n' : ''}${message}`, activity: [...(entry.activity || []), { id: crypto.randomUUID(), type: 'text', text: message }], tools: entry.tools?.map(tool => tool.status === 'running' ? { ...tool, status: 'error', result: message } : tool) }));
      }
      else if (active() && published) setExecutionError({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (active()) {
        if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
        try { await save(current.current); } catch { finalSaved = false; }
      }
      if (request.current === abort) request.current = null;
      if (active()) {
        setPendingQuestion(null);
        setBusy(false);
      }
    }
    if (completed && finalSaved && !abort.signal.aborted && active() && queue.current.some(item => item.sessionId === id) && current.current.activeSessionId === id) {
      const pending = queue.current.filter(item => item.sessionId === id);
      setQueue(queue.current.filter(item => item.sessionId !== id));
      transitionQueue.current = pending;
      const session = current.current.sessions.find(item => item.id === id);
      if (session) {
        try {
          await run(pending.map(item => item.prompt).join('\n'), session.entries, pending.flatMap(item => item.attachments), undefined, false, undefined, undefined, pending);
        } catch (error) {
          if (active()) {
            setExecutionError({ message: error instanceof Error ? error.message : String(error) });
          }
        }
      }
    }
  };
  const session = snapshot.sessions.find(item => item.id === snapshot.activeSessionId) || snapshot.sessions[0];
  const previousUserIndex = session.entries.map(entry => entry.role).lastIndexOf('user');
  const canRedo = previousUserIndex >= 0 && session.entries.at(-1)?.role === 'assistant';
  const regenerate = async () => {
    const checkpoint = redo.current;
    const active = current.current.sessions.find(item => item.id === current.current.activeSessionId);
    if (!active || regeneration.current || request.current || savingRef.current || loadingRef.current || loadError || active.entries.at(-1)?.role !== 'assistant') return;
    const index = active.entries.map(entry => entry.role).lastIndexOf('user');
    if (index < 0) return;
    const user = active.entries[index];
    const previous = active.entries.slice(0, index);
    const history = active.responseItems ?? [];
    const previousAssistant = [...previous].reverse().find(entry => entry.role === 'assistant');
    const marker = previousAssistant?.responseItemCount;
    const historyBefore = checkpoint?.sessionId === active.id && checkpoint.entryId === active.entries.at(-1)?.id
      ? checkpoint.previousHistory
      : history.slice(0, marker !== undefined && marker >= 0 && marker <= history.length ? marker : 0);
    const snapshotBeforeLoad = current.current;
    const targetGeneration = generation.current;
    const lock = { cancelled: false };
    regeneration.current = lock;
    setBusy(true);
    setExecutionError(null);
    let approved = false;
    try {
      const attachments = await Promise.all((user.images ?? []).map(async image => {
        const blob = await storage.images?.loadImage(active.id, image.id);
        if (!blob) throw new Error(`Image attachment not found: ${image.name}`);
        return { image, blob };
      }));
      if (lock.cancelled || !mounted.current || generation.current !== targetGeneration || current.current !== snapshotBeforeLoad || request.current || savingRef.current) return;
      const assistantEntry = active.entries.at(-1)!;
      const beforeRegenerate = optionsRef.current?.beforeRegenerate;
      const allowed = beforeRegenerate ? await beforeRegenerate({ ...structuredClone({ session: active, userEntry: user, assistantEntry }), confirm }) : true;
      if (lock.cancelled) {
        if (mounted.current && beforeRegenerate) setExecutionError({ message: 'Regeneration was stopped during host validation. Host side effects may not have been rolled back.' });
        return;
      }
      if (!mounted.current || generation.current !== targetGeneration || current.current !== snapshotBeforeLoad || request.current || savingRef.current) {
        if (mounted.current) setExecutionError({ message: 'Conversation or storage changed during regeneration. Host side effects may not have been rolled back.' });
        return;
      }
      if (!allowed) return;
      approved = true;
      const preservedPlaceholders = user.placeholders?.length
        ? {
            rawContent: user.rawContent ?? user.content,
            sentContent: user.sentContent,
            placeholders: structuredClone(user.placeholders)
          }
        : undefined;
      regeneration.current = null;
      await run(user.rawContent ?? user.content, previous, attachments, historyBefore, true, active.entries.at(-1), preservedPlaceholders, undefined, true);
      if (mounted.current && generation.current !== targetGeneration) setExecutionError({ message: 'Storage changed during regeneration. Host side effects may not have been rolled back.' });
    } catch (error) {
      if (mounted.current) setExecutionError({ message: `${error instanceof Error ? error.message : String(error)}${(approved && optionsRef.current?.beforeRegenerate) || generation.current !== targetGeneration ? ' Host side effects may not have been rolled back.' : ''}` });
    } finally {
      if (regeneration.current === lock) {
        regeneration.current = null;
        if (mounted.current) setBusy(false);
      }
    }
  };

  const startSession = async (sessionOptions?: StartSessionOptions): Promise<string | void> => {
    if (regeneration.current || request.current || savingRef.current) return;
    redo.current = null;
    const targetGeneration = generation.current;
    let next = createSession(sessionOptions);
    if (
      sessionOptions?.systemPrompt &&
      isPlaceholdersEnabled(optionsRef.current?.placeholders, optionsRef.current?.features)
    ) {
      const resolvedSystem = await resolvePlaceholders(
        sessionOptions.systemPrompt,
        optionsRef.current?.placeholders,
        next.id,
        optionsRef.current?.features,
        'system'
      );
      if (!mounted.current || generation.current !== targetGeneration || regeneration.current) return;
      if (resolvedSystem.placeholders.length) {
        next = {
          ...next,
          systemPrompt: resolvedSystem.rawContent,
          sentSystemPrompt: resolvedSystem.sentContent,
          systemPromptPlaceholders: resolvedSystem.placeholders
        };
      }
    }
    update({ sessions: [next, ...current.current.sessions], activeSessionId: next.id }, true);
    setExecutionError(null);
    const initial = sessionOptions?.initialPrompt?.trim();
    if (initial && sessionOptions?.autoSend !== false) {
      await run(sessionOptions!.initialPrompt!, []);
    }
    return next.id;
  };

  const setSessionTools = async (toolNames: string[] | undefined, sessionId?: string): Promise<void> => {
    if (regeneration.current || savingRef.current) return;
    const targetId = sessionId ?? current.current.activeSessionId;
    if (!current.current.sessions.some(item => item.id === targetId)) return;
    const normalized = toolNames === undefined ? undefined : [...new Set(toolNames.map(name => name.trim()).filter(Boolean))];
    modifySession(targetId, item => {
      const updated: AssistantSession = { ...item, updatedAt: Date.now() };
      if (normalized === undefined) delete updated.enabledTools;
      else updated.enabledTools = normalized;
      return updated;
    }, true);
  };

  return {
    entries: session.entries, sessions: snapshot.sessions, activeSessionId: snapshot.activeSessionId,
    busy, loading, saving, loadError, keyError: false, configError, executionError, confirmation, pendingQuestion,
    messageQueueEnabled: options?.messageQueue === true,
    queuedMessages: queuedMessages.filter(item => item.sessionId === snapshot.activeSessionId),
    removeQueuedMessage: id => { if (!regeneration.current) setQueue(queue.current.filter(item => item.id !== id)); },
    takeQueuedMessages: () => {
      if (regeneration.current) return [];
      const id = current.current.activeSessionId;
      const pending = [...transitionQueue.current.filter(item => item.sessionId === id), ...queue.current.filter(item => item.sessionId === id)];
      transitionQueue.current = transitionQueue.current.filter(item => item.sessionId !== id);
      setQueue(queue.current.filter(item => item.sessionId !== id));
      return pending;
    },
    flush: async () => {
      if (regeneration.current || request.current || savingRef.current || loadingRef.current || loadError) throw new Error('Cannot flush while the assistant is busy or storage is unavailable.');
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      await save(current.current);
      if (lastSaveError.current !== null) {
        const previous = lastSaveError.current;
        lastSaveError.current = null;
        setConfigError(error => error === previous ? '' : error);
      }
    },
    confirm,
    canRegenerate: !busy && !loading && !saving && !loadError && canRedo,
    send: async (prompt, attachments = []) => {
      if (regeneration.current) return;
      const active = current.current.sessions.find(item => item.id === current.current.activeSessionId);
      if (request.current && active) {
        if (optionsRef.current?.messageQueue !== true) return;
        if (attachments.length && !storage.images) throw new Error('Image storage is unavailable.');
        setQueue([...queue.current, { id: generateId(), sessionId: active.id, prompt, attachments }]);
        return;
      }
      if (active) {
        const pending = queue.current.filter(item => item.sessionId === active.id);
        if (!pending.length) { await run(prompt, active.entries, attachments); return; }
        setQueue(queue.current.filter(item => item.sessionId !== active.id));
        transitionQueue.current = pending;
        try {
          await run([...pending.map(item => item.prompt), prompt].join('\n'), active.entries, [...pending.flatMap(item => item.attachments), ...attachments], undefined, false, undefined, undefined, pending);
        } catch (error) {
          throw error;
        }
      }
    },
    stop: source => {
      if (regeneration.current) regeneration.current.cancelled = true;
      request.current?.abort(source ?? 'user_stop');
    },
    newSession: startSession,
    startSession,
    setSessionTools,
    selectSession: async id => { if (!regeneration.current && !request.current && !savingRef.current && current.current.sessions.some(item => item.id === id)) { redo.current = null; update({ ...current.current, activeSessionId: id }, true); setExecutionError(null); } },
    renameSession: async (id, title) => { if (!regeneration.current) modifySession(id, item => ({ ...item, title, titleIsCustom: true, updatedAt: Date.now() }), true); },
    deleteSession: async id => {
      if (regeneration.current || request.current || savingRef.current) return;
      const targetGeneration = generation.current;
      const remaining = current.current.sessions.filter(item => item.id !== id);
      if (!remaining.length) remaining.push(createSession());
      const next = { sessions: remaining, activeSessionId: current.current.activeSessionId === id ? remaining[0].id : current.current.activeSessionId };
      savingRef.current = true; setSaving(true);
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      try {
        await save(next);
        if (!mounted.current || generation.current !== targetGeneration) return;
        current.current = next; setSnapshot(next);
        setQueue(queue.current.filter(item => item.sessionId !== id));
        await storage.images?.deleteSessionImages(id);
      } catch (error) { if (mounted.current && generation.current === targetGeneration) setConfigError(error instanceof Error ? error.message : 'Unable to delete session.'); }
      finally { if (mounted.current && generation.current === targetGeneration) { savingRef.current = false; setSaving(false); } }
    },
    ...(storage.images ? { deleteImages: async (images: { sessionId: string; imageId: string }[]) => {
      if (regeneration.current || request.current || savingRef.current) return false;
      const targetGeneration = generation.current;
      const keys = new Set(images.map(image => `${image.sessionId}:${image.imageId}`));
      const next = { ...current.current, sessions: current.current.sessions.map(item => {
        const cleanParts = (parts: unknown[]) => parts.map(part => {
          if (!part || typeof part !== 'object') return part;
          const image = part as { type?: string; image_url?: string };
          return image.type === 'input_image' && image.image_url?.startsWith('attachment://') && keys.has(`${item.id}:${image.image_url.slice('attachment://'.length)}`)
            ? { type: 'input_text', text: '[Chat image deleted by user]' } : part;
        });
        return { ...item, entries: item.entries.map(entry => ({ ...entry,
          images: entry.images?.filter(image => !keys.has(`${item.id}:${image.id}`)),
          tools: entry.tools?.map(tool => tool.image && keys.has(`${item.id}:${tool.image.id}`) ? { ...tool, image: undefined } : tool)
        })), galleryEntries: item.galleryEntries?.map(entry => ({ ...entry,
          images: entry.images?.filter(image => !keys.has(`${item.id}:${image.id}`)),
          tools: entry.tools?.filter(tool => !tool.image || !keys.has(`${item.id}:${tool.image.id}`))
        })).filter(entry => entry.images?.length || entry.tools?.some(tool => tool.image)), responseItems: item.responseItems?.map(value => {
          if (!value || typeof value !== 'object') return value;
          const record = value as Record<string, unknown>;
          return { ...record, ...(Array.isArray(record.content) ? { content: cleanParts(record.content) } : {}),
            ...(record.type === 'function_call_output' && Array.isArray(record.output) ? { output: cleanParts(record.output) } : {}) };
        }) };
      }) };
      savingRef.current = true; setSaving(true);
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
      try {
        await save(next);
        if (!mounted.current || generation.current !== targetGeneration) return false;
        current.current = next; setSnapshot(next);
        await storage.images!.deleteImages(images);
        return true;
      } catch (error) { if (mounted.current && generation.current === targetGeneration) setConfigError(error instanceof Error ? error.message : 'Unable to delete images.'); return false; }
      finally { if (mounted.current && generation.current === targetGeneration) { savingRef.current = false; setSaving(false); } }
    } } : {}),
    reloadConfig: async () => { if (!regeneration.current) await reload(); },
    clearExecutionError: () => setExecutionError(null),
    retry: async () => {
      await regenerate();
    },
    regenerate
  };
}