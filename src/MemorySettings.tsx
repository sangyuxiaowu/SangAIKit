import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Pencil, Pin, PinOff, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useSettingsDraft } from './settingsDraft';
import {
  MAX_MEMORIES_PER_SCOPE, MAX_MEMORY_CONTENT, exportMemories, listVisibleMemories, normalizeMemoryEntry, parseMemoryImport, resolveMemoryKinds, searchMemories,
  type MemoryEntry, type MemoryKind, type MemoryKindDefinition, type MemoryScope, type MemoryStore
} from './memory';

export interface MemorySettingsProps {
  store: MemoryStore;
  /** 当前项目标识；省略时只管理全局记忆 */
  projectId?: string;
  english: boolean;
  /** 项目名称，用于界面展示 */
  projectLabel?: string;
  exportPrefix?: string;
  /** 与 MemoryOptions.kinds 使用相同的类型配置 */
  kinds?: readonly MemoryKindDefinition[];
}

interface Draft { id?: string; scope: MemoryScope; kind: MemoryKind; title: string; content: string; tags: string; pinned: boolean }

const input = 'w-full rounded-xl border border-slate-750 bg-slate-950/70 px-3 py-2 text-xs text-slate-200 outline-none focus:border-indigo-500/60';
const ghostButton = 'px-3 py-1.5 rounded-xl bg-slate-850 hover:bg-slate-800 disabled:opacity-40 text-xs font-semibold text-slate-300 hover:text-white border border-slate-750 transition-colors flex items-center gap-1.5 cursor-pointer';

