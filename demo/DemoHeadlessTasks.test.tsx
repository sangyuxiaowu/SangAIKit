// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import DemoHeadlessTasks from './DemoHeadlessTasks';
import type { RegisteredTool } from '../src';

const historyKey = 'sang-ai-kit-demo-headless-history-v1';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(historyKey);
});

it('demonstrates host-rendered task output, optional history and settings visibility control', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const execute = vi.fn(async () => ({ title: '第一章·寒雾入城', suspense: '怀表逆行' }));
  const tools: RegisteredTool[] = [{
    name: 'read_chapter_content',
    label: { zh: '读取第一章', en: 'Read chapter one' },
    description: 'Read chapter data',
    parameters: { type: 'object', properties: {} },
    execute
  }];
  const onShowSettingsButtonChange = vi.fn();
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <DemoHeadlessTasks
        tools={tools}
        showSettingsButton
        onShowSettingsButtonChange={onShowSettingsButtonChange}
      />
    ));

    expect(host.querySelector('.cf-ai-panel')).toBeNull();
    await act(async () => {
      host.querySelector<HTMLInputElement>('[aria-label="显示面板设置入口"]')!.click();
    });
    expect(onShowSettingsButtonChange).toHaveBeenCalledWith(false);

    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 180));
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('本地模拟 runner 已完成无面板交互');
    expect(host.textContent).toContain('read_chapter_content');
    expect(host.textContent).toContain('0 条记录');

    await act(async () => {
      host.querySelector<HTMLInputElement>('[aria-label="将交互计入历史"]')!.click();
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 180));
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('2 条记录');
    expect(host.textContent).toContain('USER');
    expect(host.textContent).toContain('ASSISTANT');
  } finally {
    await act(async () => root.unmount());
  }
});
