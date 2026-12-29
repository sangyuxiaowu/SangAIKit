import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronRight, LoaderCircle, Play, RotateCcw, Square, Wand2 } from 'lucide-react';
import { runAssistantTask, type AssistantSession, type AssistantSnapshot, type AssistantStorage, type RegisteredTool, type ToolEvent } from '../src';
import type { AssistantRunner } from '../src/useAssistant';

const HISTORY_STORAGE_KEY = 'sang-ai-kit-demo-headless-history-v1';
const HISTORY_SESSION_ID = 'demo-headless-session';
const DEFAULT_PROMPT = '读取第一章内容，归纳当前章节的悬念。';
const DEFAULT_SYSTEM_PROMPT = '你是小说编辑助理。请用简洁的中文回答，并优先依据工具返回的资料。';

function createInitialSnapshot(): AssistantSnapshot {
  const session: AssistantSession = {
    id: HISTORY_SESSION_ID,
    title: '无头任务演示会话',
    updatedAt: Date.now(),
    entries: [],
    requests: [],
    responseItems: []
  };
  return { sessions: [session], activeSessionId: session.id };
}

const historyStorage: AssistantStorage = {
  async load() {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    return raw ? JSON.parse(raw) as AssistantSnapshot : createInitialSnapshot();
  },
  async save(snapshot) {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(snapshot));
  }
};

function getToolArguments(name: string): Record<string, unknown> {
  if (name === 'read_chapter_content') return { chapterNumber: 1 };
  if (name === 'query_novel_outline') return { volume: '第一卷' };
  if (name === 'query_character_sheet') return { name: '张三' };
  return {};
}

function getToolLabel(tool: RegisteredTool): string {
  if (typeof tool.label === 'string') return tool.label;
  if (Array.isArray(tool.label)) return tool.label[0];
  if (tool.label) return tool.label.zh;
  return tool.name;
}

interface DemoHeadlessTasksProps {
  tools: RegisteredTool[];
  showSettingsButton: boolean;
  onShowSettingsButtonChange: (show: boolean) => void;
}