export default function MemorySettings({ store, projectId, english, projectLabel, exportPrefix = 'sang-ai-memories', kinds }: MemorySettingsProps) {
  const formId = useId();
  const label = (zh: string, en: string) => (english ? en : zh);
  const resolvedKinds = resolveMemoryKinds(kinds);
  const kindLabel = (id: string) => {
    const definition = resolvedKinds.find(kind => kind.id === id);
    return definition ? (english ? definition.label.en || definition.label.zh : definition.label.zh) : id;
  };
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<'all' | MemoryScope>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const initialDraft = useRef<Draft | null>(null);
  useSettingsDraft(draft !== null && JSON.stringify(draft) !== JSON.stringify(initialDraft.current));
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const reload = useCallback(async () => {
    try { setEntries(await listVisibleMemories(store, projectId)); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : label('读取记忆失败', 'Unable to load memories')); }
    finally { setLoaded(true); }
  }, [store, projectId]);
  useEffect(() => { setLoaded(false); void reload(); }, [reload]);

  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try { await action(); await reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : label('操作失败，请重试', 'Operation failed. Please retry.')); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const visible = useMemo(() => {
    const scoped = entries.filter(entry => scopeFilter === 'all' || entry.scope === scopeFilter);
    return search.trim() ? searchMemories(scoped, { query: search, limit: 30 }) : [...scoped].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [entries, scopeFilter, search]);

  const start = (next: Draft) => { initialDraft.current = next; setDraft(next); };
  const startCreate = () => start({ scope: projectId ? 'project' : 'global', kind: resolvedKinds[0].id, title: '', content: '', tags: '', pinned: false });
  const startEdit = (entry: MemoryEntry) => start({ id: entry.id, scope: entry.scope, kind: entry.kind, title: entry.title ?? '', content: entry.content, tags: (entry.tags ?? []).join(', '), pinned: entry.pinned });

  const save = () => run(async () => {
    if (!draft) return;
    const previous = entries.find(entry => entry.id === draft.id);
    if (!resolvedKinds.some(kind => kind.id === draft.kind) && previous?.kind !== draft.kind) {
      throw new Error(label('无效的记忆类型', 'Invalid memory kind'));
    }
    if (!previous && entries.filter(entry => entry.scope === draft.scope).length >= MAX_MEMORIES_PER_SCOPE) {
      throw new Error(label(`每个范围最多 ${MAX_MEMORIES_PER_SCOPE} 条记忆，请先删除过时记忆`, `Each scope holds at most ${MAX_MEMORIES_PER_SCOPE} memories. Delete outdated ones first.`));
    }
    const now = Date.now();
    const entry = normalizeMemoryEntry({
      ...(previous ?? {}), id: draft.id, scope: draft.scope, projectId: draft.scope === 'project' ? projectId : undefined, kind: draft.kind,
      title: draft.title, content: draft.content, tags: draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean),
      pinned: draft.pinned, source: previous?.source ?? 'user', createdAt: previous?.createdAt ?? now, updatedAt: now
    }, now);
    await store.upsert(entry);
    setDraft(null);
  });

  const togglePin = (entry: MemoryEntry) => run(async () => { await store.upsert({ ...entry, pinned: !entry.pinned, updatedAt: Date.now() }); });
  const remove = (id: string) => run(async () => { await store.delete(id); setPendingDelete(null); });
  const clearAll = () => run(async () => {
    await store.clear({ scope: 'global' });
    if (projectId) await store.clear({ scope: 'project', projectId });
    setConfirmClear(false);
    setDraft(null);
  });

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([exportMemories(entries)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exportPrefix}-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const importJson = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run(async () => {
      const imported = parseMemoryImport(await file.text());
      const known = new Set(entries.map(entry => entry.id));
      // 项目记忆统一归入当前项目；未选择项目时拒绝，避免写入不可见的数据
      if (!projectId && imported.some(entry => entry.scope === 'project')) throw new Error(label('当前没有项目，无法导入项目记忆', 'No active project; cannot import project memories'));
      const now = Date.now();
      const prepared = imported.map(entry => ({ ...entry, ...(entry.scope === 'project' ? { projectId } : {}), source: 'user' as const, updatedAt: known.has(entry.id) ? now : entry.updatedAt }));
      for (const scope of ['global', 'project'] as const) {
        const added = prepared.filter(entry => entry.scope === scope && !known.has(entry.id)).length;
        if (entries.filter(entry => entry.scope === scope).length + added > MAX_MEMORIES_PER_SCOPE) throw new Error(label('导入后将超过记忆数量上限', 'Import would exceed the memory limit'));
      }
      for (const entry of prepared) await store.upsert(entry);
    });
  };

  const scopeLabel = (scope: MemoryScope) => scope === 'global' ? label('全局', 'Global') : label('项目', 'Project');

  return (
    <fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-5 animate-in fade-in-50 duration-200 slide-in-from-bottom-1">
      <div className="rounded-2xl border border-indigo-500/20 bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-white">{label('长期记忆', 'Long-term Memory')} <span className="text-[10px] font-mono text-indigo-300">{entries.length}</span></h3>
            <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
              {label('全局记忆对所有项目生效；项目记忆仅在当前项目生效。记忆会随请求发送给模型服务，请勿保存密钥等敏感信息。',
                'Global memories apply everywhere; project memories apply to the current project only. Memories are sent to the model service with requests; do not store secrets.')}
            </p>
            <p className="text-[11px] text-slate-500">{projectId ? label(`当前项目：${projectLabel ?? projectId}`, `Current project: ${projectLabel ?? projectId}`) : label('未选择项目，仅管理全局记忆', 'No project selected; managing global memories only')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" className={ghostButton} onClick={exportJson} disabled={!entries.length}><Download size={13} />{label('导出', 'Export')}</button>
            <label className={ghostButton}><Upload size={13} />{label('导入', 'Import')}<input type="file" accept=".json,application/json" className="hidden" onChange={importJson} /></label>
            <button type="button" className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer" onClick={startCreate}><Plus size={14} />{label('新建记忆', 'New Memory')}</button>
          </div>
        </div>
        {error && <p role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2"><AlertCircle size={14} className="shrink-0" />{error}</p>}
      </div>

      {draft && (
        <div className="p-5 rounded-2xl border border-indigo-500/40 bg-slate-900/90 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor={`${formId}-scope`} className="text-[11px] font-semibold text-slate-400">{label('范围', 'Scope')}</label>
              <select id={`${formId}-scope`} className={input} value={draft.scope} disabled={Boolean(draft.id)} onChange={event => setDraft({ ...draft, scope: event.target.value as MemoryScope })}>
                <option value="global">{label('全局记忆', 'Global')}</option>
                {projectId && <option value="project">{label('项目记忆', 'Project')}</option>}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor={`${formId}-kind`} className="text-[11px] font-semibold text-slate-400">{label('类型', 'Kind')}</label>
              <select id={`${formId}-kind`} className={input} value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value })}>
                {!resolvedKinds.some(kind => kind.id === draft.kind) && <option value={draft.kind}>{draft.kind}</option>}
                {resolvedKinds.map(kind => <option key={kind.id} value={kind.id}>{kindLabel(kind.id)}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${formId}-title`} className="text-[11px] font-semibold text-slate-400">{label('标题（可选）', 'Title (optional)')}</label>
            <input id={`${formId}-title`} className={input} maxLength={80} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor={`${formId}-content`} className="text-[11px] font-semibold text-slate-400">{label('内容', 'Content')}</label>
            <textarea id={`${formId}-content`} className={`${input} min-h-24`} maxLength={MAX_MEMORY_CONTENT} value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} />
          </div>
          <div className="space-y-1">
            <label htmlFor={`${formId}-tags`} className="text-[11px] font-semibold text-slate-400">{label('标签（逗号分隔，可选）', 'Tags (comma separated, optional)')}</label>
            <input id={`${formId}-tags`} className={input} value={draft.tags} onChange={event => setDraft({ ...draft, tags: event.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer"><input type="checkbox" checked={draft.pinned} onChange={event => setDraft({ ...draft, pinned: event.target.checked })} />{label('置顶（始终优先注入）', 'Pin (always injected first)')}</label>
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostButton} onClick={() => setDraft(null)}>{label('取消', 'Cancel')}</button>
            <button type="button" className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer" onClick={save}>{label('保存', 'Save')}</button>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input aria-label={label('搜索记忆', 'Search memories')} className={`${input} pl-8`} placeholder={label('搜索记忆…', 'Search memories…')} value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <select aria-label={label('范围筛选', 'Scope filter')} className={`${input} sm:w-40`} value={scopeFilter} onChange={event => setScopeFilter(event.target.value as 'all' | MemoryScope)}>
          <option value="all">{label('全部范围', 'All scopes')}</option>
          <option value="global">{label('全局记忆', 'Global')}</option>
          {projectId && <option value="project">{label('项目记忆', 'Project')}</option>}
        </select>
      </div>

      {loaded && !visible.length && <p className="text-xs text-slate-500 text-center py-6">{entries.length ? label('没有匹配的记忆', 'No matching memories') : label('还没有记忆', 'No memories yet')}</p>}
      <ul className="space-y-2">
        {visible.map(entry => (
          <li key={entry.id} className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300">{scopeLabel(entry.scope)}</span>
                  <span className="px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-300">{kindLabel(entry.kind)}</span>
                  {entry.pinned && <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300">{label('置顶', 'Pinned')}</span>}
                  {entry.source === 'ai' && <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300">AI</span>}
                </div>
                {entry.title && <p className="text-xs font-bold text-white">{entry.title}</p>}
                <p className="text-xs text-slate-300 whitespace-pre-wrap break-words">{entry.content}</p>
                {entry.tags && <p className="text-[11px] text-slate-500">{entry.tags.map(tag => `#${tag}`).join(' ')}</p>}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button type="button" title={entry.pinned ? label('取消置顶', 'Unpin') : label('置顶', 'Pin')} aria-label={entry.pinned ? label('取消置顶', 'Unpin') : label('置顶', 'Pin')} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer" onClick={() => togglePin(entry)}>{entry.pinned ? <PinOff size={14} /> : <Pin size={14} />}</button>
                <button type="button" title={label('编辑', 'Edit')} aria-label={label('编辑', 'Edit')} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer" onClick={() => startEdit(entry)}><Pencil size={14} /></button>
                {pendingDelete === entry.id ? (
                  <>
                    <button type="button" className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer" onClick={() => remove(entry.id)}>{label('确认删除', 'Confirm delete')}</button>
                    <button type="button" className="px-2 py-1 rounded-lg text-slate-300 text-[11px] cursor-pointer" onClick={() => setPendingDelete(null)}>{label('取消', 'Cancel')}</button>
                  </>
                ) : (
                  <button type="button" title={label('删除', 'Delete')} aria-label={label('删除', 'Delete')} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 cursor-pointer" onClick={() => setPendingDelete(entry.id)}><Trash2 size={14} /></button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {entries.length > 0 && (
        <div className="flex justify-end">
          {confirmClear ? (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span>{label(`清空全局${projectId ? '与当前项目' : ''}记忆？此操作不可撤销`, `Clear global${projectId ? ' and current project' : ''} memories? This cannot be undone`)}</span>
              <button type="button" className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer" onClick={clearAll}>{label('确认清空', 'Confirm clear')}</button>
              <button type="button" className="px-2.5 py-1 rounded-lg text-slate-300 cursor-pointer" onClick={() => setConfirmClear(false)}>{label('取消', 'Cancel')}</button>
            </div>
          ) : (
            <button type="button" className="text-xs text-slate-500 hover:text-rose-300 cursor-pointer" onClick={() => setConfirmClear(true)}>{label('清空全部记忆', 'Clear all memories')}</button>
          )}
        </div>
      )}
    </fieldset>
  );
}
