// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import AiAssistant from '../src/AiAssistant';
import { useAssistant, type AssistantStorage } from '../src/useAssistant';
import type { AskQuestionsResult } from '../src/askQuestions';
import { DEFAULT_AI_FEATURES } from '../src/features';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

function createMemoryStorage(): AssistantStorage {
  let saved: unknown = null;
  return {
    async load() {
      return saved as never;
    },
    async save(snapshot) {
      saved = structuredClone(snapshot);
    }
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

it('renders multi-question AskQuestionsPanel, supports options and custom replies, and resolves answers', async () => {
  let capturedResult: AskQuestionsResult | undefined;
  let capturedAbort = false;
  const storage = createMemoryStorage();

  function Harness() {
    const assistant = useAssistant(async (_entries, events) => {
      try {
        capturedResult = await events.askQuestions(
          [
            {
              header: '框架',
              question: '请选择前端框架',
              options: [
                { label: 'React', description: '生态丰富', recommended: true },
                { label: 'Vue', description: '渐进式框架' }
              ]
            },
            {
              header: '特性',
              question: '需要哪些特性？',
              multiSelect: true,
              options: [
                { label: 'TypeScript', recommended: true },
                { label: 'SSR' }
              ]
            },
            {
              header: '备注',
              question: '请输入其他补充说明'
            }
          ],
          events.signal
        );
        events.onText(capturedResult.cancelled ? '已取消' : '已收到全部回答');
      } catch (err) {
        if (events.signal.aborted) capturedAbort = true;
        throw err;
      }
    }, storage);

    return (
      <AiAssistant
        assistant={assistant}
        floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
        language="zh"
        open={true}
        title="AI 助手"
        emptyTitle="就绪"
        emptyDescription="输入内容"
        quickSnippets={[]}
        features={{ ...DEFAULT_AI_FEATURES, askQuestions: true }}
        active={{ model: { label: 'test-model', supportsVision: false } }}
        loadImage={async () => null}
        createImageUpload={async () => {
          throw new Error('unused');
        }}
        imageModelForTool={() => undefined}
        sumUsage={() => undefined}
        renderMarkdown={text => <p>{text}</p>}
        renderUsage={() => null}
        renderModelControls={() => null}
        renderSettings={() => null}
      />
    );
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="发送消息"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '帮我选型');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const sendBtn = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => {
      sendBtn.click();
    });

    // Question 1: React is pre-selected as recommended; verify step badge & recommended tag
    const dialog = host.querySelector('.cf-ai-ask');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('1 / 3');
    expect(dialog?.textContent).toContain('推荐');

    // Click Next to go to Question 2
    const nextBtn1 = Array.from(dialog!.querySelectorAll('button')).find(b => b.textContent?.includes('下一题'))!;
    await act(async () => {
      nextBtn1.click();
    });
    expect(host.querySelector('.cf-ai-ask')?.textContent).toContain('2 / 3');

    // Question 2: TypeScript is pre-selected; also select SSR and type custom reply
    const ssrBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.cf-ai-ask-option')).find(b =>
      b.textContent?.includes('SSR')
    )!;
    await act(async () => {
      ssrBtn.click();
    });
    const customInput = host.querySelector<HTMLInputElement>('.cf-ai-ask-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(customInput, '需要单元测试');
      customInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Click Next to go to Question 3
    const nextBtn2 = Array.from(host.querySelectorAll<HTMLButtonElement>('.cf-ai-ask button')).find(b => b.textContent?.includes('下一题'))!;
    await act(async () => {
      nextBtn2.click();
    });
    expect(host.querySelector('.cf-ai-ask')?.textContent).toContain('3 / 3');

    // Question 3: Freeform textarea
    const freeformTextarea = host.querySelector<HTMLTextAreaElement>('.cf-ai-ask-textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(freeformTextarea, '越快越好');
      freeformTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Submit
    const submitBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.cf-ai-ask button')).find(b => b.textContent?.includes('提交回复'))!;
    await act(async () => {
      submitBtn.click();
    });

    expect(host.querySelector('.cf-ai-ask')).toBeNull();
    expect(capturedAbort).toBe(false);
    expect(capturedResult).toEqual({
      cancelled: false,
      answers: {
        框架: { selected: ['React'] },
        特性: { selected: ['TypeScript', 'SSR'], freeText: '需要单元测试' },
        备注: { selected: [], freeText: '越快越好' }
      }
    });
    expect(host.textContent).toContain('已收到全部回答');
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

it('supports cancelling AskQuestionsPanel and returns cancelled=true', async () => {
  let capturedResult: AskQuestionsResult | undefined;
  const storage = createMemoryStorage();

  function Harness() {
    const assistant = useAssistant(async (_entries, events) => {
      capturedResult = await events.askQuestions(
        [{ header: '确认', question: '继续吗？', options: [{ label: '是' }, { label: '否' }] }],
        events.signal
      );
      events.onText(capturedResult.cancelled ? '用户取消了提问' : '继续');
    }, storage);

    return (
      <AiAssistant
        assistant={assistant}
        floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
        language="zh"
        open={true}
        title="AI 助手"
        emptyTitle="就绪"
        emptyDescription="输入内容"
        quickSnippets={[]}
        features={{ ...DEFAULT_AI_FEATURES, askQuestions: true }}
        active={{ model: { label: 'test-model', supportsVision: false } }}
        loadImage={async () => null}
        createImageUpload={async () => {
          throw new Error('unused');
        }}
        imageModelForTool={() => undefined}
        sumUsage={() => undefined}
        renderMarkdown={text => <p>{text}</p>}
        renderUsage={() => null}
        renderModelControls={() => null}
        renderSettings={() => null}
      />
    );
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="发送消息"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '开始');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    const cancelBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('.cf-ai-ask button')).find(b => b.textContent?.trim() === '取消')!;
    await act(async () => {
      cancelBtn.click();
    });

    expect(host.querySelector('.cf-ai-ask')).toBeNull();
    expect(capturedResult).toEqual({ cancelled: true, answers: {} });
    expect(host.textContent).toContain('用户取消了提问');
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

it('resolves with timedOut=true when user does not interact before timeoutSeconds and resets on touch', async () => {
  vi.useFakeTimers();
  let capturedResult: AskQuestionsResult | undefined;
  const storage = createMemoryStorage();

  function Harness() {
    const assistant = useAssistant(async (_entries, events) => {
      capturedResult = await events.askQuestions(
        [{ header: '风格', question: '选择风格', options: [{ label: 'A' }, { label: 'B' }] }],
        events.signal,
        { timeoutSeconds: 5 }
      );
      events.onText(capturedResult.timedOut ? '提问已超时' : '已回答');
    }, storage);

    return (
      <AiAssistant
        assistant={assistant}
        floating={{ minimized: false, setMinimized: () => {}, resizeByKeyboard: () => {} }}
        language="zh"
        open={true}
        title="AI 助手"
        emptyTitle="就绪"
        emptyDescription="输入内容"
        quickSnippets={[]}
        features={{ ...DEFAULT_AI_FEATURES, askQuestions: true }}
        active={{ model: { label: 'test-model', supportsVision: false } }}
        loadImage={async () => null}
        createImageUpload={async () => {
          throw new Error('unused');
        }}
        imageModelForTool={() => undefined}
        sumUsage={() => undefined}
        renderMarkdown={text => <p>{text}</p>}
        renderUsage={() => null}
        renderModelControls={() => null}
        renderSettings={() => null}
      />
    );
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="发送消息"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '开始');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    expect(host.querySelector('.cf-ai-ask-countdown')?.textContent).toContain('5s');

    // Advance 3s, then interact with an option to reset the inactivity timer
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    const optionB = Array.from(host.querySelectorAll<HTMLButtonElement>('.cf-ai-ask-option')).find(b =>
      b.textContent?.includes('B')
    )!;
    await act(async () => {
      optionB.click();
    });

    // After another 3s (total 6s since start, 3s since interaction), it should still be open
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(host.querySelector('.cf-ai-ask')).toBeTruthy();

    // Advance remaining 2s without interaction -> times out
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });

    expect(host.querySelector('.cf-ai-ask')).toBeNull();
    expect(capturedResult?.timedOut).toBe(true);
    expect(capturedResult?.cancelled).toBe(false);
    expect(capturedResult?.message).toContain('5 秒');
    expect(host.textContent).toContain('提问已超时');
  } finally {
    vi.useRealTimers();
    await act(async () => {
      root.unmount();
    });
  }
});

it('shows pending question reminder in minimized capsule and expands on click', async () => {
  const storage = createMemoryStorage();

  function Harness() {
    const [minimized, setMinimized] = useState(true);
    const assistant = useAssistant(async (_entries, events) => {
      await events.askQuestions(
        [{ header: '确认', question: '请确认是否继续生成？', options: [{ label: '继续' }] }],
        events.signal
      );
      events.onText('done');
    }, storage);

    return (
      <div>
        <button
          type="button"
          data-testid="trigger-send"
          onClick={() => {
            void assistant.send('触发提问');
          }}
        />
        <AiAssistant
          assistant={assistant}
          floating={{ minimized, setMinimized, resizeByKeyboard: () => {} }}
          language="zh"
          open={true}
          title="AI 助手"
          emptyTitle="就绪"
          emptyDescription="输入内容"
          quickSnippets={[]}
          features={{ ...DEFAULT_AI_FEATURES, askQuestions: true }}
          active={{ model: { label: 'test-model', supportsVision: false } }}
          loadImage={async () => null}
          createImageUpload={async () => {
            throw new Error('unused');
          }}
          imageModelForTool={() => undefined}
          sumUsage={() => undefined}
          renderMarkdown={text => <p>{text}</p>}
          renderUsage={() => null}
          renderModelControls={() => null}
          renderSettings={() => null}
        />
      </div>
    );
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  try {
    await act(async () => {
      root.render(<Harness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="trigger-send"]')!.click();
    });

    // Minimize the panel while the question is pending (simulates user minimizing to capsule)
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="最小化"]')!.click();
    });

    const panel = host.querySelector('.cf-ai-panel');
    expect(panel?.classList.contains('cf-ai-minimized')).toBe(true);
    expect(panel?.classList.contains('has-pending-question')).toBe(true);
    expect(host.querySelector('.cf-ai-avatar-badge')).toBeTruthy();

    const reminderBtn = host.querySelector<HTMLButtonElement>('.cf-ai-minimized-question')!;
    expect(reminderBtn.textContent).toContain('待回复');
    expect(reminderBtn.textContent).toContain('请确认是否继续生成？');

    // Clicking the minimized reminder expands the panel and reveals AskQuestionsPanel
    await act(async () => {
      reminderBtn.click();
    });
    expect(host.querySelector('.cf-ai-panel')?.classList.contains('cf-ai-minimized')).toBe(false);
    expect(host.querySelector('.cf-ai-ask')).toBeTruthy();
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});
