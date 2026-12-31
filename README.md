# SangAIKit

SangAIKit 是面向 React 应用的通用 AI 助手组件与能力包，包含浮窗、配置中心、会话列表、图片画廊、模型选择、SKILL、字体管理、生图协议、密钥管理和用量面板。宿主应用通过适配器接入自己的工作区与业务工具。

## 运行演示

需要 Bun、Node.js（Vite 7 要求 20.19+ 或 22.12+）及现代浏览器。

```bash
bun install
bun run dev
```

演示支持会话新建、切换、重命名和删除、窗口拖动及缩放、多端点模型、图片附件、SKILL、生图、工具步骤、用量、浅色和深色。工作区中的接入配置面板可实时切换宿主功能、调整调用上限，并预览实际注册的工具；模型与限制保存在配置存储，接入开关单独保存在浏览器 localStorage。演示初始不添加生图模型；需在 AI 配置中心的“生图模型”页手动选择预设、绑定端点并启用，之后才会注册生图工具。使用真实模型发送请求后，可在工作区展开“最近的实际网络请求”，查看实际 URL、最终 instructions、工具签名和请求 JSON；图片 Base64 会脱敏，本地模拟回复不会产生网络请求。默认模型使用模拟回复和模拟工具，不访问远端；会话文本保存在浏览器 localStorage，图片保存在 IndexedDB。选择真实模型并配置兼容 Responses API 的端点后，可调用真实模型及配置的生图服务，可能产生费用。

演示将配置和 AES-GCM 加密后的 API Key 保存在 IndexedDB，须主动创建或导入主密钥；创建后可以下载口令保护的备份。主密钥不可导出，但运行时解密后的密钥仍可能被页面脚本读取，不能抵御设备或页面上的所有攻击。真实请求受跨域限制；公开生产环境建议把密钥和模型调用放在后端。

功能开关由宿主接入时配置，不保存在用户的模型设置中。`imageGeneration`、`skills`、`quickSnippets`、`fontManagement`、`backgroundRemoval` 默认开启；开启字体管理后，可用 `onlineFonts` 决定是否提供在线字体，关闭字体管理时不会注册字体工具，`onlineFonts` 不生效。开关不删除已有模型、规则、短语或字体配置。在线字体选项仅控制助手的字体目录和预览，不会移除宿主项目中已经使用的字体或阻止宿主自行加载字体。抠图无需内置模型，颜色抠图直接可用；智能模型需在线下载，详见 [本地抠图](docs/background-removal.md)。

工具调用轮次上限和生图累计失败上限允许设置为 `0`，表示该项无上限；无限制可能增加请求次数和费用，用户仍可停止当前对话。

## 当前边界

| 已共享 | 仍由宿主实现 |
| --- | --- |
| 助手浮窗、配置中心、历史和图片画廊、SKILL、字体、生图和本地抠图设置 | 宿主专用设置面板 |
| Responses 流、思考、工具轮次、原生历史、用量和图片附件 | 应用专属工具的定义、权限、确认及执行 |
| Kolors、Agnes、GPT Image 生图协议、图片存储和密钥管理 | 将图片或工具结果应用到宿主工作区 |
| 可选 `useAssistant` 通用会话控制器和浏览器加密存储 | 宿主业务操作的撤销/重做及原生文件存储 |

`useAssistant` 通过 `AssistantRunner` 接收文本、思考、工具状态和原生历史；通用控制器支持主动重新生成最近一轮，并复用该轮图片附件。重新生成可能再次执行工具或产生费用，不会撤销外部操作；需要事务回滚的应用应自行提供可验证的重做实现。用户附件和工具结果均可使用 `attachment://` 资源引用保存图片历史，发送视觉请求时才加载，文本模型不读取图片；若接入方直接传入 data URL，则历史会包含该数据。

工作区读写、业务工具和原生文件权限由接入方明确实现。组件的宿主接口目前仍处于开发阶段，尚未承诺稳定的发布 API。

## 宿主接入

npm 包导出 ESM JavaScript、相邻的 `.d.ts`、CSS 和两个浏览器 Worker，宿主无需编译组件源码或安装 Tailwind。对等依赖为 React 19、React DOM 19 和 OpenAI SDK 7。浮窗和配置中心自动引入作用域样式。维护者运行 `bun run build:lib` 构建库，`npm pack` 也会自动构建；修改工具类后请一并提交更新后的 `generated/sang-ai-utilities.css`。

## 文档导航

