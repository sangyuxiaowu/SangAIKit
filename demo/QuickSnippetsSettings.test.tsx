// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import AiSettings from '../src/AiSettings';
import { createEndpoint, createModel, DEFAULT_SETTINGS, normalizeConfig, resolveSelection } from '../src/modelConfig';
import type { AiConfig, QuickSnippet } from '../src/settingsTypes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Element.prototype.scrollIntoView = vi.fn();

let cleanup = () => {};
afterEach(() => {
  cleanup();
});

function createBaseConfig(quickSnippets: (string | QuickSnippet)[]): AiConfig {
  const endpoint = createEndpoint('openai');
  return {
    endpoints: [endpoint],
    imageModels: [],
    activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id },
    systemPrompt: DEFAULT_SETTINGS.systemPrompt,
    quickSnippets,
    skills: []
  };
}

function setFieldValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function setup(
  quickSnippets: (string | QuickSnippet)[],
  recommendedSnippets: (string | QuickSnippet)[] = []
) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const config = createBaseConfig(quickSnippets);
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onBack = vi.fn();

  act(() => {
    root.render(
      <AiSettings
        config={config}
        onSave={onSave}
        onBack={onBack}
        english={false}
        showAutoConversationTitle
        store={{ loadConfig: async () => config }}
        onKeyChanged={async () => {}}
        createEndpoint={createEndpoint}
        createModel={createModel}
        normalizeConfig={normalizeConfig}
        resolveSelection={resolveSelection}
        defaults={{ ...DEFAULT_SETTINGS, quickSnippets: ['默认短语'] }}
        recommendedSnippets={recommendedSnippets}
      />
    );
  });

  cleanup = () => {
    act(() => root.unmount());
    container.remove();
  };

  const snippetsTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    .find(tab => tab.textContent?.includes('快捷短语'));
  expect(snippetsTab).toBeTruthy();
  act(() => snippetsTab!.click());

  return { container, onSave, onBack };
}

it('keeps automatic conversation titles disabled by default and saves the switch', async () => {
  const view = setup([]);
  const otherTab = [...view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent?.includes('其他设置'))!;
  act(() => otherTab.click());
  const toggle = view.container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="自动生成会话标题"]')!;
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  act(() => toggle.click());
  await act(async () => view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  expect(view.onSave.mock.calls[0][0]).toMatchObject({ autoConversationTitle: true });
});

it('renders legacy strings and QuickSnippet objects, deduplicates recommended snippets by label, and saves defaults cleanly', async () => {
  const view = setup(
    ['整理思路', { label: '代码审查', text: '请逐行审查：\n1. 正确性\n2. 边界条件', sendImmediately: true }],
    ['整理思路', { label: '代码审查', text: '不同文案但同名' }, { label: '快速总结', text: '请用三点总结：\n- 背景\n- 重点\n- 建议', sendImmediately: true }]
  );

  expect(view.container.textContent).toContain('整理思路');
  expect(view.container.textContent).toContain('实际发送内容与显示文本一致');
  expect(view.container.textContent).toContain('填入输入框');
  expect(view.container.textContent).toContain('代码审查');
  expect(view.container.textContent).toContain('直接发送');
  expect(view.container.textContent).toContain('请逐行审查：\n1. 正确性\n2. 边界条件');

  const recButtons = [...view.container.querySelectorAll<HTMLButtonElement>('button')].filter(
    btn => btn.textContent?.includes('整理思路') || btn.textContent?.includes('代码审查') || btn.textContent?.includes('快速总结')
  );
  const recDuplicateString = recButtons.find(btn => btn.textContent?.includes('整理思路'))!;
  const recDuplicateObj = recButtons.find(btn => btn.textContent?.includes('代码审查'))!;
  const recNew = recButtons.find(btn => btn.textContent?.includes('快速总结'))!;
  expect(recDuplicateString.disabled).toBe(true);
  expect(recDuplicateObj.disabled).toBe(true);
  expect(recNew.disabled).toBe(false);

  act(() => recNew.click());

  const labelInput = view.container.querySelector<HTMLInputElement>('#new-snippet-label')!;
  const textInput = view.container.querySelector<HTMLTextAreaElement>('#new-snippet-text')!;
  const addButton = [...view.container.querySelectorAll<HTMLButtonElement>('button')]
    .find(btn => btn.textContent?.includes('添加短语'))!;

  act(() => setFieldValue(labelInput, '润色表达'));
  act(() => addButton.click());

  const sendSwitch = view.container.querySelector<HTMLButtonElement>('#new-snippet-send-immediately')!;
  act(() => setFieldValue(labelInput, '生成提纲'));
  act(() => setFieldValue(textInput, '第一行要求\n第二行要求'));
  act(() => sendSwitch.click());
  act(() => addButton.click());

  const saveButton = view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(async () => saveButton.click());

  expect(view.onSave).toHaveBeenCalledTimes(1);
  const saved = view.onSave.mock.calls[0][0] as AiConfig;
  expect(saved.quickSnippets).toEqual([
    '整理思路',
    { label: '代码审查', text: '请逐行审查：\n1. 正确性\n2. 边界条件', sendImmediately: true },
    { label: '快速总结', text: '请用三点总结：\n- 背景\n- 重点\n- 建议', sendImmediately: true },
    { label: '润色表达' },
    { label: '生成提纲', text: '第一行要求\n第二行要求', sendImmediately: true }
  ]);
  expect('text' in (saved.quickSnippets![3] as QuickSnippet)).toBe(false);
  expect('sendImmediately' in (saved.quickSnippets![3] as QuickSnippet)).toBe(false);
});

