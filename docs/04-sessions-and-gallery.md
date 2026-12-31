# 04. 会话管理、分叉与图片画廊

`SangAIKit` 提供会话历史、按序穿插的思考和工具活动流，以及图片画廊；对话分叉由宿主实现。

---

## 会话存储与图片解耦协议 (`AssistantStorage`)

`useAssistant(runner, storage)` 采用结构与二进制分离的存储架构：

1. **会话快照 (`AssistantSnapshot`)**：保存会话元数据、消息条目（`entries`）、每次请求耗时与 Token 记录（`requests`）以及 Responses API 原生上下文项（`responseItems`）。
2. **可选图片仓库 (`ImageStore`)**：宿主可将 `createIndexedDbImageStore(dbName)` 的结果作为 `storage.images`，独立存储上传附件与 AI 生成图片的 `Blob`，消息内仅保留轻量级元数据 `{ id, name, type, size }`。也可实现自己的图片仓库。
3. **活动顺序保证 (`activity`)**：在同一轮回复中，模型可能交替产生多段「思考推理 (`reasoning`)」、「工具调用 (`tool`)」与「文本输出 (`text`)」。`useAssistant` 严格按照流式事件与 `responseItems` 的先后顺序记录 `entry.activity`，重开会话时完整还原穿插时间线。

切换存储由宿主负责：先停止生成并等待 `busy` 和 `saving` 变为 `false`，再调用 `flush()` 等待待保存的会话写入，成功后销毁并重新初始化组件；保存失败应由宿主处理。未发送的队列仅保存在当前控制器内存中，不会跨组件实例保留。

宿主可通过 `interruptionMessage` 自定义中断提示。`runner` 在达到轮次限制时可调用 `events.onLimit()`，标记回复可继续；使用 `createResponsesSender` 时可将其作为 `onLimit` 传入。下一轮开始时清除旧标记。重做的宿主回调正在执行时，停止会等待回调结束并阻止后续模型请求，但不能自动撤销回调已产生的外部副作用。

用户消息去除首尾空白后超过 180 个字符或 4 行时默认折叠，可手动展开。助手回复中相邻的思考和工具步骤形成过程；包含工具或多个步骤的过程会分组，生成时默认展开，完成后及打开历史会话时默认折叠，单独一段思考仍独立展示。折叠只影响展示，不改变保存的消息或活动顺序。

---

## 自动生成会话标题

**不需要单独的模型或 API Key。** 默认情况下，新会话直接取首条用户消息的前 30 个字符作为标题，不发起标题请求。若希望模型根据首轮对话提炼标题，接入方式取决于你使用的 runner：

- **使用演示应用**：选用已配置的真实模型，在「AI 配置中心 → 其他设置」打开「自动生成会话标题」，再新建会话即可。「本地演示」模拟模式不调用模型生成标题。
- **接入自己的应用**：若使用 `AiSettings`，传入 `showAutoConversationTitle` 才会显示开关，并通过现有配置保存流程保存 `autoConversationTitle`（默认 `false`）。显示开关本身不会发起请求；自定义 runner 还需将开关值与 `events.generateTitle` 一起判断，并用 `events.onTitle` 回传结果。

在 runner 已有的 `createResponsesSender` 配置中加入以下字段即可沿用当前端点和模型：

```ts
generateTitle: config.autoConversationTitle === true && events.generateTitle,
titleStrategy: model.modelId.toLowerCase().startsWith('deepseek') ? 'native' : 'followup',
onTitle: events.onTitle,
```