- [组件概览与架构边界](docs/01-overview.md)
- [快速开始与自定义控制器](docs/02-quick-start.md)
- [功能开关、工具调用与消息队列](docs/03-features-and-tools.md)
- [会话、分叉与图片画廊](docs/04-sessions-and-gallery.md)
- [模型配置、生图与密钥](docs/05-models-and-security.md)
- [主题与样式](docs/06-theming-and-styles.md)
- [演示工作台](docs/07-demo-guide.md)
- [宿主会话与工具选择](docs/08-host-sessions-and-placeholders.md)
- [工具注册与会话工具](docs/09-tool-registry.md)
- [占位符与发送时快照](docs/10-placeholders.md)
- [输入框与工具栏](docs/11-composer-and-toolbar.md)
- [将项目预览交给视觉模型](docs/12-visual-preview-for-llm.md)
- [长期记忆](docs/13-memory.md)
- [本地抠图](docs/background-removal.md)

## 接入说明

同级目录本地开发时，在宿主的 `package.json` 加入：

```json
"sang-ai-kit": "file:../SangAIKit"
```

先在组件仓库执行 `bun install` 和 `bun run build:lib`，再在宿主执行 `bun install`。修改库源码后需要重新构建。

本地链接存在多份 React 时，Vite 宿主需设置 `resolve.dedupe: ['react', 'react-dom']`。本地路径要求每台开发机和 CI 有相同目录结构，不能独立克隆宿主后直接安装。链接或复制行为由安装器决定，修改组件后若未更新请重新安装依赖。

Vite 宿主还应排除 `sang-ai-kit` 的依赖预构建，以确保包内两个相对路径 Worker 正确解析：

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

依赖预构建可能把 Worker 相对路径重写到宿主的 `.vite/deps` 上，导致推理或颜色抠图 Worker 加载失败。排除预构建后，Vite 会从包内解析 `inference.worker.js` 与 `colorMatting.worker.js`。修改配置后请重启开发服务器并刷新 Vite 缓存。

`AiAssistant` 接收 `AssistantController`、浮窗控制、模型视觉能力，以及 Markdown、设置、用量、模型控件等插槽；界面不要求宿主暴露 API Key，发送或鉴权失败由宿主报告。`createResponsesSender` 和连接测试在 Key 为空时不发送 `Authorization`，适用于本地服务或代理；服务是否允许无凭据请求由服务端决定。`AiSettings` 接收配置与校验操作，抠图设置默认由工具包提供，也可通过插槽覆盖；生图、SKILL、字体和密钥面板由宿主注入。`useFloatingPanel` 接收位置存储接口；`useAssistant` 和 `createResponsesSender` 提供通用会话与 Responses 适配。可直接从演示适配器开始：`demo/main.tsx` 管理配置与界面，`demo/useDemoAssistant.ts` 注册工作区、SKILL 和生图工具。

