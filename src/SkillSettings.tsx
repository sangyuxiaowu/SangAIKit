import React, { useState, useMemo, useId, useRef, useEffect, useLayoutEffect, useContext } from 'react';
import { createPortal } from 'react-dom';
import { useSettingsDraft } from './settingsDraft';
import {
  BookOpen,
  Plus,
  Trash2,
  Copy,
  Check,
  Search,
  Sparkles,
  FileText,
  AlertCircle,
  Download,
  Upload,
  Code2,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  CheckCircle2,
  Wand2,
  FolderDown,
  SlidersHorizontal,
  ExternalLink,
  ShieldCheck
} from 'lucide-react';
import type { AiSkillConfig } from './settingsTypes';
import { MAX_BUILT_IN_SKILLS, normalizeSkills } from './skills';
import { ResolvedThemeContext } from './useResolvedTheme';

export interface SkillPreset {
  id: string; category: string; categoryLabelZh: string; categoryLabelEn: string; name: string;
  descriptionZh: string; descriptionEn: string; contentZh: string; contentEn: string;
}

export interface SkillSettingsProps {
  skills: AiSkillConfig[];
  onChange: (skills: AiSkillConfig[]) => void | Promise<void>;
  english: boolean;
  /** 宿主应用内置的只读技能：仅展示与预览，不写入用户配置，同名以用户技能为准 */
  builtInSkills?: AiSkillConfig[];
  presets?: SkillPreset[];
  exportPrefix?: string;
  renderConfirm?: (message: string, onCancel: () => void, onConfirm: () => void) => React.ReactNode;
}

