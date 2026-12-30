# 02. 快速开始与宿主接入

本章节介绍如何在 React 19 + Vite 宿主项目中接入 `SangAIKit`，并配置浮窗状态、配置存储、流式会话控制器与各 UI 插槽。

---

## 环境要求与安装

- **运行环境**：Node.js（Vite 要求 `20.19+` 或 `22.12+`）、Bun 及现代浏览器
- **核心对等依赖**：`react@^19.0.0`、`react-dom@^19.0.0`、`openai`、`lucide-react`

### 1. 同级目录本地开发接入

在宿主项目的 `package.json` 中添加本地文件引用：

```json
{
  "dependencies": {
    "sang-ai-kit": "file:../SangAIKit"
  }
}
```

当本地链接存在多份 React 实例时，请在宿主的 `vite.config.ts` 中配置 `resolve.dedupe`：

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom']
  }
});
```

当宿主使用 Vite 时，还应排除 `sang-ai-kit` 的依赖预构建，让包源码中的两个内置 Web Worker 使用原始相对路径解析：

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom']
  },
  optimizeDeps: {
    exclude: ['sang-ai-kit']
  }
});
```

此配置用于解决使用包源码的宿主中，Worker 被预构建到 `.vite/deps` 后，其相对 URL 被错误重写的问题。SangAIKit 包含以下两个相对路径 Worker：

- `src/background-removal/inference.worker.ts`：ONNX 推理 Worker。
- `src/background-removal/colorMatting.worker.ts`：颜色抠图 Worker。

排除预构建后，Vite 会保留包中的源码入口和 `new Worker(new URL(..., import.meta.url), { type: 'module' })` 相对路径解析。若宿主只需部分聊天和配置功能，但仍希望禁用依赖预构建以避免 Worker 路径异常，也可使用上面的完整包排除配置；修改后建议删除宿主的 `node_modules/.vite` 缓存并重启 Vite 开发服务器。

> **样式免配置**：`AiAssistant` 与 `AiSettings` 会自动引入已编译并限定在 `:where(.cf-ai-panel, .sang-ai-settings, .sang-ai-portal)` 作用域下的工具类样式，宿主项目**无需安装或配置 Tailwind CSS**。

---

## 最小化后端代理接入示例

若宿主使用自有后端接口转发模型请求，只需实现 `AssistantStorage` 与 `AssistantRunner` 即可驱动 `useAssistant`：

```tsx
import {
  AiAssistant,
  useAssistant,
  useFloatingPanel,
  type AssistantRunner,
  type AssistantSnapshot,
  type AssistantStorage
} from 'sang-ai-kit';

const storage: AssistantStorage = {
  async load() {
    const raw = localStorage.getItem('my-app-ai-sessions');
    return raw ? (JSON.parse(raw) as AssistantSnapshot) : null;
  },
  async save(snapshot) {
    localStorage.setItem('my-app-ai-sessions', JSON.stringify(snapshot));
  }
};

const runner: AssistantRunner = async (messages, events) => {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
    signal: events.signal
  });
  if (!response.ok) throw new Error('AI 服务请求失败');
  events.onText(await response.text());
};
```

`AiAssistant` 不读取或强制要求前端 API Key；`active` 只需提供模型视觉能力。后端代理自行处理鉴权；提交前 `assistant.send` 拒绝时界面显示错误并恢复草稿，提交后的执行错误由控制器报告。使用 `createResponsesSender` 直连时，省略或留空 `apiKey` 不会发送 `Authorization`；需要认证的服务仍须提供有效凭据。

若模型、系统提示词与生图服务均由宿主后端管理，可隐藏组件内的设置入口，并隐藏模型选择控件：

```tsx
<AiAssistant
  {...assistantViewProps}
  showSettingsButton={false}
  renderModelControls={() => null}
/>
```

在这种模式下，建议由后端负责身份鉴权、系统提示词与工具策略；将生图作为后端工具执行，不在浏览器中保存供应商密钥或调用供应商生图端点。自定义 `AssistantRunner` 应将流式文本、工具状态和用量等事件转发到对应的 `events` 回调；请求失败时抛出错误，并把 `events.signal` 传给请求以支持停止生成。上传图片应按宿主的鉴权策略传给后端，避免把敏感配置放在组件 props 或浏览器存储中。`showSettingsButton` 默认为 `true`，可按接入模式单独关闭，便于其他接入方式继续使用设置界面。

### 无面板的一次性交互

宿主希望把 AI 结果直接渲染在自己的界面时，可调用 `runAssistantTask`，复用宿主的 `AssistantRunner` 与注册工具；它返回最终文本，`onText` 可选用于流式更新宿主 UI：

