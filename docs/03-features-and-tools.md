# 03. 功能开关与工具调用链

`SangAIKit` 提供了一套声明式的宿主功能开关（`AiFeatures`）与可扩展的多轮工具执行引擎（`runToolLoop` + `createBuiltInTools`）。宿主可以在运行时动态裁剪功能模块，所有开关变更均会立即反映在助手界面、配置中心标签页与下一次请求的指令及工具列表中。

---

## 宿主功能开关 (`AiFeatures`)

`AiFeatures` 由宿主接入时统一传入 `AiAssistant`、`AiSettings` 以及 `createResponsesSender` 的 `builtIn` 选项中：

| 属性名 | 默认值 | 控制范围与联动规则 |
| --- | --- | --- |
| `imageGeneration` | `true` | 控制配置中心「生图模型」与「系统提示词 -> 生图工具附加提示词」的显隐；仅当开启且存在**已启用并绑定有效端点**的生图模型时，才会向大模型注册 `generate_image` 工具并注入生图规范提示词。 |
| `skills` | `true` | 控制配置中心「SKILL」标签页显隐；仅当开启且存在至少 1 条技能（内置或用户配置）时，向大模型注册 `skill` 工具并在系统提示词中附带技能摘要目录。 |
| `quickSnippets` | `true` | 控制配置中心「快捷短语」标签页及对话空白状态下的快捷提问胶囊展示。 |
| `fontManagement` | `true` | 控制配置中心「其他设置 -> 字体资源与排版管理」板块及 `list_fonts` 工具的注册。关闭时不会注册字体工具，且自动屏蔽 `onlineFonts`。 |
| `onlineFonts` | `true` | 从属于 `fontManagement`。开启时允许 `list_fonts` 返回内置 Google Fonts 开源商用字体目录并在设置页展示精选在线字体。 |
| `backgroundRemoval` | `true` | 控制抠图设置及 `remove_background`；工具需要图片读写接口，缺失模型和运行时按需自动下载。 |
| `placeholders` | `true` | 是否允许已配置的占位符解析；还需提供 `PlaceholderConfig`，详见[占位符](./10-placeholders.md)。 |
| `sessionToolPicker` | `true` | 控制助手标题栏的会话工具选择器；也需要 `availableTools` 和控制器的 `setSessionTools`，可由 `showHeaderToolPicker` 覆盖。 |
| `askQuestions` | `false` | **需主动启用**。开启后向模型注册 `ask_questions` 工具，允许一次性向用户提出单题或多题交互式问题（支持单选、多选、推荐项与自定义回复），并在 `AiAssistant` 中展示提问面板；支持通过 `config.askQuestionTimeoutSeconds` 配置无交互超时（秒，默认 `0` 一直等待），且在面板最小化胶囊状态下展示待回复提醒与一键展开入口。 |
| `memory` | `false` | **需主动启用**。开启并通过 `builtIn.memory` 提供 `MemoryStore` 后，注册 `memory_search`、`memory_save`、`memory_delete` 并在请求中注入记忆摘要；详见[长期记忆](./13-memory.md)。 |

> **非破坏性切换**：关闭任何功能开关**不会删除**用户已保存的生图模型、SKILL 规则、快捷短语或已选本地字体配置；重新开启后原配置立即恢复生效。

快捷短语支持原有字符串，以及 `{ label, text?, sendImmediately? }` 对象：`label` 为展示文字，`text` 为实际内容（省略或空白时使用 `label`），`sendImmediately` 控制点击后是否立即发送，默认为 `false`。旧字符串仍只填入输入框。立即发送复用普通发送流程，包括已添加的图片和发送失败提示。

---

## 内置工具链 (`createBuiltInTools`)

显式提供可选 `builtIn` 配置时，`createResponsesSender` 才会调用 `createBuiltInTools` 生成本轮独立工具实例。宿主也可直接调用工厂，将原样的工具定义及 `execute` 接入自己的调度器；不重复声明同名工具，同名合并会报错。工具说明和参数说明统一使用中文，机器字段名保持英文。