it('edits legacy and object snippets, omits text when cleared so label updates stay synced, and preserves newlines', async () => {
  const view = setup([
    '旧版短语',
    { label: '自定义短语', text: '原始第一行\n原始第二行', sendImmediately: true }
  ]);

  const editButtons = () => [...view.container.querySelectorAll<HTMLButtonElement>('button[title="编辑短语"]')];

  act(() => editButtons()[0].click());
  const firstLabel = view.container.querySelector<HTMLInputElement>('#edit-snippet-label-0')!;
  const firstText = view.container.querySelector<HTMLTextAreaElement>('#edit-snippet-text-0')!;
  expect(firstLabel.value).toBe('旧版短语');
  expect(firstText.value).toBe('');
  act(() => setFieldValue(firstLabel, '重命名后的短语'));
  const saveEditButton = [...view.container.querySelectorAll<HTMLButtonElement>('button')]
    .find(btn => btn.textContent?.includes('保存修改'))!;
  act(() => saveEditButton.click());

  act(() => editButtons()[1].click());
  const secondLabel = view.container.querySelector<HTMLInputElement>('#edit-snippet-label-1')!;
  const secondText = view.container.querySelector<HTMLTextAreaElement>('#edit-snippet-text-1')!;
  const secondSend = view.container.querySelector<HTMLButtonElement>('#edit-snippet-send-1')!;
  expect(secondText.value).toBe('原始第一行\n原始第二行');
  expect(secondSend.getAttribute('aria-checked')).toBe('true');

  act(() => setFieldValue(secondLabel, '改名后跟随显示文本'));
  act(() => setFieldValue(secondText, '   '));
  act(() => secondSend.click());

  const submitButton = view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(async () => submitButton.click());

  expect(view.onSave).toHaveBeenCalledTimes(1);
  const saved = view.onSave.mock.calls[0][0] as AiConfig;
  expect(saved.quickSnippets).toEqual([
    { label: '重命名后的短语' },
    { label: '改名后跟随显示文本' }
  ]);
  expect((saved.quickSnippets![0] as QuickSnippet).text).toBeUndefined();
  expect((saved.quickSnippets![1] as QuickSnippet).text).toBeUndefined();
});

it('blocks saving with localized error when editing snippet label is cleared, and prevents switching to another snippet edit', async () => {
  const view = setup(['第一条', '第二条']);
  const editButtons = () => [...view.container.querySelectorAll<HTMLButtonElement>('button[title="编辑短语"]')];

  act(() => editButtons()[0].click());
  const firstLabel = view.container.querySelector<HTMLInputElement>('#edit-snippet-label-0')!;
  act(() => setFieldValue(firstLabel, '修改中的第一条'));

  // Other row edit button is disabled while editing row 0
  const lockedEditButton = view.container.querySelector<HTMLButtonElement>('button[title="请先保存或取消当前编辑"]')!;
  expect(lockedEditButton).toBeTruthy();
  expect(lockedEditButton.disabled).toBe(true);
  act(() => lockedEditButton.click());
  expect(view.container.querySelector<HTMLInputElement>('#edit-snippet-label-0')!.value).toBe('修改中的第一条');
  expect(view.container.querySelector('#edit-snippet-label-1')).toBeNull();

  // Clear label and click bottom Save -> must block save and show localized error
  act(() => setFieldValue(firstLabel, '   '));
  const submitButton = view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await act(async () => submitButton.click());

  expect(view.onSave).not.toHaveBeenCalled();
  expect(view.onBack).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain('正在编辑的快捷短语显示文本不能为空');
  expect(view.container.querySelector('#edit-snippet-label-0')).toBeTruthy();
});

it('displays localized error when copying a quick snippet fails', async () => {
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('Permission denied')) }
  });
  try {
    const view = setup([{ label: '审查', text: '详细审查内容' }]);
    const copyButton = view.container.querySelector<HTMLButtonElement>('button[title="复制实际发送文本"]')!;
    await act(async () => copyButton.click());
    expect(view.container.textContent).toContain('复制快捷短语失败：Permission denied');
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard
    });
  }
});