上例沿用[演示适配器](https://github.com/sangyuxiaowu/SangAIKit/blob/main/demo/useDemoAssistant.ts)的策略；自定义端点应按实际能力选择：

| 策略 | 请求与费用 |
| --- | --- |
| `native`（端点支持原生标题） | 仅在首轮的首次 Responses 请求中附带 `title: { enabled: true }`，从结束事件读取标题，不另发请求。DeepSeek 服务可能在回答后等待最多 5 秒。 |
| `followup`（端点不支持原生标题） | 首轮正常完成后，后台使用同一模型和本轮上下文生成最多 10 个字符的标题。不阻塞后续对话，也不计入 SDK 的会话历史或用量记录，但供应商仍可能计费，不保证命中缓存。 |

独立请求默认生成中文标题，可用 `titleLanguage: 'en'` 改为英文。模型支持时可传 `titleReasoningEffort: 'none'` 关闭该请求的思考。错误通过 `onTitleError` 报告，未提供时记录到控制台；独立请求不触发 `onRequest`、`onHistory` 或 `onUsage`。

自动命名只针对新会话首轮，不会为历史会话补生成。请求失败、没有返回标题、用户停止或流提前交接时，保留首条消息截取的标题。宿主指定的标题和用户手动改过的标题都不会被覆盖。

---

## 对话分叉 (`onFork`) 与安全重做 (`regenerate`)

### 1. 从任意助手回复分叉会话
当宿主向 `AiAssistant` 传入 `onFork` 回调时，每条已完成的 AI 回复底部都会展示分叉按钮（`<GitFork />`）：
- 点击后组件触发 `onFork({ sessionId, entryId, responseItemCount })`。
- 宿主负责验证截断标记、截断该条回复之后的 `entries` 与 `responseItems`、复制所需图片并创建新会话；分支命名由宿主决定。

### 2. 重新生成（Redo）
- 重新生成按钮默认仅出现在**最后一条已完成的 AI 回复**上；宿主可通过 `assistant.canRegenerate` 控制显示。
- 通用控制器重新发送最近一条用户消息，复用其图片附件，并截断该轮的会话上下文；历史会话也可重新生成。旧会话缺少原生历史截断标记时，会根据消息重建上下文，无法完整恢复原生工具和思考记录。
- 原回复中的图片引用保留在会话画廊中，重新生成不会删除已生成的图片。
- 默认允许重新生成和手动重试，即使本轮包含工具操作。重做可能再次调用工具或产生费用，SDK 不会自动撤销外部操作。
- 宿主可通过 `beforeRegenerate` 在每次执行前检查会话和消息，并自行回退副作用。返回 `true` 后才重置本轮并执行；返回 `false` 或抛错时不会修改对话或发起请求，抛出的错误会显示在对话中。
- 回调期间 SDK 会阻止重复操作及会话切换；若宿主更换存储适配器，旧操作不会继续执行。外部操作与会话保存并非原子事务：即使宿主回退成功，后续保存仍可能失败，SDK 会报告错误，但不会声称外部状态已自动回滚。宿主应根据业务处理失败和恢复。

```tsx
const assistant = useAssistant(runner, storage, {
  beforeRegenerate: async ({ session, userEntry, assistantEntry, confirm }) => {
    if (!await hostCanRedo(session, userEntry, assistantEntry)) return false;

    const approved = await confirm(
      '重新生成可能再次执行文档操作，是否继续？',
      { title: '确认重新生成', confirmLabel: '继续', cancelLabel: '取消', danger: true }
    );
    if (!approved) return false;

    await hostUndoEffects(session, assistantEntry);
    return true;
  }
});

const viewAssistant = {
  ...assistant,
  canRegenerate: assistant.canRegenerate !== false && hostAllowsRedo
};
```

`viewAssistant` 可传给 `AiAssistant` 提前控制入口显示；该标志不是安全校验，实际执行时仍由 `beforeRegenerate` 检查。回调收到的是会话和消息的快照副本。

### 3. 组件内确认弹窗 (`assistant.confirm`)

宿主可在执行敏感操作前调用 `assistant.confirm`，用于获取用户对外部副作用的明确授权，例如重新生成并再次调用工具、删除文档、覆盖宿主数据、执行不可撤销操作或产生费用的操作。组件会在面板内部展示确认条，并返回用户选择结果；宿主无需自行实现弹窗状态或渲染确认组件。

```tsx
async function deleteDocument() {
  const approved = await assistant.confirm(
    '删除后将无法恢复当前文档，是否继续？',
    {
      title: '确认删除文档',
      confirmLabel: '删除',
      cancelLabel: '取消',
      danger: true
    }
  );

  if (!approved) return;
  await hostDeleteDocument();
}
```

- `assistant.confirm(message, options?)`：打开组件内确认条，并在确认或取消后解析为 `Promise<boolean>`。
- `message`：确认说明，必填。
- `options.title`：可选标题，未提供时使用组件默认确认标题。
- `options.confirmLabel`：可选确认按钮文案，默认为「确认」。
- `options.cancelLabel`：可选取消按钮文案，默认为「取消」。
- `options.danger`：是否使用危险操作样式，默认为 `true`；传入 `false` 可使用普通确认样式。
- 用户点击取消、按面板 `Escape`、关闭面板或确认请求失效时，Promise 返回 `false`。
- 用户点击确认按钮时，Promise 返回 `true`。
- 同一时刻只保留一个确认请求；再次调用会先取消前一个未完成请求，并展示新的确认内容。
- 此方法适合宿主删除文档、覆盖内容、执行不可撤销操作等场景，不会自动执行宿主业务逻辑。宿主应根据返回值决定是否继续。

组件当前会通过公开控制器暴露 `assistant.confirmation`；它表示正在等待用户选择的确认请求，宿主通常只需调用 `assistant.confirm(...)`。只有需要读取弹窗状态或主动调用 `resolve` 的高级集成场景才直接使用 `assistant.confirmation`。

在 `beforeRegenerate` 回调中可直接使用上下文提供的 `confirm` 入口：

```tsx
beforeRegenerate: async ({ confirm }) => {
  return confirm('重新生成可能再次执行文档操作，是否继续？', {
    title: '确认重新生成',
    confirmLabel: '继续',
    cancelLabel: '取消',
    danger: true
  });
}
```

这与 `assistant.confirm(...)` 使用相同的组件内部弹窗和结果协议。

---

## 历史会话与图片画廊 (`SessionList`)

点击助手右上角的「历史对话」按钮可进入双视图管理面板：

### 1. 历史对话视图
- 支持按标题关键词实时检索会话、内联重命名会话标题、查看每个会话的更新时间与消息条数，以及带确认拦截的会话删除。内置控制器在配置 `storage.images` 时会调用其 `deleteSessionImages` 清理关联图片。

### 2. 图片画廊视图 (Image Gallery)
画廊自动聚合所有会话中的图片资源，并提供四大分类标签：
- **全部 (`all`)**：展示所有会话中的图片并汇总占用体积。
- **AI 生图 (`generated`)**：由 `generate_image` 工具生成的作品，自动提取并展示生图 `prompt` 提示词。
- **过程预览 (`preview`)**：由宿主通过 `classifyGalleryImage` 归类为过程渲染图或画布快照的图像。
- **参考附件 (`attachment`)**：用户在输入框上传或粘贴的参考图。

### 3. 画廊图片置入宿主工作区 (`imageInsertAction`)
宿主可通过以下两个属性打通「AI 画廊 -> 宿主画布」的闭环：
- **`assistant.insertImage(item)`**：接收 `{ sessionId, imageId, name, category, prompt }`，由宿主读取图片 `Blob` 并渲染到工作区文档中。
- **`imageInsertAction`**：精细控制画廊卡片上的置入按钮行为：
  - `visible`：是否显示置入按钮
  - `enabled`：当前是否允许置入（设为 `false` 时按钮禁用并展示 `disabledReason` 悬停提示）
  - `label` / `successLabel`：自定义按钮文案（如「置入画布」/「已置入」）
  - `isVisible(item)`：按单张图片粒度控制是否可置入（默认排除 `preview` 类别，宿主可自定义放开）