1. **`list_fonts`**：字体管理开启且已选择本地字体或启用在线字体时注册；两种来源都不可用时不注册。函数仍无参数，中文描述按实际来源展示本地字体、Google Fonts 精选目录或两者，返回内容与描述一致。需要单独获取工具定义时，将已有 `config` 和 `features` 传给 `builtInToolDefinitions`，由组件读取所需配置并生成与执行器一致的定义，不额外注入提示词。
2. **`skill`**：按技能名称按需读取某项 SKILL 的完整 Markdown 规则全文，避免在每轮对话中全量塞入所有长篇规范以节省 Token。可用技能由宿主的 `builtInSkills`（随代码下发、只读、不写入用户配置）与 `config.skills` 合并而成：**同名时以用户自定义技能为准**，内置副本不再注入；总数超过 `MAX_SKILLS` 时按用户在前、内置在后的顺序截断。
3. **`generate_image`**：调用已启用的生图模型（支持 `kolors`、`agnes`、`gpt-image`），支持文本生图与参考图重绘（引用会话中的 `attachment://` 图片 ID），生成结果自动写入 `saveImage` 并关联至工具事件卡片。
4. **`list_image_models`**：仅多个可用生图模型时注册，返回模型介绍、版本及能力。单模型省略 `modelConfigId`，按能力裁剪尺寸、比例、质量和数量参数；多模型使用短模型 ID 选择。
5. **`remove_background`**：接受原图 `imageId`，默认 U2NetP，可选择 BiRefNet、MODNet 或免模型颜色抠图。缺少资源时自动下载、验证和缓存，输出新的会话图片，不修改原图。详见[本地抠图](./background-removal.md)。

### 内置技能（`builtInSkills`）

宿主可以把随产品发布的领域规范（写作风格、合规口径、品牌术语）做成内置技能：正文跟着代码走，不写入用户配置，也不占用户的可编辑技能列表。

```ts
const productSkills = [
  { name: 'brand-voice', description: '撰写对外文案时读取品牌语气与禁用词。', content: '……' }
];

createResponsesSender({
  // …
  builtIn: { config, features, builtInSkills: productSkills, loadImage, saveImage }
});
```

- **注入内容**：只把名称与简介拼进 `<available_skills>` 摘要，正文由模型在需要时调用 `skill` 工具读取。约束与用户技能一致：`name` 小写字母、数字与单个连字符，`description` 不超过 1000 字符，正文不超过 50000 字符。
- **与用户技能的关系**：同名时**用户自定义技能优先**，内置副本不参与合并，用户新建同名技能即可整份覆盖内置规则。
- **数量上限**：内置技能自身最多 `MAX_BUILT_IN_SKILLS`（20）条，与用户技能合计不超过 `MAX_SKILLS`（50）；超限部分按用户在前、内置在后的顺序截断，不抛错——该合并发生在发送链路上，抛错会直接让整轮请求失败。
- **会话内禁用**：`skill` 工具出现在会话工具选择器里，取消勾选后该轮既不发送 `skill` 工具，也不再注入 `<available_skills>` 摘要，等同于整轮禁用 SKILL；重新勾选即恢复。
- **只读展示**：把同一份数组传给 `AiSettings` 的 `builtInSkills`，`SkillSettings` 会渲染独立的只读分区，可预览正文、复制正文或「复制为自定义」；被同名用户技能覆盖的内置卡片会显示覆盖标记。
- 不要把内置正文同时写进系统提示词，否则摘要和正文重复占用上下文。
- 宿主自己拼 `instructions` 时可用 `mergeSkills(builtInSkills, config.skills)` 与 `skillsPrompt(skills)`，与内置流程共用同一套合并与转义规则。

> **与「精选技能预设」的区别**：预设在 `SkillSettings` 的 `presets` 里声明，只是候选文案，用户点击「加入我的技能」后才复制成自己的可编辑技能；内置技能随代码直接生效且只读，同名时被用户技能覆盖。

