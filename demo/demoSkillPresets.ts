import type { SkillPreset } from '../src/SkillSettings';

/**
 * 演示用「精选技能预设」：只是仓库里的候选文案，用户点「加入我的技能」后才会复制成自己的可编辑技能。
 * 与 demoBuiltInSkills 的区别：内置技能随代码直接生效、只读；预设需要用户主动添加，添加后可随意改写。
 */
export const DEMO_SKILL_PRESETS: SkillPreset[] = [
  {
    id: 'demo-citation',
    category: 'writing',
    categoryLabelZh: '写作',
    categoryLabelEn: 'Writing',
    name: 'demo-citation-format',
    descriptionZh: '需要引用数据、法规或第三方结论时读取：标注口径、来源写法与禁止情形。',
    descriptionEn: 'Read when citing data, regulations or third-party findings: notation, sourcing and prohibited cases.',
    contentZh: `# 引用与数据口径

## 写法
- 数据必须带口径与时间范围，例如「2026 年 Q3 内部统计，未审计」。
- 法规引用写全称 + 条款号，不写「相关规定」。
- 第三方结论注明来源与发布时间，二手转述要标「转引」。

## 禁止
- 不写无来源的百分比与「业内普遍认为」。
- 不把预测写成已发生事实。
- 同一文档内同一指标只用一个口径，不要混用同比与环比。`,
    contentEn: `# Citations and Data Scope

## Style
- Always state scope and period for data, e.g. "internal, Q3 2026, unaudited".
- Cite regulations by full name plus article number.
- Mark third-party findings with source and date; flag second-hand references.

## Prohibited
- No unsourced percentages or "widely believed".
- Never present forecasts as facts.
- One metric keeps one scope across the document.`
  },
  {
    id: 'demo-release-note',
    category: 'delivery',
    categoryLabelZh: '交付',
    categoryLabelEn: 'Delivery',
    name: 'demo-release-note',
    descriptionZh: '撰写版本发布说明、变更记录或升级公告时读取：分区顺序与条目写法。',
    descriptionEn: 'Read when writing release notes, changelogs or upgrade notices: section order and entry format.',
    contentZh: `# 发布说明结构

## 分区顺序
1. 一句话概括本次发布影响范围。
2. 破坏性变更（无则明确写「无」）。
3. 新增能力、修复项，各按影响面从大到小排列。
4. 升级步骤与回滚方式。

## 条目写法
- 每条写「变更 + 影响对象 + 操作建议」，不写内部代号。
- 同一条目只描述一件事，合并改动要拆开。
- 修复项标注问题现象，方便用户对上自己的遭遇。`,
    contentEn: `# Release Note Structure

## Section order
1. One line on the blast radius of this release.
2. Breaking changes (state "none" explicitly if so).
3. New capabilities and fixes, largest impact first.
4. Upgrade and rollback steps.

## Entries
- Each entry states change, affected scope and action.
- One change per entry.
- Fixes describe the symptom users saw.`
  },
  {
    id: 'demo-proofreading',
    category: 'writing',
    categoryLabelZh: '写作',
    categoryLabelEn: 'Writing',
    name: 'demo-proofreading',
    descriptionZh: '交付前润色或校对正文时读取：删冗余、统一术语、处理中英混排的检查清单。',
    descriptionEn: 'Read before polishing or proofreading: remove redundancy, unify terms, fix mixed CJK/Latin spacing.',
    contentZh: `# 校对清单

## 冗余
- 删「进行」「加以」「予以」这类空动词，直接写动作。
- 删「基本上」「一定程度上」这类无信息量的限定。

## 术语
- 同一概念全文只用一个词，首次出现给英文原文。
- 产品名、模块名与代码中的命名保持一致。

## 排版
- 中英文之间不加多余空格，但数字与单位之间保留半角空格。
- 括号统一用中文全角，括号内为纯英文时用半角。`,
    contentEn: `# Proofreading Checklist

## Redundancy
- Drop empty verbs; state the action directly.
- Remove hedges that carry no information.

## Terminology
- One concept, one term; give the original English on first use.
- Product and module names match the codebase.

## Typography
- No padded spaces between CJK and Latin, keep a thin space before units.
- Use full-width parentheses in Chinese text.`
  }
];