export default function SkillSettings({ skills = [], onChange, english, builtInSkills, presets = [], exportPrefix = 'sang-ai-skills', renderConfirm }: SkillSettingsProps) {
  const resolvedTheme = useContext(ResolvedThemeContext);
  const formId = useId();
  const editorRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [formRequest, setFormRequest] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [copiedSkillName, setCopiedSkillName] = useState<string | null>(null);
  const [activePresetCategory, setActivePresetCategory] = useState<string>('all');
  const [jsonImportError, setJsonImportError] = useState<string | null>(null);
  const [jsonExportSuccess, setJsonExportSuccess] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});

  // 临时编辑状态
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const savePending = useRef(false);
  const original = editingIndex === null ? undefined : skills[editingIndex];
  useSettingsDraft((isCreatingNew || editingIndex !== null) && (formName !== (original?.name ?? '') ||
    formDesc !== (original?.description ?? '') || formContent !== (original?.content ?? '')));

  const label = (zh: string, en: string) => (english ? en : zh);

  const persistSkills = async (nextSkills: AiSkillConfig[], onSuccess?: () => void) => {
    if (savePending.current) return;
    savePending.current = true;
    setSaving(true);
    setSaveError('');
    setSaved(false);
    try {
      await onChange(normalizeSkills(nextSkills));
      onSuccess?.();
      setSaved(true);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : label('技能保存失败，请重试', 'Unable to save skills. Please retry.'));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };

  useLayoutEffect(() => {
    if (!formRequest) return;
    editorRef.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    nameRef.current?.focus({ preventScroll: true });
  }, [formRequest]);

  // 过滤后的技能列表
  const filteredSkills = useMemo(() => {
    if (!searchTerm.trim()) return skills;
    const term = searchTerm.toLowerCase();
    return skills.filter(
      s =>
        s.name.toLowerCase().includes(term) ||
        (s.description && s.description.toLowerCase().includes(term)) ||
        (s.content && s.content.toLowerCase().includes(term))
    );
  }, [skills, searchTerm]);

  // 与 mergeSkills 的注入顺序一致：内置技能只展示真正会被注入的前 MAX_BUILT_IN_SKILLS 条
  const builtInList = useMemo(() => (builtInSkills ?? []).slice(0, MAX_BUILT_IN_SKILLS), [builtInSkills]);
  const userNames = useMemo(() => new Set(skills.map(skill => skill.name.toLowerCase())), [skills]);
  const filteredBuiltInSkills = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return builtInList;
    return builtInList.filter(skill =>
      skill.name.toLowerCase().includes(term) ||
      (skill.description && skill.description.toLowerCase().includes(term)) ||
      (skill.content && skill.content.toLowerCase().includes(term))
    );
  }, [builtInList, searchTerm]);

  // 开始新建技能
  const handleStartCreate = () => {
    setFormRequest(value => value + 1);
    setEditingIndex(null);
    setIsCreatingNew(true);
    setFormName('');
    setFormDesc('');
    setFormContent('');
    setFormError('');
  };

  // 开始编辑现有技能
  const handleStartEdit = (index: number) => {
    setFormRequest(value => value + 1);
    setIsCreatingNew(false);
    setEditingIndex(index);
    const target = skills[index];
    setFormName(target.name);
    setFormDesc(target.description || '');
    setFormContent(target.content || '');
    setFormError('');
  };

  // 取消编辑
  const handleCancelForm = () => {
    setIsCreatingNew(false);
    setEditingIndex(null);
    setFormName('');
    setFormDesc('');
    setFormContent('');
    setFormError('');
  };

  // 保存技能
  const handleSaveForm = () => {
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError(label('技能名称不能为空', 'Skill name cannot be empty'));
      return;
    }
    // 检查重名 (排除当前正在编辑的项)
    const isDuplicate = skills.some((s, idx) => {
      if (!isCreatingNew && idx === editingIndex) return false;
      return s.name.toLowerCase() === trimmedName.toLowerCase();
    });

    if (isDuplicate) {
      setFormError(label(`已存在名称为 "${trimmedName}" 的技能`, `Skill "${trimmedName}" already exists`));
      return;
    }

    const nextSkill: AiSkillConfig = {
      name: trimmedName,
      description: formDesc.trim(),
      content: formContent
    };

    const nextList = [...skills];
    if (isCreatingNew) {
      nextList.push(nextSkill);
    } else if (editingIndex !== null) {
      nextList[editingIndex] = nextSkill;
    }
    let normalized: AiSkillConfig[];
    try {
      normalized = normalizeSkills(nextList);
    } catch (error) {
      setFormError((error as Error).message);
      return;
    }
    void persistSkills(normalized, handleCancelForm);
  };

  // 删除技能
  const handleDeleteSkill = (index: number) => {
    const nextList = skills.filter((_, i) => i !== index);
    void persistSkills(nextList, () => {
      if (editingIndex === index) {
        handleCancelForm();
      } else if (editingIndex !== null && editingIndex > index) {
        setEditingIndex(editingIndex - 1);
      }
    });
  };

  // 复制技能
  const handleDuplicateSkill = (skill: AiSkillConfig) => {
    let newName = `${skill.name}-copy`;
    let counter = 1;
    while (skills.some(s => s.name.toLowerCase() === newName.toLowerCase())) {
      counter++;
      newName = `${skill.name}-copy-${counter}`;
    }
    const cloned: AiSkillConfig = {
      name: newName,
      description: skill.description,
      content: skill.content
    };
    void persistSkills([...skills, cloned]);
  };

  // 应用官方预设
  const handleApplyPreset = (preset: SkillPreset) => {
    const name = preset.name;
    const exists = skills.some(s => s.name.toLowerCase() === name.toLowerCase());
    const finalName = exists ? `${name}-${Date.now().toString().slice(-4)}` : name;

    const newSkill: AiSkillConfig = {
      name: finalName,
      description: english ? preset.descriptionEn : preset.descriptionZh,
      content: english ? preset.contentEn : preset.contentZh
    };

    void persistSkills([...skills, newSkill]);
  };

  // 把内置技能复制成可编辑的自定义技能
  const handleCopyBuiltIn = (skill: AiSkillConfig) => {
    const taken = new Set(skills.map(s => s.name.toLowerCase()));
    let newName = `${skill.name}-custom`;
    let counter = 1;
    while (taken.has(newName.toLowerCase())) {
      counter++;
      newName = `${skill.name}-custom-${counter}`;
    }
    void persistSkills([...skills, { name: newName, description: skill.description, content: skill.content }]);
  };

  // 导出为 JSON
  const handleExportJson = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(skills, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `${exportPrefix}-${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();

    setJsonExportSuccess(true);
    setTimeout(() => setJsonExportSuccess(false), 2000);
  };

  // 导入 JSON
  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    setJsonImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async event => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!Array.isArray(parsed)) {
          throw new Error(label('文件格式错误：必须为 SKILL 数组 JSON', 'Invalid JSON: Expected an array of skills'));
        }

        const validSkills: AiSkillConfig[] = [];
        const seen = new Set(skills.map(s => s.name.toLowerCase()));

        for (const item of parsed) {
          if (item && typeof item === 'object' && typeof item.name === 'string') {
            const name = item.name.trim();
            if (!name) continue;
            let finalName = name;
            let counter = 1;
            while (seen.has(finalName.toLowerCase())) {
              counter++;
              finalName = `${name}-${counter}`;
            }
            seen.add(finalName.toLowerCase());

            validSkills.push({
              name: finalName,
              description: typeof item.description === 'string' ? item.description.trim() : '',
              content: typeof item.content === 'string' ? item.content : ''
            });
          }
        }

        if (validSkills.length === 0) {
          throw new Error(label('未在文件中找到有效的技能配置', 'No valid skill definitions found in JSON'));
        }

        await persistSkills(normalizeSkills([...skills, ...validSkills]));
      } catch (err) {
        setJsonImportError((err as Error).message || label('导入失败，请检查文件格式', 'Import failed'));
      } finally {
        e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  // 复制技能内容
  const handleCopyContent = async (skill: AiSkillConfig) => {
    try {
      await navigator.clipboard.writeText(skill.content);
      setCopiedSkillName(skill.name);
      setTimeout(() => setCopiedSkillName(null), 1500);
    } catch {}
  };

  const toggleExpand = (name: string) => {
    setExpandedCards(prev => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <fieldset disabled={saving} aria-busy={saving} className="min-w-0 space-y-6 animate-in fade-in-50 duration-200 slide-in-from-bottom-1">
      {saveError && <p role="alert" className="text-xs text-rose-300">{saveError}</p>}
      {saved && !saveError && <p role="status" className="text-xs text-emerald-300">{label('已保存', 'Saved')}</p>}
      {/* 顶部旗舰介绍与状态卡片 */}
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 bg-gradient-to-r from-indigo-950/30 via-slate-900/60 to-blue-950/20 p-5 backdrop-blur-sm shadow-lg shadow-indigo-950/10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0 shadow-inner">
                <BookOpen size={17} />
              </div>
              <h3 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
                <span>{label('AI 技能库 (SKILL System)', 'AI Skills Library')}</span>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  {skills.length + builtInList.length} {label('项规则已装载', 'loaded')}
                </span>
              </h3>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
              {label(
                'SKILL 是按需读取的纯文本任务规则。模型先看到技能名称和简介，匹配任务时可调用工具读取完整内容。',
                'Skills are plain-text task rules. The model sees their names and descriptions and can retrieve full content when relevant.'
              )}
            </p>
          </div>

          {/* 右侧动作按钮组 */}
          <div className="flex items-center gap-2 shrink-0">
            {/* 导出 JSON */}
            <button
              type="button"
              onClick={handleExportJson}
              disabled={skills.length === 0}
              className="px-3 py-1.5 rounded-xl bg-slate-850 hover:bg-slate-800 disabled:opacity-40 text-xs font-semibold text-slate-300 hover:text-white border border-slate-750 transition-colors flex items-center gap-1.5 cursor-pointer"
              title={label('导出全部技能为 JSON 文件', 'Export skills as JSON')}
            >
              {jsonExportSuccess ? <Check size={13} className="text-emerald-400" /> : <FolderDown size={13} />}
              <span>{jsonExportSuccess ? label('已导出', 'Exported') : label('导出', 'Export')}</span>
            </button>

            {/* 导入 JSON */}
            <label
              className="px-3 py-1.5 rounded-xl bg-slate-850 hover:bg-slate-800 text-xs font-semibold text-slate-300 hover:text-white border border-slate-750 transition-colors flex items-center gap-1.5 cursor-pointer"
              title={label('从 JSON 文件导入技能', 'Import skills from JSON')}
            >
              <Upload size={13} />
              <span>{label('导入', 'Import')}</span>
              <input type="file" accept=".json,application/json" onChange={handleImportJson} className="hidden" />
            </label>

            {/* 新建技能 */}
            <button
              type="button"
              onClick={handleStartCreate}
              className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white text-xs font-bold shadow-md shadow-indigo-900/30 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span>{label('新建技能', 'New Skill')}</span>
            </button>
          </div>
        </div>

        {jsonImportError && (
          <div className="mt-3 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle size={14} className="shrink-0" />
            <span>{jsonImportError}</span>
          </div>
        )}
      </div>

      {/* 技能编辑/新建抽屉面板 */}
      {(isCreatingNew || editingIndex !== null) && (
        <div ref={editorRef} className="p-5 rounded-2xl border border-indigo-500/40 bg-slate-900/90 shadow-xl shadow-indigo-950/20 space-y-4 animate-in fade-in-50 zoom-in-95 duration-200">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <span className="p-1 rounded-lg bg-indigo-500/20 text-indigo-400">
                <Code2 size={16} />
              </span>
              <h4 className="text-sm font-bold text-white">
                {isCreatingNew
                  ? label('创建新技能 (New SKILL)', 'Create New SKILL')
                  : label(`编辑技能: ${skills[editingIndex!]?.name}`, `Edit Skill: ${skills[editingIndex!]?.name}`)}
              </h4>
            </div>
            <button
              type="button"
              onClick={handleCancelForm}
              className="text-slate-400 hover:text-slate-200 text-xs font-semibold px-2 py-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {label('取消', 'Cancel')}
            </button>
          </div>

          {formError && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0 text-rose-400" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor={`${formId}-name`} className="text-[11px] font-semibold text-slate-300 block mb-1">
                {label('技能唯一标识 (Skill Name / ID)', 'Skill Name (Slug ID)')} <span className="text-rose-400">*</span>
              </label>
              <input
                id={`${formId}-name`}
                ref={nameRef}
                type="text"
                value={formName}
                onChange={e => setFormName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                placeholder={label('例如：brand-guideline 或 tech-blog', 'e.g. brand-guideline or tech-blog')}
                className="w-full bg-slate-950/90 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 rounded-xl px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 outline-none transition-all"
              />
              <span className="text-[10px] text-slate-500 block mt-1">
                {label('推荐使用小写字母、数字和连字符 (kebab-case)，例如 "editorial-cover"', 'Use lowercase letters, numbers and hyphens')}
              </span>
            </div>

            <div>
              <label htmlFor={`${formId}-description`} className="text-[11px] font-semibold text-slate-300 block mb-1">
                {label('触发场景与使用建议 (Description)', 'Trigger Context / Description')}
              </label>
              <input
                id={`${formId}-description`}
                type="text"
                value={formDesc}
                onChange={e => setFormDesc(e.target.value)}
                placeholder={label('例如：处理客户支持请求时使用', 'e.g. Use for customer support requests')}
                className="w-full bg-slate-950/90 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 outline-none transition-all"
              />
              <span className="text-[10px] text-slate-500 block mt-1">
                {label('在大模型系统提示词中常驻展示，用于指引大模型何时主动触发读取此规则', 'Injected into system prompt so the model knows when to invoke this skill')}
              </span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${formId}-content`} className="text-[11px] font-semibold text-slate-300">
                {label('完整规则内容 (Markdown / Plain Text)', 'Full Skill Content (Markdown)')}
              </label>
              <span className="text-[10px] font-mono text-slate-500">
                {formContent.length} {label('字符', 'chars')} · ~{Math.ceil(formContent.length / 4)} tokens
              </span>
            </div>
            <textarea
              id={`${formId}-content`}
              rows={8}
              value={formContent}
              onChange={e => setFormContent(e.target.value)}
              placeholder={label(
                '## 视觉准则\n1. 配色要求：主色采用深色调 (#0b0f19)，高光蓝 (#38bdf8)\n2. 字体规则：标题不低于 42px，文字避开底部安全区\n3. 装饰元素：添加终端风格点缀...',
                '## Guidelines\n1. Palette: Deep slate background with electric cyan accents\n2. Typography: Main heading >= 42px\n3. Layout: Clean margins and centered subject...'
              )}
              className="w-full bg-slate-950/90 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 rounded-xl p-3 text-xs font-mono text-slate-200 leading-relaxed outline-none transition-all custom-scrollbar"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleCancelForm}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-750 transition-colors cursor-pointer"
            >
              {label('取消', 'Cancel')}
            </button>
            <button
              type="button"
              onClick={handleSaveForm}
              disabled={saving}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 shadow-md shadow-indigo-900/30 flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Check size={14} />
              <span>{saving ? label('保存中...', 'Saving...') : isCreatingNew ? label('确认添加技能', 'Add Skill') : label('保存修改', 'Save Changes')}</span>
            </button>
          </div>
        </div>
      )}

      {/* 搜索与分类快速筛选栏 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder={label('搜索技能名称、描述或内容关键词...', 'Search skills by name, description or content...')}
            className="w-full bg-slate-900/80 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20 rounded-xl pl-9 pr-8 py-2 text-xs text-slate-200 placeholder:text-slate-500 outline-none transition-all shadow-inner"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-0.5"
            >
              ✕
            </button>
          )}
        </div>

        <div className="text-xs text-slate-400 font-medium">
          {builtInList.length > 0
            ? label(`共 ${skills.length + builtInList.length} 个技能（内置 ${builtInList.length}）`, `Total ${skills.length + builtInList.length} skills (${builtInList.length} built-in)`)
            : label(`共 ${skills.length} 个技能`, `Total ${skills.length} skills`)}
          {searchTerm && ` (${label(`匹配 ${filteredSkills.length} 个`, `${filteredSkills.length} matched`)})`}
        </div>
      </div>

      {/* 内置技能（应用随版本下发，只读） */}
      {filteredBuiltInSkills.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/30 p-4 space-y-3">
          <div className="space-y-0.5 pb-2 border-b border-slate-800">
            <h4 className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <ShieldCheck size={15} className="text-emerald-400" />
              <span>{label('内置技能', 'Built-in Skills')}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-400 font-medium">
                {label('只读', 'Read-only')}
              </span>
            </h4>
            <p className="text-[11px] text-slate-500">
              {label('随应用版本提供，只读；同名时以你自定义的技能为准。', 'Shipped with the app, read-only; your custom skill wins on a name conflict.')}
            </p>
          </div>

          <div className="space-y-2">
            {filteredBuiltInSkills.map(skill => {
              const expandKey = `builtin:${skill.name}`;
              const isExpanded = Boolean(expandedCards[expandKey]);
              return (
                <div key={expandKey} className="rounded-xl border border-slate-800 bg-slate-950/40 overflow-hidden">
                  <div className="p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleExpand(expandKey)}
                        className="mt-0.5 p-1 rounded-lg text-slate-400 hover:text-white bg-slate-800/60 transition-colors shrink-0 cursor-pointer"
                        title={isExpanded ? label('收起规则详情', 'Collapse rules') : label('展开查看规则详情', 'Expand rules')}
                      >
                        {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </button>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded-lg border border-emerald-500/20">
                            {skill.name}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {skill.content.length} {label('字', 'chars')} · ~{Math.ceil(skill.content.length / 4)} tokens
                          </span>
                          {userNames.has(skill.name.toLowerCase()) && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25 font-medium">
                              {label('已被你的同名技能覆盖', 'Overridden by your skill')}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">{skill.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
                      <button
                        type="button"
                        onClick={() => handleCopyContent(skill)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                        title={label('复制 Markdown 内容', 'Copy Markdown content')}
                      >
                        {copiedSkillName === skill.name ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyBuiltIn(skill)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-indigo-600/20 text-slate-300 hover:text-indigo-200 text-xs font-semibold transition-colors cursor-pointer"
                        title={label('复制为可编辑的自定义技能', 'Copy as editable skill')}
                      >
                        {label('复制为自定义', 'Copy as custom')}
                      </button>
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="px-3 pb-3">
                      <pre className="text-xs font-mono text-slate-300 bg-slate-950/80 p-3 rounded-xl border border-slate-850/80 overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-60 custom-scrollbar select-text">
                        {skill.content}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 技能列表卡片区域 */}
      <div className="space-y-3">
        {filteredSkills.length === 0 ? (
          <div className="p-8 rounded-2xl border border-dashed border-slate-800 bg-slate-900/20 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center mx-auto">
              <BookOpen size={22} />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-slate-200">
                {searchTerm
                  ? label('未找到匹配的技能', 'No matching skills found')
                  : label('暂无已配置的 SKILL 规则', 'No design skills configured yet')}
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {searchTerm
                  ? label('请尝试使用其他搜索词，或点击清空重置。', 'Try different keywords or clear search input.')
                  : label('可以从下方的官方推荐预设中一键添加，或点击右上角“新建技能”开始自定义。', 'Click one of the recommended presets below to get started in 1-click.')}
              </p>
            </div>
            {!searchTerm && (
              <button
                type="button"
                onClick={handleStartCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-md shadow-indigo-900/30 cursor-pointer"
              >
                <Plus size={14} />
                <span>{label('立即创建第一个技能', 'Create First Skill')}</span>
              </button>
            )}
          </div>
        ) : (
          filteredSkills.map((skill, index) => {
            const actualIndex = skills.indexOf(skill);
            const isExpanded = Boolean(expandedCards[skill.name]);
            const charCount = skill.content ? skill.content.length : 0;
            const approxTokens = Math.ceil(charCount / 4);

            return (
              <div
                key={skill.name}
                className="rounded-2xl border border-slate-800 hover:border-slate-700/80 bg-slate-900/60 overflow-hidden transition-all duration-200 group shadow-sm"
              >
                {/* 技能卡片头部 */}
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(skill.name)}
                      className="mt-0.5 p-1 rounded-lg text-slate-400 hover:text-white bg-slate-800/60 transition-colors shrink-0 cursor-pointer"
                      title={isExpanded ? label('收起规则详情', 'Collapse rules') : label('展开查看规则详情', 'Expand rules')}
                    >
                      {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    </button>

                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-indigo-300 bg-indigo-500/10 px-2 py-0.5 rounded-lg border border-indigo-500/20">
                          {skill.name}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          {charCount} {label('字', 'chars')} · ~{approxTokens} tokens
                        </span>
                      </div>

                      <p className="text-xs text-slate-300 font-medium line-clamp-2">
                        {skill.description || <span className="text-slate-500 italic">{label('未提供使用建议描述', 'No trigger description')}</span>}
                      </p>
                    </div>
                  </div>

                  {/* 右侧动作按钮栏 */}
                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {/* 复制 Markdown */}
                    <button
                      type="button"
                      onClick={() => handleCopyContent(skill)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                      title={label('复制 Markdown 内容', 'Copy Markdown content')}
                    >
                      {copiedSkillName === skill.name ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                    </button>

                    {/* 克隆/复制该技能 */}
                    <button
                      type="button"
                      onClick={() => handleDuplicateSkill(skill)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/10 transition-colors cursor-pointer"
                      title={label('克隆并复制该技能', 'Clone skill')}
                    >
                      <Sparkles size={14} />
                    </button>

                    {/* 编辑技能 */}
                    <button
                      type="button"
                      onClick={() => handleStartEdit(actualIndex)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {label('编辑', 'Edit')}
                    </button>

                    {/* 删除技能 */}
                    <button
                      type="button"
                      onClick={() => setPendingDelete(skill.name)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title={label('删除此技能', 'Delete skill')}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* 展开的规则预览区域 */}
                {isExpanded && (
                  <div className="border-t border-slate-800/80 bg-slate-950/60 p-4 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <FileText size={13} className="text-indigo-400" />
                        <span>{label('规则内容预览', 'Rule Content Preview')}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyContent(skill)}
                        className="text-indigo-400 hover:text-indigo-300 transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <Copy size={12} />
                        <span>{label('复制全部', 'Copy all')}</span>
                      </button>
                    </div>

                    <pre className="text-xs font-mono text-slate-300 bg-slate-950/80 p-3 rounded-xl border border-slate-850/80 overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-60 custom-scrollbar select-text">
                      {skill.content || <span className="text-slate-600 italic">{label('暂无详细规则内容', 'Empty content')}</span>}
                    </pre>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 官方精选推荐预设库 */}
      {presets.length > 0 && <div className="rounded-2xl border border-slate-800/80 bg-slate-900/30 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-800">
          <div className="space-y-0.5">
            <h4 className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <Wand2 size={15} className="text-indigo-400" />
              <span>{label('精选技能预设', 'Curated Skill Presets')}</span>
            </h4>
            <p className="text-[11px] text-slate-500">
              {label('添加后可以按需修改。', 'Customize after adding.')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {presets.map(preset => {
            const alreadyAdded = skills.some(s => s.name.toLowerCase() === preset.name.toLowerCase());

            return (
              <div
                key={preset.id}
                className="p-4 rounded-xl border border-slate-800 hover:border-indigo-500/40 bg-slate-900/60 hover:bg-slate-900/90 transition-all space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-indigo-300 flex items-center gap-1.5">
                      <Code2 size={13} className="text-indigo-400 shrink-0" />
                      <span>{preset.name}</span>
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-medium">
                      {english ? preset.categoryLabelEn : preset.categoryLabelZh}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {english ? preset.descriptionEn : preset.descriptionZh}
                  </p>
                </div>

                <div className="pt-2 flex items-center justify-between border-t border-slate-800/60">
                  <span className="text-[10px] text-slate-500 font-mono">
                    ~{Math.ceil((english ? preset.contentEn : preset.contentZh).length / 4)} tokens
                  </span>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset(preset)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                      alreadyAdded
                        ? 'bg-slate-800 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/20'
                        : 'bg-indigo-600/20 hover:bg-indigo-600 text-indigo-200 hover:text-white border border-indigo-500/30'
                    }`}
                  >
                    <Plus size={13} />
                    <span>{alreadyAdded ? label('再次添加副本', 'Add as copy') : label('加入我的技能', 'Add to My Skills')}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>}
      {pendingDelete !== null && createPortal(
        <div className="sang-ai-portal" data-theme={resolvedTheme}>{(renderConfirm || ((message, onCancel, onConfirm) => <SkillDeleteDialog message={message} english={english} onCancel={onCancel} onConfirm={onConfirm} />))(
          label(`确定删除技能“${pendingDelete}”吗？`, `Delete skill "${pendingDelete}"?`),
          () => setPendingDelete(null),
          () => {
            const index = skills.findIndex(skill => skill.name === pendingDelete);
            if (index !== -1) handleDeleteSkill(index);
            setPendingDelete(null);
          }
        )}</div>,
        document.body
      )}
    </fieldset>
  );
}

interface SkillDeleteDialogProps {
  message: string;
  english: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 删除技能的确认浮层：与配置中心其它弹层一致的遮罩、圆角、配色与动效，支持 Esc 关闭。 */
function SkillDeleteDialog({ message, english, onCancel, onConfirm }: SkillDeleteDialogProps) {
  const label = (zh: string, en: string) => (english ? en : zh);
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previous?.focus();
    };
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900 shadow-2xl shadow-black/50 animate-in fade-in zoom-in-95 duration-150"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-5 pt-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
            <Trash2 size={16} />
          </span>
          <div className="min-w-0 space-y-1.5">
            <h4 id={titleId} className="text-sm font-bold text-slate-100">{label('删除技能', 'Delete Skill')}</h4>
            <p id={descriptionId} className="text-xs leading-relaxed text-slate-400 break-words">{message}</p>
            <p className="text-[11px] leading-relaxed text-slate-500">
              {label('删除后正文与触发描述都会丢弃，需要时得重新添加。', 'Its rules and trigger description are discarded and must be added again.')}
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/60 px-5 py-3">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="rounded-xl bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-700 hover:text-white cursor-pointer"
          >
            {label('取消', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-md shadow-rose-950/40 transition-colors hover:bg-rose-500 cursor-pointer"
          >
            <Trash2 size={13} />
            <span>{label('确认删除', 'Delete')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
