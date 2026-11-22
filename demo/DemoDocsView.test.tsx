// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import DemoDocsView, { DOC_CHAPTERS } from './DemoDocsView';

afterEach(() => vi.unstubAllGlobals());

it('navigates between split chapters and to linked headings', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  const scrolled: string[] = [];
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value(this: HTMLElement) { scrolled.push(this.id); } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DemoDocsView activeChapterId="08-host-sessions-and-placeholders" onSelectChapter={id => {
      root.render(<DemoDocsView activeChapterId={id} onSelectChapter={selectChapter} onBackToWorkspace={() => {}} />);
    }} onBackToWorkspace={() => {}} />));
    function selectChapter(id: string) {
      root.render(<DemoDocsView activeChapterId={id} onSelectChapter={selectChapter} onBackToWorkspace={() => {}} />);
    }
    const toolLink = host.querySelector<HTMLAnchorElement>('a[href="./09-tool-registry.md"]')!;
    const toolClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { toolLink.dispatchEvent(toolClick); });
    expect(toolClick.defaultPrevented).toBe(true);
    expect(host.querySelector('.demo-docs-markdown h1')?.textContent).toContain('工具注册与会话工具');
    const featuresLink = host.querySelector<HTMLAnchorElement>('a[href="./03-features-and-tools.md"]')!;
    await act(async () => { featuresLink.click(); });
    const queueLink = host.querySelector<HTMLAnchorElement>('a[href="./10-placeholders.md"]')!;
    await act(async () => { queueLink.click(); });
    const anchorLink = [...host.querySelectorAll<HTMLAnchorElement>('a')].find(link => link.textContent === '生成期间排队发送')!;
    await act(async () => { anchorLink.click(); });
    expect(host.querySelector('#生成期间排队发送')?.textContent).toBe('生成期间排队发送');
    expect(scrolled).toContain('生成期间排队发送');
    expect(DOC_CHAPTERS.some(chapter => chapter.id === '11-composer-and-toolbar')).toBe(true);
  } finally {
    await act(async () => root.unmount());
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('resolves every local documentation link and heading', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const headings = new Map<string, Set<string>>();
  const links: { chapter: string; href: string }[] = [];
  try {
    for (const chapter of DOC_CHAPTERS) {
      await act(async () => root.render(<DemoDocsView activeChapterId={chapter.id} onBackToWorkspace={() => {}} />));
      const content = host.querySelector('.demo-docs-markdown')!;
      headings.set(chapter.id, new Set([...content.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(heading => heading.id)));
      links.push(...[...content.querySelectorAll('a[href]')].map(link => ({ chapter: chapter.id, href: link.getAttribute('href')! })));
    }
    for (const link of links) {
      const url = new URL(link.href, `https://docs.invalid/${link.chapter}.md`);
      if (url.origin !== 'https://docs.invalid') continue;
      const id = decodeURIComponent(url.pathname.slice(1, -3));
      expect(headings.has(id), `${link.chapter}: ${link.href}`).toBe(true);
      if (url.hash) expect(headings.get(id)?.has(decodeURIComponent(url.hash.slice(1))), `${link.chapter}: ${link.href}`).toBe(true);
    }
  } finally { await act(async () => root.unmount()); }
});