默认情况下 `generate_image` 返回 `{images: [{id, name, type, size}], model, prompt}`，`remove_background` 返回 `{image: {id, name, type, size}, modelId}`。这两项默认使用会话图片读写，不认识项目或画布；`saveImage` / `onImage` 只负责保存及通知，不能隐式放置预览或中间结果。

宿主可为 `generate_image`、`remove_background` 分别提供 `imageExtensions`：扩展中文描述和参数 Schema，`prepare(args, signal)` 校验并捕获目标，可返回原始 `inputImage`；生图也可返回 `inputImages` 数组。处理完成后 `complete({images, model, prompt}, signal)` 接收 Blob 并返回工具结果。抠图可用 `optional: ['imageId']` 配合宿主参数选择原图。宿主自行校验参数关系、权限、页面和原图变化，并等待写入完成；组件不识别项目或图层。生图扩展配置 `saveImage` 时，组件先将所有原图归档并通过 `onImage` 通知，再调用宿主回调；宿主返回对象时，工具结果的 `images` 包含归档引用。抠图扩展成功时不额外保存会话图片。

宿主回调失败时，组件保留已归档的生图，或尽力调用 `saveImage` / `onImage` 保留抠图恢复结果，返回保存结果或保存错误，并在同轮阻止重复执行该图片处理工具；宿主须说明写入是否可能已发生。生图归档失败时不会调用宿主回调，已保存的图片仍会保留。取消不自动保存恢复图片。独立宿主扩展可不配置会话存储，但使用附件 ID 或保存失败恢复图片仍需要对应存储回调。`builtInToolDefinitions` 支持相同的 `imageExtensions` Schema，供估算或展示。

```ts
const imageExtensions = {
  generate_image: {
    description: '生成图片并写入当前文档。',
    properties: { documentId: { type: 'string', description: '当前文档 ID。' } },
    required: ['documentId'],
    prepare: async (args, signal) => {
      const target = await captureDocument(args.documentId, signal);
      return {
        complete: async ({ images, model, prompt }, signal) =>
          insertImages(target, images, { model, prompt }, signal)
      };
    }
  }
} satisfies ImageToolExtensions<ImageToolExtension>;

const { tools } = createBuiltInTools({ config, imageExtensions, loadImage, saveImage, onImage });
```

`captureDocument` 和 `insertImages` 由宿主实现；`ImageToolExtensions`、`ImageToolExtension` 可从 `sang-ai-kit/built-in-tools` 导入。扩展参数不能与组件字段重名，`required` 必须引用新增字段；`optional` 只能移除组件原本必填的字段。生图使用 `referenceImageIds` 提供多个附件 ID，旧版 `referenceImageId` 仍支持单图；这两种方式不能混用，也不能与宿主输入原图混用。抠图输入原图与 `imageId` 均不能同时提供。直接调用 `generateImages` 时，第四个参数接受单个图片 data URL 或其数组。

---

## 注册宿主自定义业务工具

宿主可通过 `createResponsesSender({ tools: [...] })` 注入任意数量的业务工具：

```ts
const tools: ResponsesTool[] = [
  {
    name: 'read_workspace',
    description: '读取当前工作区画布尺寸、活动图层与设计元数据。',
    parameters: {
      type: 'object',
      properties: {
        includeLayers: { type: 'boolean', description: '是否包含图层明细' }
      }
    },
    execute: async (args, signal) => {
      return {
        canvas: '1920x1080',
        activeLayer: '主视觉标题',
        layersCount: 4
      };
    }
  }
];
```

### 多模态工具结果

文档编辑器等宿主可让自己的工具渲染页面预览，再返回 `ResponsesToolContent`；页面选择、权限、渲染和保存均由宿主负责：