```ts
import { runAssistantTask } from 'sang-ai-kit';

const text = await runAssistantTask({
  runner,
  prompt: '把这段内容归纳成一句话',
  systemPrompt: '只返回一句简洁的中文摘要。',
  enabledTools: ['read_current_document'],
  onText: chunk => setSummary(current => current + chunk)
});
```

默认不读写历史，且默认禁用全部工具。若设置 `recordInHistory: true`，还须提供 `storage` 和目标 `sessionId`；成功后会把用户输入和助手回复追加到该会话，已有响应历史会作为本次上下文。若 runner 使用供应商的响应项历史，应调用 `events.onHistory` 回传更新后的历史，供后续交互继续使用。`systemPrompt` 和 `enabledTools` 只覆盖本次调用，不修改会话设置；失败或取消的调用不会写入对话历史。通过同一个 `storage` 发起的历史记录任务会依次执行；避免与同一存储上的活动 `useAssistant` 会话并发写入，因为它维护自己的内存快照。工具白名单由调用传给 `runner`，runner 必须实际执行白名单校验；无面板调用不支持需要用户现场回答的 `ask_questions` 工具。

---

## 自定义会话控制器

`AiAssistant` 的 `assistant` 属性接受 `AssistantController`。宿主可以使用上面的 `useAssistant(runner, storage)` 管理会话，仅自定义存储和模型执行；也可以完全自行实现控制器，由自己的状态管理系统负责会话、请求和持久化。后者应通过 React 状态订阅或 Hook 在数据变化时重新渲染，并提供符合 `AssistantController` 类型的对象：

```tsx
import { AiAssistant, type AssistantController } from 'sang-ai-kit';

function HostAssistant() {
  const assistant: AssistantController = useHostAssistantController();
  return <AiAssistant assistant={assistant} {...assistantViewProps} />;
}
```

`useHostAssistantController` 和 `assistantViewProps` 由宿主实现；完整视图属性见下方接入示例。控制器的必填字段和方法以导出的 `AssistantController` 类型为准，主要职责如下：

| 字段或方法 | 宿主职责 |
| --- | --- |
| `entries`、`sessions`、`activeSessionId` | 提供当前会话消息、会话列表及活动会话 ID；保持消息、工具活动与模型历史一致。 |
| `busy`、`loading`、`saving`、错误状态 | 反映请求、读取、保存和错误状态，供界面启停控件及显示错误。 |
| `send`、`stop`、`retry`、`regenerate` | 发送消息和附件、停止请求以及处理重试和重新生成；提交前 `send` 抛错时界面恢复草稿。 |
| `newSession`、`selectSession`、`renameSession`、`deleteSession` | 管理会话；具体存储、并发保护及删除操作由宿主负责。 |
| `confirmation`、`clearExecutionError` | 提供确认对话状态和清除执行错误的操作；不需要确认时设为 `null`。 |
| 可选的图片、工具和分叉相关方法 | 根据宿主能力实现 `deleteImages`、`insertImage`、`setSessionTools` 等；分叉通过视图的 `onFork` 接入。 |

