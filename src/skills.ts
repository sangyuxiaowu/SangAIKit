import type { AiSkillConfig } from './settingsTypes';

export const MAX_SKILLS = 50;
/** 宿主随代码下发的内置技能上限；超出按数组顺序截断，不抛错，避免宿主多写条目就让整轮请求失败 */
export const MAX_BUILT_IN_SKILLS = 20;
export const MAX_SKILL_CONTENT = 50000;

export function normalizeSkills(value: unknown): AiSkillConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SKILLS) throw new Error('Skills must be a list of at most 50 entries.');
  const names = new Set<string>();
  return value.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid skill.');
    const { name, description, content } = entry;
    if (typeof name !== 'string' || name.trim().length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name.trim())) throw new Error('Skill name must use lowercase letters, digits and single hyphens (1-64 characters).');
    const normalizedName = name.trim();
    if (names.has(normalizedName)) throw new Error('Duplicate skill name: ' + normalizedName);
    names.add(normalizedName);
    if (typeof description !== 'string' || !description.trim() || description.length > 1000) throw new Error('Skill description must contain 1-1000 characters.');
    if (typeof content !== 'string' || !content.trim() || content.length > MAX_SKILL_CONTENT) throw new Error('Skill content must contain 1-50000 characters.');
    return { name: normalizedName, description: description.trim(), content };
  });
}

/**
 * 合并内置技能与用户技能。
 * 用户技能优先：同名时以用户自定义的版本为准，内置副本不参与注入（内置正文只读，用户想改就新建同名技能覆盖）。
 * 内置技能随宿主应用代码下发、不落用户配置，自身最多 MAX_BUILT_IN_SKILLS 条；与用户技能合计超过 MAX_SKILLS 时
 * 按用户在前、内置在后的顺序截断，都不抛错——发送链路上抛错会造成整轮请求失败。
 */
export function mergeSkills(builtInSkills: AiSkillConfig[] = [], userSkills: AiSkillConfig[] = []): AiSkillConfig[] {
  const builtIn = normalizeSkills(Array.isArray(builtInSkills) ? builtInSkills.slice(0, MAX_BUILT_IN_SKILLS) : builtInSkills);
  const user = normalizeSkills(userSkills);
  const overridden = new Set(user.map(skill => skill.name));
  const keptBuiltIn = builtIn.filter(skill => !overridden.has(skill.name));
  return [...user, ...keptBuiltIn].slice(0, MAX_SKILLS);
}

export function skillsPrompt(skills: AiSkillConfig[] = []): string {
  if (!skills.length) return '';
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const summaries = skills.map(skill => `<skill name="${skill.name}">${escape(skill.description)}</skill>`).join('\n');
  return `## Available Skills
当用户的任务或需求与以下任一技能匹配时，在继续操作前，请使用确切的技能名称调用\`skill\`工具，阅读其完整规则。
<available_skills>
${summaries}
</available_skills>`;
}

export function readSkill(skills: AiSkillConfig[], input: Record<string, unknown>): AiSkillConfig {
  if (Object.keys(input).some(field => field !== 'name')) throw new Error('skill only accepts name.');
  if (typeof input.name !== 'string') throw new Error('Skill name is required.');
  const skill = skills.find(entry => entry.name === input.name);
  if (!skill) throw new Error('Skill not found: ' + input.name);
  return { ...skill };
}