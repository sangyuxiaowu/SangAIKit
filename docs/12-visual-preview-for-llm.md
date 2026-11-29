# 12. 将项目预览交给视觉模型

本文以 CoverFlow 项目的画布预览为例，介绍如何让模型按需查看应用的实际渲染效果。SangAIKit 不负责渲染宿主项目：页面选择、截图、权限和图片存储均由宿主实现，组件负责多模态工具结果、会话引用和 Responses 请求。

## 工作流程

1. 只向支持视觉输入的模型注册 `get_canvas_preview`，让模型在需要检查当前效果时调用。CoverFlow 的预览针对当前活动页面，不是整个多页项目。
2. 宿主暂时去除编辑选区，等待界面更新和项目字体加载，再将画布 DOM 渲染为位图。截图使用项目原始尺寸，并覆盖编辑器的缩放，避免把选框或缩放后的画布传给模型。
3. 保持宽高比，将长边限制为 600 像素，不放大小图，编码为 WebP（默认质量 0.82）。600 像素是 CoverFlow 的成本与清晰度折中，不是模型或 SangAIKit 对所有图像的硬性要求。
4. 将 Blob 保存到当前会话，历史只保存 `attachment://<图片ID>`；工具输出同时包含图片和简短文本。视觉请求发送前再读取 Blob，转换成 `data:image/webp;base64,...`。
5. 模型收到工具结果后继续回答或调用其他工具。每次新请求会按历史重新准备图片，避免把 Base64 长期写入对话历史，但历史较长时仍可能重复传输和计费。

CoverFlow 在 `src/App.tsx` 的 `aiWorkspace.getCanvasPreview` 中使用 `html-to-image` 截取 `export-target`；`buildExportOptions` 设置原始宽高、`transform: scale(1)` 和字体嵌入 CSS，`withDeselectedExportPreview` 在 `finally` 中恢复选区。`src/features/ai/services/conversation.ts` 将截图保存为会话图片并构造工具输出；它使用自己的工具循环和 `prepareResponseInput`。同一个项目的 `get_selected_layers` 还可返回选中图片图层的压缩预览及图层元数据，不在文本中包含图片原始内容。

## 响应协议

这不是单独调用图片上传 API，也不是把 Base64 作为普通文本放进 JSON 字符串。模型先产生 `function_call`，宿主执行后在下一次 Responses 请求的 `input` 中附带与之对应的 `function_call_output`：

```json
{
  "type": "function_call_output",
  "call_id": "call_123",
  "output": [
    { "type": "input_text", "text": "当前页面预览" },
    { "type": "input_image", "image_url": "data:image/webp;base64,<实际图片数据>" }
  ]
}
```

本地历史中的图片地址是 `attachment://<图片ID>`，上例是发送时的副本；不要把本地引用直接发给服务端。`call_id` 必须与模型返回的工具调用对应。不同兼容服务对 Responses、多模态工具输出、WebP 和 `detail` 的支持可能不同，需要对目标端点实测，不能只凭支持文本或普通图片输入就假定支持此格式。

## SangAIKit 接入示例

下面的片段位于 `AssistantRunner` 内，`events` 来自当前轮次；`renderCurrentPage`、`baseURL`、`apiKey`、`model` 和 `supportsVision` 由宿主提供。`renderCurrentPage` 返回去除编辑控件、字体加载完成后的当前页面 Canvas，并自行处理页面切换、取消及恢复界面状态。

```ts
import { createResponsesSender, type ChatMessage, type ResponsesTool, type ResponsesToolContent } from 'sang-ai-kit';
import { encodeWebp } from 'sang-ai-kit/image-attachments';

const previewTool: ResponsesTool = {
  name: 'get_canvas_preview',
  description: '返回当前页面的视觉预览，用于检查布局和配色。',
  parameters: { type: 'object', properties: {} },
  execute: async (_args, signal) => {
    signal.throwIfAborted();
    const canvas = await renderCurrentPage(signal);
    signal.throwIfAborted();
    const blob = await encodeWebp(canvas);
    signal.throwIfAborted();
    const image = await events.saveImage(blob, 'canvas-preview.webp');
    return {
      type: 'responses_tool_content',
      content: [
        { type: 'input_text', text: '当前页面预览' },
        { type: 'input_image', image_url: `attachment://${image.id}` }
      ]
    } satisfies ResponsesToolContent;
  }
};