```ts
import type { ResponsesTool, ResponsesToolContent } from 'sang-ai-kit';

// 在 AssistantRunner 中，events 属于当前会话；renderPagePreview 由宿主实现。
const previewTool: ResponsesTool = {
  name: 'preview_page',
  description: '返回当前文档页面的排版预览。',
  parameters: { type: 'object', properties: {} },
  execute: async (_args, signal) => {
    const blob = await renderPagePreview(signal);
    const image = await events.saveImage(blob, 'page-1.webp');
    return {
      type: 'responses_tool_content',
      content: [
        { type: 'input_text', text: '第 1 页排版预览' },
        { type: 'input_image', image_url: `attachment://${image.id}`, detail: 'high' }
      ]
    } satisfies ResponsesToolContent;
  }
};
```

将工具传入 `createResponsesSender({ tools: [previewTool], loadImage: events.loadImage, supportsVision, ... })`，并将 `events.onHistory` 和 `events.onTool` 接入发送器。发送器将内容转换为原生 `function_call_output.output` 数组，不会把图片序列化成 JSON 字符串；普通工具结果仍按 JSON 文本处理。`content` 必须为非空的 `input_text` / `input_image` 数组，图片只接受本地 PNG、JPEG、WebP data URL 或 `attachment://<id>` 引用，`detail` 可为 `auto`、`low`、`high`、`original`。不接受外部图片 URL。

推荐使用当前会话图片存储及 `attachment://` 引用：历史保留引用，视觉请求发送时才通过 `loadImage` 读取图片；引用缺失或格式无效会产生工具错误。`supportsVision: false` 时请求副本中的图片替换为明确提示，不读取图片且不修改历史。直接返回 data URL 时历史包含图片数据，但工具事件摘要会隐藏图片 Base64；`onRequest` 仍能看到实际请求体，宿主应自行脱敏。

---

## 轮次限制与失败预算

- **`maxToolRounds`（默认 `24`）**：单次用户提问允许大模型连续调用工具的最大轮次。达到上限时停止继续调用工具并标记当前回复为 `continuable: true`，界面显示「本轮已暂停，已完成的修改已保留」及「继续」按钮。
- **`maxImageFailures`（默认 `3`）**：单次请求内生图工具允许累计失败的最大次数，超出后阻止继续发起生图请求以防止异常循环扣费。
- **`0` 表示无上限**：两项限制均支持设为 `0`（无限制），即使在无限制模式下，用户依然可以随时点击停止按钮中断请求。

## 生成期间排队发送

内置 `useAssistant` 的消息队列默认关闭，需显式开启：

```tsx
const assistant = useAssistant(runner, storage, { messageQueue: true });
```

未开启时，回复过程中仍可编辑下一条草稿，但不能发送；输入框在加载、保存或出错时也保持可编辑，发送仍受相应状态限制。开启后，回复过程中可提交消息。消息按会话暂存在对话列表底部，可逐条删除；完整工具批次结束或安全的单条消息完成后，队列按顺序以换行符合并，作为下一条用户消息发送。点击停止会将未发送的队列及图片恢复到输入框；请求失败时保留队列。关闭面板不会停止生成，控制器保持挂载时队列仍可能在后台继续发送。运行中关闭开关不会丢弃已排队消息，但不再接受新的排队消息。队列仅保存在当前页面内，刷新页面不会恢复。演示工作台显式开启了该功能。

自定义 `AssistantRunner` 可将 `events.shouldYield` 传给 `createResponsesSender({ shouldYield: events.shouldYield })`，以支持工具批次和单条消息完成时提前交接；未接入时将在 runner 正常结束后发送。提前结束流时可能无法取得该请求的最终 token 用量。

---

## 网络请求检查器 (`onRequest`)

`createResponsesSender` 支持传入 `onRequest?: (snapshot: ResponsesRequestSnapshot) => void` 回调，在每次向远端发起 `POST /responses` 前同步报告：
- 最终拼接的请求 URL（`endpoint`）
- 完整 JSON 请求体（包含合并了 SKILL 摘要与生图规范后的 `instructions`、实际生效的 `tools` Schema 列表、`reasoning` 参数及 `input` 消息序列）
- 演示工作区中的 `DemoRequestInspector` 会自动对图片 Data URL 的 Base64 载荷进行字节脱敏展示，便于开发者调试提示词与工具注册状态。