关闭助手面板仅隐藏界面，不停止当前生成；宿主可在 `onOpenChange` 中自行决定停止策略。后台运行需要保持会话控制器挂载，详见[面板关闭与请求生命周期](docs/02-quick-start.md#面板关闭与请求生命周期)。

`createResponsesSender` 可选接收 `onRequest({ endpoint, body })` 观察器，在每次请求发送前报告最终 Responses URL 与 JSON body；快照不包含 HTTP headers 或 API Key。它适合诊断最终 instructions、工具 Schema 和上下文输入。生产宿主接入时应自行决定是否记录、展示或脱敏其中的用户消息与附件数据；demo 检查器会脱敏图像 Base64。

对话数据的所有权由调用方决定。使用 `useAssistant(runner, storage)` 时必须传入存储适配器；`AssistantStorage` 是通用接口，不代表组件会自动选择或创建持久化位置。宿主可接入自己的 IndexedDB、文件或服务端存储。消息上的分叉入口只有在传入 `onFork` 时显示；点击后只回调 `{ sessionId, entryId, responseItemCount? }`，不在共享组件内创建会话或复制图片。宿主负责验证标记、截断对应消息与 Responses 历史、复制引用图片并保存新会话。重新生成默认允许，入口只出现在最后一条已完成的 AI 回复上；宿主可组合 `canRegenerate` 控制入口，并通过 `beforeRegenerate` 在执行前校验和自行回退外部副作用。外部操作与会话保存不是原子事务，详见[会话管理](docs/04-sessions-and-gallery.md)。

图片画廊的插入操作由 `assistant.insertImage` 提供；未提供时不显示按钮。`AiAssistant` 的 `imageInsertAction` 可随宿主状态更新 `visible`、`enabled`、`label`、`successLabel` 和 `disabledReason`，`isVisible(item)` 可控制单张图片的按钮；默认不显示预览图的插入按钮。文案由宿主按当前语言提供，未配置时使用通用文案。宿主负责读取图片、决定插入位置及处理失败。默认将内置生图识别为生成图片，其余归为附件；宿主可通过 `classifyGalleryImage(image, tools)` 返回 `generated`、`preview` 或 `attachment`，返回 `undefined` 时使用默认分类。删除图片的回调由宿主负责实际清理，画廊不假设外部引用的存储方式。

宿主可通过 `createResponsesSender({ tools: [...] })` 注册函数工具；每个工具提供 JSON Schema 与 `execute`，并负责在执行前做参数校验、权限控制与必要的用户确认。普通结果保持 JSON 文本；需要让模型查看文档页面预览或其他图片时，可返回 `ResponsesToolContent`，详见 [多模态工具结果](docs/03-features-and-tools.md#多模态工具结果)。工具执行状态可通过 `onTool` 回传界面；生图结果默认保存至会话，也可通过宿主扩展直接应用，不能把付费或有副作用的工具默认当作可回滚操作。

在接入时将同一组 `features` 传给 `AiAssistant`、`AiSettings` 和 `createResponsesSender` 的 `builtIn` 参数。例如：

```tsx
const features = {
	imageGeneration: true,
	skills: true,
	quickSnippets: true,
	fontManagement: true,
	onlineFonts: false,
	backgroundRemoval: true
};

const send = createResponsesSender({
	baseURL, apiKey, model,
	builtIn: { config, features, loadImage, saveImage }
});
```

模型配置页的“连接测试”会真实请求当前端点和模型的 Responses API，固定发送 system `this is a test` 与 user `Say OK`；请求不注册工具、不保存服务端会话，30 秒超时。测试使用模型当前的思考开关和强度，不支持思考时不发送思考参数；关闭 Agnes 思考时使用 `chat_template_kwargs.enable_thinking: false`，其他模型使用 `reasoning.effort: none`。只有返回正常的非空文本才显示成功。该测试验证 Responses API 可用性，不验证图像生成端点或其他自定义工具。

生图、SKILL、字体和抠图工具由组件库内置，发送器每轮创建独立工具实例；也可以手动调用 `createBuiltInTools({ config, features, builtInSkills, loadImage, saveImage })`，将返回的 `tools` 与宿主业务工具合并；`builtInSkills` 用于把随代码发布的只读技能并入 `skill` 工具，同名时用户技能优先。图片工具可使用会话读写适配器或宿主扩展，不要与同名宿主工具重复注册。没有已启用且有效的生图模型，或既没有图片读写适配器也没有生图宿主扩展时，不会注册生图工具或追加生图提示词。宿主仍应提供自己的权限和确认机制，详见[内置工具链](docs/03-features-and-tools.md#内置工具链-createbuiltintools)。

例如，使用自己的后端代理时，可先实现会话存储和发送适配器：

```tsx
import { useAssistant, type AssistantRunner, type AssistantSnapshot, type AssistantStorage } from 'sang-ai-kit';

const storage: AssistantStorage = {
	async load() {
		const value = localStorage.getItem('my-app-ai-sessions');
		return value ? JSON.parse(value) as AssistantSnapshot : null;
	},
	async save(snapshot) {
		localStorage.setItem('my-app-ai-sessions', JSON.stringify(snapshot));
	}
};

const runner: AssistantRunner = async (messages, events) => {
	const response = await fetch('/api/ai', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ messages }),
		signal: events.signal
	});
	if (!response.ok) throw new Error('AI 请求失败');
	events.onText(await response.text());
};

// 在 React 组件内：
// const assistant = useAssistant(runner, storage);
```

将 `assistant`、`useFloatingPanel` 的返回值、当前模型、文案和各插槽传给 `AiAssistant`。对接服务端 SSE、工具、图片或 Responses 原生历史时，分别调用 `events.onText`、`onTool`、`loadImage` / `saveImage` 和 `onHistory`；示例仅展示普通文本，完整用法参考演示。上例会将消息明文写入 localStorage，不适合敏感数据；图片需要另行提供 `AssistantStorage.images`，可使用 `createIndexedDbImageStore`。

思考内容与工具调用按 `responseItems` 的顺序显示。使用 `useAssistant` 和 `createResponsesSender` 的宿主无需额外调整；自定义 runner 应将思考增量传给 `events.onReasoning(text, itemId)`，并通过 `events.onHistory` 提供 Responses 原生历史。自行构造 `AssistantController` 的宿主须在每条助手消息的 `activity` 中按顺序提供 `reasoning`、`tool` 和 `text` 项，思考项格式为 `{ id, type: 'reasoning', text }`。

浮窗与配置中心通过各自的 `theme="light"`、`"dark"` 或 `"system"` 切换基础主题。宿主可通过六个核心变量统一浮窗、配置中心和聊天配色，原有细节变量仍可单独覆写。示例、变量清单和 Portal 作用域见[主题与样式](docs/06-theming-and-styles.md)。

## Git 引用

本机开发不需要 Git。若希望其他开发者或 CI 不依赖相邻目录，可在宿主安装固定提交或标签：

```bash
bun add 'git+https://github.com/sangyuxiaowu/SangAIKit.git#<commit-or-tag>'
```

## 验证

```bash
bun run test
bun run test:integration
bun run typecheck
bun run build:styles
bun run build
```

许可：Apache-2.0。完整条款见 [LICENSE](LICENSE)。