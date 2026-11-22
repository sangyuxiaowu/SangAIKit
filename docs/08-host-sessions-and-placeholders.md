# 08. 宿主会话与工具选择

本章介绍宿主如何启动会话、配置会话专属提示词和工具集，以及在会话中调整工具选择。统一工具注册、占位符和输入框工具栏分别见[工具注册与会话工具](./09-tool-registry.md)、[占位符与快照](./10-placeholders.md)和[输入框与工具栏](./11-composer-and-toolbar.md)。

---

## 一、宿主启动新会话（`startSession` / `newSession`）

宿主可通过 `assistant.newSession(options)` 或 `assistant.startSession?.(options)` 主动创建新会话，传入本次会话专属的系统提示词、是否对用户展示系统提示词、首条用户提示词以及本会话的可用工具集。

内置控制器在请求进行中或保存操作进行中不会启动新会话。`enabledTools` 为 `undefined` 时不指定白名单，空数组表示不启用任何工具；发送器应接收该会话的工具配置。

```ts
await assistant.newSession({
  title: '小说创作：寒雾古城',
  systemPrompt: '你是一位擅长东方悬疑长篇小说的共创编辑……',
  showSystemPrompt: true, // true 时在消息流顶部显示可折叠系统提示词卡片
  initialPrompt: '请结合{{故事介绍}}与{{卷纲}}，围绕{{角色:张三}}设计第一章开篇。',
  autoSend: true, // 默认 true：创建会话后立即发送首条提示词
  enabledTools: ['query_novel_outline', 'query_character_sheet', 'list_fonts']
});
```

### 随时调整本会话可用工具与右上角面板开关

在会话进行中的任意时刻，宿主都可以调用 `assistant.setSessionTools(toolNames, sessionId?)` 更新该会话的工具列表。

当 `<AiAssistant>` 收到非空 `availableTools`、控制器提供 `setSessionTools` 且工具选择器开启时，标题栏会显示带搜索与树形分组复选框的工具面板。若宿主计划在 `renderComposerToolbar` 中自行实现工具选择，可单独关闭右上角自带工具设置：

```tsx
// 方式 1：通过组件 Prop 关闭（优先级最高）
<AiAssistant showHeaderToolPicker={false} availableTools={availableTools} ... />

// 方式 2：通过全局 features 开关关闭
<AiAssistant features={{ ...features, sessionToolPicker: false }} availableTools={availableTools} ... />
```

宿主也可以直接复用导出的 `<SessionToolTree />` 组件（或子路径 `sang-ai-kit/session-tool-tree`）将带搜索的树形分组工具选择器嵌入到自己的工具栏弹层中。

```ts
// 动态调整当前会话的工具列表
await assistant.setSessionTools?.(['query_novel_outline', 'generate_image']);
```
更新后的工具选择会用于后续请求。
