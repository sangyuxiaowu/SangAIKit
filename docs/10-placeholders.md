# 10. 占位符与发送时快照

用户消息与系统提示词支持宿主定义的 `{{占位符}}`，适用于小说写作、文档审校等需要动态上下文的场景。

## 解析与持久化

1. 占位符同时受 `features.placeholders`（默认 `true`）与 `PlaceholderConfig.enabled` 控制；宿主还需提供 `placeholders` 配置。
2. 发送消息或启动会话时，按 `items` 和 `resolve(key, context)` 单遍非递归解析，`context.target` 标识 `user` 或 `system`。解析结果中包含的 `{{...}}` 不会再次展开。
3. 用户消息的 `rawContent`、`sentContent` 和 `placeholders` 保存原文、实际发送文本及快照；会话的 `systemPrompt`、`sentSystemPrompt` 和 `systemPromptPlaceholders` 保存系统提示词对应信息。
4. 界面展示可点击的占位符标签与发送时快照；重新生成保留原快照，不会重新读取已经变化的宿主数据。

```ts
const assistant = useAssistant(runner, storage, {
  features,
  placeholders: {
    enabled: features.placeholders,
    items: [
      { key: '故事介绍', label: '故事介绍', group: '设定' },
      { key: '卷纲', label: '当前卷纲', group: '大纲' },
      { key: '角色:张三', label: '角色：张三', group: '角色' }
    ],
    resolve: async key => fetchLatestContextByKey(key)
  }
});
```

## 自定义发送器

- 用户消息通过 `getEntryModelContent(entry)` 获取实际发送文本；转换为 `ChatMessage` 时也可保留 `sentContent`。
- 系统提示词通过 `getSessionSystemPrompt(events.session, fallback)` 获取实际发送文本。直接调用 `createResponsesSender` 时，也可传入 `placeholders` 解析 `instructions`。
- 未列出的键默认不调用解析器，保留原文且不生成快照；需要动态键时设置 `allowDynamic: true`。已匹配的键如果解析器未返回字符串，则保留原文并记录未解析快照。
- 队列消息在实际发送时合并并解析占位符，而非在入队时生成快照。队列启用方式见[生成期间排队发送](./03-features-and-tools.md#生成期间排队发送)。

输入占位符的工具栏示例见[输入框与工具栏](./11-composer-and-toolbar.md)。