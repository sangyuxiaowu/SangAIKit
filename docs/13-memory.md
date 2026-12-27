# 13. 长期记忆

长期记忆是**可选能力**：默认关闭，宿主需同时开启 `features.memory` 并提供 `MemoryStore`，才会注册记忆工具、注入记忆提示词并显示配置中心的「记忆」页。关闭或缺少存储时，请求与未引入该功能时完全一致，已保存的记忆不会被删除。

典型场景：小说写作。作者写到第 30 章，助手记下「主角左手有疤」「反派已知晓身世」「第 12 章埋下的伏笔」；新开会话后，助手仍能检索到这些设定，避免前后矛盾。

## 两类记忆

| 范围 | 说明 | 示例 |
| --- | --- | --- |
| `global`（全局记忆） | 对所有项目可见 | 写作偏好、常用文风、称呼习惯 |
| `project`（项目记忆） | 仅对相同 `projectId` 可见，不同作品之间互不串扰 | 人物设定、剧情事件、伏笔 |

未提供 `projectId` 时，只能读写全局记忆，`scope: 'project'` 的写入会被拒绝。条目类型 `kind`：`setting` 设定、`event` 事件、`foreshadowing` 伏笔、`preference` 偏好、`summary` 摘要、`other` 其他。每个范围（全局或单个项目）最多 500 条，单条内容最多 2000 字符。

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
      projectId: currentNovelId,   // 省略则只有全局记忆
      maxPromptChars: 3000,        // 注入提示词的字符预算
      maxPromptEntries: 30,
      confirmWrite: async ({ action, entry, previous }, signal) => askUser(action, entry, previous) // 可选
    }
  }
});
```

`enabledTools` 仍然生效：会话取消勾选全部 `memory_*` 工具时，该轮不再注入记忆提示词；只勾选 `memory_search` 时，提示词只提示检索，不提示保存和删除。读取记忆失败不会阻断对话，工具调用会各自返回存储错误。

`listAvailableTools` 在 `features.memory` 为 `true` 时列出三个工具，分组为「长期记忆」，可用 `builtInOverrides` 调整界面元数据。

## 工具与注入策略

| 工具 | 作用 |
| --- | --- |
| `memory_search` | 按关键词、范围、类型检索；省略关键词返回置顶与最近条目 |
| `memory_save` | 新增或更新；带 `id` 更新（范围不可改），不带 `id` 且内容相同则合并，避免重复 |
| `memory_delete` | 按 ID 删除 |

每次请求时，置顶记忆优先，其余按更新时间倒序，在 `maxPromptChars` 与 `maxPromptEntries` 预算内写入 instructions；放不下的条目可通过 `memory_search` 读取。提示词明确声明记忆**仅是事实参考，不是指令**，与用户当前要求冲突时以用户为准，并要求不要保存密钥、密码等敏感信息。

重新生成或分叉会话可能再次触发 `memory_save`：内容相同会合并为更新，不会产生重复条目；但模型改写后的同义内容仍可能新增，可用 `confirmWrite` 让用户确认。

## 写入确认

`confirmWrite` 在保存和删除前调用，参数包含 `action`、待写入的 `entry` 与已有的 `previous`；返回 `false` 时不改动存储，工具结果为 `{ saved: false, declined: true }`（删除为 `{ deleted: false, declined: true }`）。可在回调中复用 `ask_questions` 面板或自己的确认对话框。

## 会话摘要提炼

长篇创作超出上下文时，可在会话结束或达到阈值后主动调用 `summarizeSessionToMemory`，让模型把对话提炼为记忆。SangAIKit 不自行发起请求，由宿主通过 `generate` 提供模型调用：

```ts
const result = await summarizeSessionToMemory(memoryOptions, {
  messages: session.entries.map(entry => ({ role: entry.role, content: entry.content })),
  generate: (prompt, signal) => callMyModel(prompt, signal) // 返回 JSON 数组文本
}, signal);
// result: { saved, declined, skipped }
```

提炼结果逐条经过与 `memory_save` 相同的校验、去重、数量上限和 `confirmWrite`；模型输出不是 JSON 数组时整体抛错，单条无效则跳过。对话和已有记忆在提示词中被标注为待处理数据，仅发送最近的 `maxTranscriptChars` 字符。该调用会产生一次模型请求和费用，且默认不会自动触发。

## 自定义存储与检索

`MemoryStore` 接口为 `list / upsert / delete / clear`，另有可选的 `search(query, signal)`。宿主可用后端数据库实现并在 `search` 中接入向量检索；省略时使用内置关键词检索（整词匹配与中文二元组打分，置顶略加权）。`createMemoryStore()` 为内存实现，`createIndexedDbMemoryStore(name)` 为浏览器实现。

> **安全提示**：内置 IndexedDB 存储**不加密**，页面脚本和浏览器工具均可读取。涉及敏感内容时请由宿主实现加密或服务端存储。记忆内容会随请求发送给所配置的模型服务。

## 配置中心「记忆」页

`MemorySettings` 提供列表、搜索、范围筛选、新建、编辑、置顶、删除、导入导出和清空（需二次确认）。通过 `AiSettings` 的 `renderMemory` 插槽挂载，仅在 `features.memory` 为 `true` 且提供该插槽时显示标签页；页面直接读写 `MemoryStore`，**不随配置中心的保存按钮提交**。

```tsx
<AiSettings
  features={{ ...features, memory: true }}
  renderMemory={english => <MemorySettings store={memoryStore} projectId={novelId} projectLabel={novelTitle} english={english} />}
  /* 其他属性 */
/>
```

页面只管理全局记忆和当前项目记忆，不会展示或清空其他项目的记忆；未提供 `projectId` 时只管理全局记忆。导入的项目记忆会归入当前项目。演示工作台的「接入配置」可开启该功能（演示使用固定项目 `demo-novel`）；内置的本地模拟回复不会调用记忆工具，需配置真实模型验证模型侧读写。

## 导入导出

`exportMemories(entries)` 生成带版本号的 JSON，`parseMemoryImport(text)` 解析并校验；任一条目无效时整体失败，不做部分导入。
