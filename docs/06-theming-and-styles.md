# 06. 主题系统、多套配色与样式隔离

`SangAIKit` 拥有一套完全基于 CSS 自定义属性（CSS Variables）与作用域隔离工具类的视觉系统，支持**深色模式（Dark）**、**浅色模式（Light）**、**跟随系统（System）**以及**多套主题色盘实时切换**。

---

## 默认双模式与原项目提取配色

组件样式提供默认和 `legacy` 配色；演示工作台另在 `demo/palettes.ts` 中定义了 6 套色盘，并将对应变量注入页面：

1. **曜石靛蓝 · 默认主题 (`default`)**：
   - **深色模式**：采用深邃的曜石石墨黑底（`#11141c`）搭配皇家钴靛蓝强调色（`#4f6ef7`），降低长时间阅读的视觉疲劳并凸显现代工程感。
   - **浅色模式**：采用清透的日光岩白底（`#f8f9fc` / `#ffffff`）搭配高对比度钴蓝强调色（`#3b5bdb`），并为所有顶部横幅卡片、状态徽章与次级按钮提供柔和的日光渐变层次。
2. **松石翠绿 · 原项目配色 (`legacy`)**：
   - 完整提取并保留了原项目的松石深蓝灰深色底（`#0f172a`）+ 翡翠绿强调色（`#10b981`），以及浅色模式下的冰川白底（`#f9fbfd`）+ 钢青蓝强调色（`#1675d1`）。
   - 宿主可通过在容器或组件上设置 `data-palette="legacy"` 或注入对应的 `--sang-ai-*` 变量一键还原原项目风格。
3. **扩展演示色盘**：
   - **暮光紫罗兰 (`violet`)**、**绯红珊瑚岩 (`rose`)**、**暖砂琥珀金 (`amber`)**、**深海极光青 (`ocean`)**，并支持通过自定义拾色器覆盖 `--sang-ai-accent`。这些预设属于演示，宿主需要自行提供对应 CSS 变量。

---

## 核心 CSS 变量契约 (`--sang-ai-*`)

通常只需要提供六个颜色。例如，下列暖纸色方案同时作用于浮窗、设置弹窗和 `AiChat`：

```css
:root {
  --sang-ai-bg: #fff8e9;
  --sang-ai-surface: #fffdf6;
  --sang-ai-border: #d5c6ab;
  --sang-ai-text: #352b20;
  --sang-ai-muted: #70604d;
  --sang-ai-accent: #855123;
}
```

将宿主的明暗状态显式传给 `AiAssistant` 和 `AiSettings` 的 `theme`。两者默认 `dark`；`system` 跟随操作系统，不读取祖先 `.dark`。颜色变量按 DOM 继承；使用挂在 `body` 的 Portal 时，将变量放在 `:root` 或 `body`，而不只是应用内部容器。

以下细节变量均可选，显式设置时优先于派生值。表中各名称都带 `--sang-ai-` 前缀：

| 类别 | 变量后缀（按用途排列） |
| --- | --- |
| 抬升表面、悬停、顶栏、次栏、输入框、代码块 | `surface-elevated`、`surface-hover`、`header-bg`、`subbar-bg`、`input-bg`、`code-bg` |
| 弱边框、次级文字、更弱的文字 | `border-light`、`text-secondary`、`subtle` |
| 强调色悬停、高亮、柔和色、按钮前景、浅底、边框 | `accent-hover`、`accent-strong`、`accent-soft`、`accent-text`、`accent-bg`、`accent-border` |
| 用户气泡底色与边框、助手气泡、设置弹窗 | `user-bg`、`user-border`、`assistant-bg`、`dialog-bg` |

自定义较浅的强调色时请同时检查 `accent-text` 对比度。`AiChat` 仍接受 `--sang-ai-cai-bg`、`-surface`、`-border`、`-text`、`-muted`、`-user-bg`（均为 `--sang-ai-cai-` 前缀）；这些仅覆盖聊天组件，优先级为旧专用变量 > 对应通用变量 > 主题默认值。

---

## 样式作用域隔离机制

为避免污染宿主页面的全局样式或受宿主 CSS Reset 干扰，`SangAIKit` 采用了严格的样式隔离架构：

1. **选择器作用域限定**：`vite.styles.config.ts` 将 Tailwind CSS v4 生成的工具类限定在 `:where(.cf-ai-panel, .sang-ai-settings, .sang-ai-portal)` 下，输出至 `generated/sang-ai-utilities.css`。组件维护者修改工具类后应运行 `bun run build:styles`。
2. **Portal 主题自动同步**：无论是图片大图预览弹窗、删除确认框还是配置中心，均挂载 `.sang-ai-portal` 或 `.sang-ai-settings` 类名并同步 `data-theme` 属性，确保在深浅模式切换时无死角响应。
