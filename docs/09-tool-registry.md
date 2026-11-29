# 09. 工具注册与会话工具

SangAIKit 提供 `createToolRegistry()` 和 `listAvailableTools()`，用于统一管理宿主工具与内置工具，并按会话的 `enabledTools` 过滤模型可调用的工具。会话创建和工具选择入口见[宿主会话与工具选择](./08-host-sessions-and-placeholders.md)。

## 工具元数据

注册工具可声明字符串或 `{ zh, en }` 双语形式的 `group` 和 `uiDescription`。它们只用于界面分组和介绍，不会覆盖发给模型的 `description` 或参数 Schema。可通过 `builtInOverrides` 或 `applyToolMetadataOverrides` 调整内置工具的界面元数据和默认选择状态。

```ts
import { createToolRegistry, listAvailableTools, createResponsesSender } from 'sang-ai-kit';

const registry = createToolRegistry();
registry.registerMany([
  {
    name: 'read_chapter_content',
    label: { zh: '读取指定章节', en: 'Read chapter content' },
    group: { zh: '编辑工具', en: 'Editing Tools' },
    uiDescription: { zh: '读取指定章节内容', en: 'Read the text of a specified chapter' },
    description: 'Fetch raw chapter text by 1-based chapterNumber from host manuscript store.',
    parameters: {
      type: 'object',
      properties: { chapterNumber: { type: 'number' } },
      required: ['chapterNumber']
    },
    execute: async args => readChapter(Number(args.chapterNumber))
  }
]);

const availableTools = listAvailableTools({
  config,
  features,
  builtInSkills: productSkills,
  hostTools: registry.list(),
  builtInOverrides: {
    skill: { group: '创作规范', uiDescription: '读取项目内配置的文风与写作规范' },
    list_fonts: { group: '排版工具', uiDescription: '查询可用字体列表' },
    generate_image: { group: '视觉与插画', uiDescription: '根据剧情描述生成场景插画' }
  }
});

const sender = createResponsesSender({
  baseURL,
  apiKey,
  model,
  instructions: session.sentSystemPrompt ?? session.systemPrompt ?? config.systemPrompt,
  tools: registry.list(),
  builtIn: { config, features, builtInSkills: productSkills, loadImage, saveImage },
  enabledTools: session.enabledTools ?? availableTools.filter(tool => tool.defaultEnabled !== false).map(tool => tool.name)
});
```

`availableTools` 用于向 `AiAssistant` 展示选择器；发送器仍需分别接收宿主工具、内置工具配置和会话工具白名单。`createResponsesSender` 的 `enabledTools: undefined` 表示允许所有已注册工具，`[]` 表示全部禁用；`defaultEnabled` 是界面与工具筛选元数据，不会自动限制发送器。上例在会话未指定白名单时，将默认勾选项转换成显式白名单，使界面和请求一致。也可使用 `filterSessionTools` 或 `resolveSessionTools` 辅助选择；实际发送器的 `enabledTools` 仍应与选中项一致。

未启用的内置工具及对应提示词不会发送给模型。`skill` 工具的可用技能清单由 `config.skills` 与内置技能合并而成：`listAvailableTools` 可通过顶层 `builtInSkills` 或 `builtIn.builtInSkills` 接收内置技能（发送器的 `builtIn` 参数同样接收 `builtInSkills`），同名时用户技能优先；会话工具里取消勾选 `skill` 后，该轮既不发送 `skill` 工具也不再注入技能摘要。`builtInOverrides.skill` 只改界面元数据，不影响这条规则。宿主负责业务工具参数校验、权限和副作用处理；多模态结果与内置工具接入见[功能开关与工具调用链](./03-features-and-tools.md)。