自定义控制器不需要实现队列；缺少 `takeQueuedMessages` 时，生成期间仍可编辑草稿，但不能发送。若支持队列，应提供 `queuedMessages`、`removeQueuedMessage` 和 `takeQueuedMessages`，并在 `send` 中按会话维护队列；`takeQueuedMessages` 应同步移除并返回未发送项，供手动停止时恢复文字和附件。可通过 `messageQueueEnabled: false` 暂时禁止新的排队发送，同时继续提供取回方法以保留已有队列。未指定该字段时，界面根据是否提供 `takeQueuedMessages` 判断队列能力。宿主还需负责工具批次安全交接、错误和关闭时的队列策略及持久化。内置控制器的开启方式和交接规则见[生成期间排队发送](./03-features-and-tools.md#生成期间排队发送)。

## 面板关闭与请求生命周期

点击 X 关闭面板仅隐藏界面，不会主动停止生成；按 Esc 时，确认对话或工具选择面板会优先处理，否则关闭助手面板。重新打开后可查看生成结果。组件通过 `onOpenChange(false)` 通知宿主，宿主若希望关闭时停止，可在回调中调用 `assistant.stop('panel_closed')`。宿主直接改变受控的 `open` 时，应自行执行所需的停止策略。

后台生成依赖控制器保持挂载：不要因隐藏面板而卸载持有 `useAssistant` 的组件，否则该控制器会中止进行中的请求。独立的停止按钮仍可由用户主动中断生成。

---

## 完整客户端功能接入架构

在完整接入模式下，推荐组合使用以下核心原语：

1. **`createBrowserAiStore`**：在 IndexedDB 中持久化 `AiConfig`，并对所有端点的 `apiKey` 进行 AES-256-GCM 透明加解密。
2. **`createIndexedDbImageStore`**：按 `sessionId` 与 `imageId` 存储用户上传附件与 AI 生成图像。
3. **`createResponsesSender`**：构建兼容 OpenAI Responses API 的流式发送器；显式提供 `builtIn` 时按能力装配 `generate_image`、`list_image_models`、`remove_background`、`skill`、`list_fonts`，并驱动多轮工具调用。
4. **`useFloatingPanel`**：接管浮窗的位置记忆、拖拽边界吸附、指针缩放与键盘方向键微调（`ArrowKeys` + `Shift`）。

```tsx
<AiAssistant
  assistant={assistant}
  floating={floating}
  language={language}
  theme={theme}
  open={open}
  onOpenChange={setOpen}
  title="AI 助手"
  emptyTitle="智能助手已就绪"
  emptyDescription="与助手交流想法，探索工作区中的内容。"
  contextTitle="主画布 · 1920×1080"
  contextMeta="已选中 2 个图层"
  quickSnippets={config.quickSnippets ?? []}
  features={features}
  onFork={handleForkConversation}
  imageInsertAction={{
    visible: true,
    enabled: true,
    label: '置入工作区',
    successLabel: '已置入'
  }}
  active={{ model: active.model }}
  imageToolsEnabled={features.imageGeneration && availableImageModels(config).length > 0}
  maxImageAttachments={Math.max(4, ...availableImageModels(config).map(model => model.maxReferenceImages ?? 1))}
  loadImage={loadDemoImage}
  createImageUpload={createImageUpload}
  imageModelForTool={resolveImageModelForTool}
  sumUsage={sumUsage}
  renderMarkdown={renderSanitizedMarkdown}
  renderUsage={(prompt, english) => (
    <TokenUsageBar
      usage={sessionUsageSummary(activeSession, active.model, active.endpoint.endpoint, config.systemPrompt, prompt)}
      model={active.model}
      busy={assistant.busy}
      english={english}
    />
  )}
  renderModelControls={(disabled, english) => (
    <ModelControls
      config={config}
      configure={saveConfig}
      resolveSelection={resolveSelection}
      selectModel={selectModel}
      updateActiveModel={updateActiveModel}
      disabled={disabled}
      english={english}
    />
  )}
  renderSettings={(close, initialSecurity) => (
    <AiSettings
      config={config}
      features={features}
      onSave={saveConfig}
      onBack={close}
      english={language === 'en'}
      theme={theme}
      store={configStore}
      onKeyChanged={reloadConfig}
      initialSecurity={initialSecurity}
      showTurnLimits={showTurnLimits}
      supportsVision={active.model.supportsVision}
      createEndpoint={createEndpoint}
      createModel={createModel}
      normalizeConfig={normalizeConfig}
      resolveSelection={resolveSelection}
      defaults={defaults}
      renderImageModels={(draft, onChange, eng) => <ImageModelSettings config={draft} onChange={onChange} english={eng} />}
      // 宿主随代码下发的只读技能：SKILL 页会多出一个只读分区，同名用户技能优先
      builtInSkills={hostBuiltInSkills}
      renderSkills={(skills, onChange, eng, builtInSkills) => <SkillSettings skills={skills} onChange={onChange} english={eng} builtInSkills={builtInSkills} />}
      renderFonts={(fonts, onChange, eng, enabled) => (
        <FontSettings fonts={fonts} onChange={onChange} english={eng} showLocalFonts={enabled.localFonts} showOnlineFonts={enabled.onlineFonts} />
      )}
      renderEncryption={(manager, callbacks, eng) => (
        <EncryptionKeySettings manager={manager} english={eng} {...callbacks} {...keyBackup} saveBackup={saveBackup} />
      )}
    />
  )}
/>
```

配置中心无需手动提交。模型、生图、提示词和轮次限制等配置在停止编辑 500 毫秒后自动保存并生效；切换标签不会取消保存，关闭时会立即写入最后一次有效修改。无效输入、缺少密钥或写入失败会显示原因，不覆盖对应项的已保存值。快捷短语、技能、记忆和自动标题开关仍在对应操作成功后生效。

`onSave` 仍接收完整配置，但只包含本次操作和之前已保存的值。宿主应先完成持久化，再更新运行中的配置；写入失败时让 Promise 拒绝，以便界面保留输入并显示错误。默认浏览器存储不要求先创建密钥才能保存无 API Key 的配置；已有 API Key 无法解锁时，应先恢复密钥再修改配置。