export default function DemoHeadlessTasks({
  tools,
  showSettingsButton,
  onShowSettingsButtonChange
}: DemoHeadlessTasksProps) {
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [enabledTools, setEnabledTools] = useState<string[]>(['read_chapter_content']);
  const [recordInHistory, setRecordInHistory] = useState(false);
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [toolEvents, setToolEvents] = useState<ToolEvent[]>([]);
  const [historyEntries, setHistoryEntries] = useState<AssistantSession['entries']>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void historyStorage.load()
      .then(snapshot => setHistoryEntries(snapshot?.sessions.find(session => session.id === HISTORY_SESSION_ID)?.entries ?? []))
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  const runner = useMemo<AssistantRunner>(() => async (messages, events) => {
    const currentPrompt = messages.at(-1)?.content ?? '';
    const permitted = new Set(events.session.enabledTools ?? []);
    const outputs: Array<{ id: string; name: string; arguments: string; output: string }> = [];

    for (const tool of tools.filter(candidate => permitted.has(candidate.name))) {
      events.signal.throwIfAborted();
      const args = getToolArguments(tool.name);
      const id = `headless-${crypto.randomUUID()}`;
      const startedAt = Date.now();
      const event: ToolEvent = { id, name: tool.name, arguments: JSON.stringify(args), status: 'running', startedAt };
      setToolEvents(previous => [...previous.filter(item => item.id !== id), event]);
      events.onTool(event);
      try {
        const result = await tool.execute(args, events.signal);
        const output = JSON.stringify(result) ?? 'null';
        const completed: ToolEvent = { ...event, status: 'success', durationMs: Date.now() - startedAt, result: output };
        setToolEvents(previous => [...previous.filter(item => item.id !== id), completed]);
        events.onTool(completed);
        outputs.push({ id, name: tool.name, arguments: JSON.stringify(args), output });
      } catch (reason) {
        const failed: ToolEvent = {
          ...event,
          status: 'error',
          durationMs: Date.now() - startedAt,
          result: reason instanceof Error ? reason.message : String(reason)
        };
        setToolEvents(previous => [...previous.filter(item => item.id !== id), failed]);
        events.onTool(failed);
        throw reason;
      }
    }

    const response = [
      '本地模拟 runner 已完成无面板交互（未调用外部模型）。',
      `任务输入：${currentPrompt}`,
      `系统提示词：${events.session.systemPrompt?.trim() || '（未设置）'}`,
      `本次工具白名单：${[...permitted].join('、') || '（无工具）'}`,
      ...(outputs.length ? [`工具结果：\n${outputs.map(item => `${item.name}: ${item.output}`).join('\n')}`] : [])
    ].join('\n\n');

    for (let index = 0; index < response.length; index += 48) {
      events.signal.throwIfAborted();
      await new Promise(resolve => window.setTimeout(resolve, 12));
      events.onText(response.slice(index, index + 48));
    }

    events.onHistory([
      ...events.history,
      { role: 'user', content: currentPrompt },
      ...outputs.flatMap(item => [
        { type: 'function_call', call_id: item.id, name: item.name, arguments: item.arguments },
        { type: 'function_call_output', call_id: item.id, output: item.output }
      ]),
      { role: 'assistant', content: response }
    ]);
    const createdAt = Date.now();
    events.onUsage({
      id: `headless-usage-${crypto.randomUUID()}`,
      endpoint: 'local://demo',
      model: 'local-demo',
      createdAt,
      completedAt: createdAt,
      durationMs: 1,
      status: 'completed',
      usage: { inputTokens: currentPrompt.length, outputTokens: response.length, totalTokens: currentPrompt.length + response.length }
    });
  }, [tools]);

  const refreshHistory = async () => {
    const snapshot = await historyStorage.load();
    setHistoryEntries(snapshot?.sessions.find(session => session.id === HISTORY_SESSION_ID)?.entries ?? []);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setOutput('');
    setError('');
    setToolEvents([]);
    try {
      const result = await runAssistantTask({
        runner,
        prompt,
        systemPrompt,
        enabledTools,
        recordInHistory,
        ...(recordInHistory ? { storage: historyStorage, sessionId: HISTORY_SESSION_ID } : {}),
        signal: controller.signal,
        onText: chunk => setOutput(previous => previous + chunk)
      });
      setOutput(result);
      if (recordInHistory) await refreshHistory();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const clearHistory = async () => {
    try {
      const snapshot = createInitialSnapshot();
      await historyStorage.save(snapshot);
      setHistoryEntries([]);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <section className="demo-headless" aria-label="无头 AI 任务接入演示">
      <header className="demo-headless-header">
        <div>
          <span className="demo-section-kicker">HEADLESS TASKS / HOST-OWNED UI</span>
          <h2>不展示 AI 面板，也能完成一次 AI 交互</h2>
          <p>调用方提供提示词和工具白名单，把结果直接渲染在宿主页面；整个演示使用本地 runner，不需要 API Key。</p>
        </div>
        <label className="demo-headless-settings-toggle">
          <input
            type="checkbox"
            aria-label="显示面板设置入口"
            checked={showSettingsButton}
            onChange={event => onShowSettingsButtonChange(event.target.checked)}
          />
          <span>面板显示设置入口</span>
        </label>
      </header>

      <div className="demo-headless-modes">
        <article>
          <span className="demo-headless-mode-icon"><Wand2 size={15} /></span>
          <div><strong>宿主 UI 负责交互</strong><small>runAssistantTask 返回文本，可用 onText 实时更新自己的界面。</small></div>
        </article>
        <article>
          <span className="demo-headless-mode-icon"><Check size={15} /></span>
          <div><strong>按需记录历史</strong><small>默认不读写历史；开启后成功结果追加到专用演示会话。</small></div>
        </article>
      </div>

      <div className="demo-headless-grid">
        <form className="demo-headless-card demo-headless-form" onSubmit={event => void submit(event)}>
          <div className="demo-headless-card-heading">
            <div><span>01 / REQUEST</span><h3>配置本次调用</h3></div>
            <span className="demo-headless-local-badge">本地模拟</span>
          </div>
          <label>
            <span>用户输入</span>
            <textarea aria-label="无头任务输入" value={prompt} onChange={event => setPrompt(event.target.value)} rows={3} />
          </label>
          <label>
            <span>本次系统提示词</span>
            <textarea aria-label="无头任务系统提示词" value={systemPrompt} onChange={event => setSystemPrompt(event.target.value)} rows={3} />
          </label>
          <fieldset className="demo-headless-tool-list">
            <legend>启用工具（按名称形成白名单）</legend>
            {tools.map(tool => (
              <label key={tool.name}>
                <input
                  type="checkbox"
                  aria-label={`启用工具：${tool.name}`}
                  checked={enabledTools.includes(tool.name)}
                  onChange={event => setEnabledTools(previous =>
                    event.target.checked
                      ? [...previous, tool.name]
                      : previous.filter(name => name !== tool.name)
                  )}
                />
                <span><strong>{getToolLabel(tool)}</strong><small>{tool.name}</small></span>
              </label>
            ))}
          </fieldset>
          <label className="demo-headless-history-toggle">
            <input type="checkbox" aria-label="将交互计入历史" checked={recordInHistory} onChange={event => setRecordInHistory(event.target.checked)} />
            <span><strong>把本次交互计入历史</strong><small>写入「无头任务演示会话」，供后续调用携带上下文。</small></span>
          </label>
          <div className="demo-headless-form-actions">
            <button type="submit" disabled={running || !prompt.trim()}>
              {running ? <LoaderCircle size={15} className="demo-spin" /> : <Play size={14} />}
              {running ? '处理中…' : '执行无头任务'}
            </button>
            {running && <button type="button" className="demo-headless-cancel" onClick={() => abortRef.current?.abort()}><Square size={13} /> 停止</button>}
          </div>
        </form>

        <section className="demo-headless-card demo-headless-result" aria-label="宿主 UI 的交互结果">
          <div className="demo-headless-card-heading">
            <div><span>02 / HOST OUTPUT</span><h3>宿主自己的结果视图</h3></div>
            {output && <span className="demo-headless-complete">已完成</span>}
          </div>
          {toolEvents.length > 0 && (
            <div className="demo-headless-tool-events" aria-label="工具执行状态">
              {toolEvents.map(tool => (
                <div key={tool.id} data-status={tool.status}>
                  <Wand2 size={13} /><strong>{tool.name}</strong><span>{tool.status === 'success' ? '已完成' : tool.status === 'error' ? '失败' : '执行中'}</span>
                </div>
              ))}
            </div>
          )}
          {error ? <div className="demo-headless-error" role="alert">{error}</div> : (
            <pre className="demo-headless-output" aria-live="polite">{output || '执行后，模型文本会直接呈现在这里；不需要挂载 AiAssistant 面板。'}</pre>
          )}
          <div className="demo-headless-code">
            <span>API 调用形态</span>
            <code>runAssistantTask({'{'} prompt, systemPrompt, enabledTools, recordInHistory, onText {'}'})</code>
          </div>
        </section>
      </div>

      <section className="demo-headless-card demo-headless-history" aria-label="无头任务历史记录">
        <div className="demo-headless-card-heading">
          <div><span>03 / OPTIONAL HISTORY</span><h3>本地演示会话 · {historyEntries.length} 条记录</h3></div>
          <button type="button" className="demo-reset" disabled={!historyEntries.length} onClick={() => void clearHistory()}>
            <RotateCcw size={12} /> 清空历史
          </button>
        </div>
        {historyEntries.length ? (
          <div className="demo-headless-history-list">
            {historyEntries.slice(-4).map(entry => (
              <article key={entry.id} data-role={entry.role}>
                <span>{entry.role === 'user' ? 'USER' : 'ASSISTANT'}</span>
                <p>{entry.content || '（无文本内容）'}</p>
              </article>
            ))}
          </div>
        ) : <p className="demo-headless-empty-history">尚无记录。取消勾选历史选项运行任务，右侧结果仍会显示，但这里不会新增记录。</p>}
        {running && <span className="demo-headless-running-note"><LoaderCircle size={12} className="demo-spin" /> 任务运行中</span>}
        {!running && <span className="demo-headless-next"><ChevronRight size={12} /> 默认不留痕 · 仅在调用方允许时写入会话</span>}
      </section>
    </section>
  );
}
