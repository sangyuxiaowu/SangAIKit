# 13. 长期记忆

长期记忆是**可选能力**：默认关闭，宿主需同时开启 `features.memory` 并提供 `MemoryStore`，才会注册记忆工具、注入记忆提示词并显示配置中心的「记忆」页。关闭或缺少存储时，请求与未引入该功能时完全一致，已保存的记忆不会被删除。

记忆可用于记录跨会话有价值的内容，例如用户偏好、项目约定、重要决策和待办事项；新开会话后，助手仍可检索这些信息。

## 两类记忆

| 范围 | 说明 | 示例 |
| --- | --- | --- |
| `global`（全局记忆） | 对所有项目可见 | 用户偏好、沟通习惯 |
| `project`（项目记忆） | 仅对相同 `projectId` 可见，不同项目之间互不串扰 | 项目约定、重要决策、待办事项 |

未提供 `projectId` 时，只能读写全局记忆，`scope: 'project'` 的写入会被拒绝。默认条目类型 `kind`：`fact` 事实、`preference` 偏好、`decision` 决策、`task` 任务、`setting` 设定或配置、`event` 事件、`summary` 摘要、`other` 其他，宿主也可自定义类型。每个范围（全局或单个项目）最多 500 条，单条内容最多 2000 字符。

## 接入

```ts
import { createIndexedDbMemoryStore, createResponsesSender } from 'sang-ai-kit';

const memoryStore = createIndexedDbMemoryStore('my-app-memory');

const sender = createResponsesSender({
  baseURL, apiKey, model,
  builtIn: {
    config,
    features: { ...features, memory: true },
    memory: {
      store: memoryStore,
      projectId: currentProjectId, // 省略则只有全局记忆
      injectPrompt: true,          // 默认 true；false 时仍可由模型调用记忆工具
      maxPromptChars: 3000,        // 注入提示词的字符预算
      maxPromptEntries: 30,
      confirmWrite: async ({ action, entry, previous }, signal) => askUser(action, entry, previous) // 可选
    }
  }
});
```

`enabledTools` 仍然生效：未启用任何记忆工具，或只启用写入、删除、索引浏览而没有 `memory_search` 和 `memory_get` 时，不读取存储或注入记忆。`injectPrompt: false` 也不自动读取或注入，但不会禁用记忆工具，模型仍可主动调用。只有 `memory_search` 而没有 `memory_get` 时，注入在预算内的完整记忆。读取记忆失败不会阻断对话，工具调用会各自返回存储错误。

`listAvailableTools` 在 `features.memory` 为 `true` 时列出五个工具，分组为「长期记忆」，可用 `builtInOverrides` 调整界面元数据。

## 自定义记忆类型

通过 `MemoryOptions.kinds` 替换默认类型；同一份配置还应传给 `MemorySettings`，以保持工具、摘要和界面一致：

```tsx
import { MemorySettings, type MemoryKindDefinition, type MemoryOptions } from 'sang-ai-kit';

const kinds: MemoryKindDefinition[] = [
  { id: 'character', label: { zh: '人物', en: 'Character' }, description: '人物档案与关系' },
  { id: 'plot', label: { zh: '情节', en: 'Plot' }, description: '情节发展与线索' }
];
const memory: MemoryOptions = { store: memoryStore, projectId, kinds };
// 在 createResponsesSender 的 builtIn.memory 及 summarizeSessionToMemory 中传入 memory。
<MemorySettings store={memory.store} projectId={memory.projectId} kinds={memory.kinds} english={english} />;
```

配置至少包含一个类型，`id` 必须唯一，且由 1–64 个英文字母、数字、下划线或连字符组成；中文标签和模型描述不能为空，英文标签可省略。模型工具和摘要提炼使用配置中的标识及描述；新建记忆未指定类型时，自定义配置使用首项，默认配置使用 `other`。

存储和导入只校验类型标识格式，不依赖当前配置，因此更换配置不会删除原有记忆。未在当前配置中的类型在设置页以原标识显示，仍可编辑、删除或改为当前类型；工具可通过不指定类型的检索找到它，但按类型筛选和显式写入仅接受当前配置中的类型。

## 工具与注入策略