const sender = createResponsesSender({
  baseURL, apiKey, model, supportsVision,
  tools: supportsVision ? [previewTool] : [],
  loadImage: events.loadImage,
  history: events.history,
  onHistory: events.onHistory,
  onTool: events.onTool
});

const messages: ChatMessage[] = entries.map(entry => ({
  role: entry.role,
  content: entry.content,
  ...(entry.sentContent !== undefined ? { sentContent: entry.sentContent } : {}),
  ...(entry.role === 'user' && entry.images?.length
    ? { images: entry.images.map(image => `attachment://${image.id}`) }
    : {})
}));
await sender(messages, events.signal, events.onText);
```

为使用 `events.saveImage` 和 `events.loadImage`，宿主需给 `useAssistant` 配置支持图片的 `AssistantStorage.images`；图片生命周期由会话存储管理。工具输出使用 `ResponsesToolContent`，发送器会转为原生内容数组；普通对象则会被 JSON 序列化。若使用会话工具白名单，还须将该工具纳入允许列表。详见[多模态工具结果](./03-features-and-tools.md#多模态工具结果)和[工具注册](./09-tool-registry.md)。

`encodeWebp` 默认等比缩放到长边 600、质量 0.82；宿主也可传入其他 `maxEdge` 和质量。Canvas 原始尺寸过大时仍会占用较多内存，建议像 CoverFlow 一样在截图阶段就设置缩放后的输出尺寸，再编码。截图需确保可跨域访问的图片和字体可被安全读取；加载失败或 Canvas 被污染时应返回明确错误，不应向模型报告成功。

## 实践要点

- **结合结构化数据**：预览用于观察布局和视觉效果，尺寸、图层 ID、文本等精确信息通过单独的上下文工具读取；压缩图不能替代原始项目数据。
- **按需与分辨率**：不要每轮自动截图上传。全局布局可用小图；小字、细节或可访问性检查可能需要更高分辨率或局部裁剪，具体取决于模型能力、成本和服务限制。`detail` 可按端点能力选择，不能恢复已经丢失的像素。
- **隔离历史与出站数据**：保存引用而非 Base64，确保会话复制、删除及分叉时同步管理图片。引用缺失或格式不支持时明确报错，不悄悄发送空图。文本模型应禁用预览工具；切换到文本模型时，SangAIKit 将出站副本中的历史图片替换为文字提示，不加载图片，也不修改原始历史。
- **隐私与日志**：截图可能包含用户内容；发送前确认授权和目标端点，避免捕获与任务无关的界面。Base64 不是加密；请求体、`onRequest`、代理日志或诊断快照可能含完整图片，应限制访问并脱敏。浏览器直连不能可靠保护 API Key，公开生产环境宜使用后端代理。
- **资源与竞态**：截图前等待字体和资源，清理临时 Canvas、对象 URL 和渲染节点；中途取消或项目、页面发生变化时避免提交过期结果。截图库若不能中断，需等实际工作结束后再释放串行锁。

## 验证清单

1. 使用可预测的页面和模拟 Responses 服务，检查工具先被调用，下一次请求的 `function_call_output.call_id` 正确，内容包含 `input_image` 和有效 WebP data URL；同时检查持久化历史仍是附件引用。
2. 验证无项目、截图失败、图片缺失、取消以及切换为非视觉模型的行为；确认非视觉请求不读取历史图片。检查选框、编辑缩放、字体、透明背景和跨域资源不会使截图与真实画布明显不一致。
3. 通过目标服务和目标视觉模型实测多模态工具输出及图片可识别性；模拟测试只能验证客户端请求结构，不能证明第三方端点兼容或视觉分析质量。