| 工具 | 作用 |
| --- | --- |
| `memory_search` | 按关键词、范围、类型检索；可用 `queries` 提供多个同义词或相关词；省略关键词返回置顶与最近条目 |
| `memory_list` | 按范围和类型分页浏览记忆索引；用 `nextOffset` 读取下一页 |
| `memory_get` | 按 ID 批量读取完整记忆；不存在或不可见的 ID 会使调用报错 |
| `memory_save` | 新增或更新；带 `id` 更新（范围不可改），不带 `id` 且内容相同则合并，避免重复 |
| `memory_delete` | 按 ID 删除 |

启用 `memory_get` 时，每次请求优先注入置顶记忆全文，再注入其他记忆的 ID、范围、类型、标题和标签；无标题时使用最多 100 字符的正文摘录。模型可根据索引调用 `memory_get` 读取详情；索引可能不完整，可使用 `memory_list` 分页浏览。`maxPromptChars` 与 `maxPromptEntries` 限制注入内容，放不下的条目会跳过；预算小于基础提示词时不注入。提示词由系统管理，不提供编辑入口。

检索不依赖向量数据库：当前模型可根据问题选择索引，或通过 `memory_search` 的 `queries` 提供相关词后再判断结果。模型可能漏检，关键词检索本身不具备语义理解能力；分页期间记忆发生增删时，偏移位置可能变化。

重新生成或分叉会话可能再次触发 `memory_save`：内容相同会合并为更新，不会产生重复条目；但模型改写后的同义内容仍可能新增，可用 `confirmWrite` 让用户确认。

## 写入确认

`confirmWrite` 在保存和删除前调用，参数包含 `action`、待写入的 `entry` 与已有的 `previous`；返回 `false` 时不改动存储，工具结果为 `{ saved: false, declined: true }`（删除为 `{ deleted: false, declined: true }`）。可在回调中复用 `ask_questions` 面板或自己的确认对话框。

## 会话摘要提炼

会话结束或达到上下文阈值后，可主动调用 `summarizeSessionToMemory`，让模型把对话提炼为记忆。SangAIKit 不自行发起请求，由宿主通过 `generate` 提供模型调用：

```ts
const result = await summarizeSessionToMemory(memoryOptions, {
  messages: session.entries.map(entry => ({ role: entry.role, content: entry.content })),
  generate: (prompt, signal) => callMyModel(prompt, signal) // 返回 JSON 数组文本
}, signal);
// result: { saved, declined, skipped }
```

提炼结果逐条经过与 `memory_save` 相同的校验、去重、数量上限和 `confirmWrite`；模型输出不是 JSON 数组时整体抛错，单条无效则跳过。对话和已有记忆在提示词中被标注为待处理数据，仅发送最近的 `maxTranscriptChars` 字符。该调用会产生一次模型请求和费用，且默认不会自动触发。

## 自定义存储与检索

`MemoryStore` 接口为 `list / upsert / delete / clear`，另有可选的 `search(query, signal)`。宿主可自定义检索；多关键词会逐个调用该方法并合并排序。省略时使用内置关键词检索，对标题和标签加权，支持中文二元组及多个查询词。`memory_list` 和 `memory_get` 使用 `list` 而非自定义 `search`。`createMemoryStore()` 为内存实现，`createIndexedDbMemoryStore(name)` 为浏览器实现。

> **安全提示**：内置 IndexedDB 存储**不加密**，页面脚本和浏览器工具均可读取。涉及敏感内容时请由宿主实现加密或服务端存储。记忆内容会随请求发送给所配置的模型服务。

## 配置中心「记忆」页

`MemorySettings` 提供列表、搜索、范围筛选、新建、编辑、置顶、删除、导入导出和清空（需二次确认）。通过 `AiSettings` 的 `renderMemory` 插槽挂载，仅在 `features.memory` 为 `true` 且提供该插槽时显示标签页；页面直接读写 `MemoryStore`，**不随配置中心的保存按钮提交**。

```tsx
<AiSettings
  features={{ ...features, memory: true }}
  renderMemory={english => <MemorySettings store={memoryStore} projectId={projectId} projectLabel={projectName} english={english} />}
  /* 其他属性 */
/>
```

页面只管理全局记忆和当前项目记忆，不会展示或清空其他项目的记忆；未提供 `projectId` 时只管理全局记忆。导入的项目记忆会归入当前项目。演示工作台的「接入配置」可开启该功能（演示使用固定项目 `demo-novel`）；内置的本地模拟回复不会调用记忆工具，需配置真实模型验证模型侧读写。

## 导入导出

`exportMemories(entries)` 生成带版本号的 JSON，`parseMemoryImport(text)` 解析并校验；任一条目无效时整体失败，不做部分导入。
