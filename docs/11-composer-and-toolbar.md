# 11. 输入框与工具栏

`AiAssistant` 在输入框上方提供 `renderComposerToolbar(composer: ComposerController)` 插槽，并支持通过 `composerRef` 从宿主其他位置操控输入框。

## `ComposerController` 能力

| 方法 / 属性 | 说明 |
| --- | --- |
| `value` | 当前输入框文本 |
| `setValue(next)` | 直接覆盖输入框内容 |
| `insertText(text, { focus? })` | 在当前光标或选区位置插入文本并保持光标定位 |
| `insertPlaceholder(key, { focus? })` | 在光标处插入 `{{key}}` 占位符 |
| `appendText(text, { separator?, focus? })` | 追加文本到末尾 |
| `clear()` | 清空输入内容 |
| `focus()` / `getSelection()` / `setSelection(start, end?)` | 聚焦与读写选区位置 |
| `submit(overridePrompt?)` | 触发发送，当前不可发送时不提交 |
| `disabled` | 当前是否禁止发送，不表示文本输入框不可编辑 |
| `language` / `session` | 当前界面语言与活动会话 |

```tsx
<AiAssistant
  assistant={assistant}
  availableTools={availableTools}
  composerRef={composerRef}
  renderComposerToolbar={composer => (
    <>
      <select
        defaultValue=""
        onChange={event => {
          if (!event.target.value) return;
          composer.setValue(event.target.value);
          composer.focus();
          event.target.value = '';
        }}
      >
        <option value="">快捷提示词…</option>
        <option value="围绕{{角色:张三}}续写冲突场景">续写冲突场景</option>
      </select>
      <select
        defaultValue=""
        onChange={event => {
          if (!event.target.value) return;
          composer.insertPlaceholder(event.target.value);
          event.target.value = '';
        }}
      >
        <option value="">插入占位符…</option>
        <option value="故事介绍">{'{{故事介绍}}'}</option>
        <option value="卷纲">{'{{卷纲}}'}</option>
        <option value="角色:张三">{'{{角色:张三}}'}</option>
      </select>
    </>
  )}
  {...otherProps}
/>
```

输入框始终可编辑。生成期间是否允许提交取决于[消息队列](./03-features-and-tools.md#生成期间排队发送)；未开启队列时可先编辑下一条草稿，当前生成结束后再发送。

## 语音输入

浏览器提供 `SpeechRecognition` 或 `webkitSpeechRecognition` 时，发送按钮左侧会显示语音输入按钮。点击按钮开始或结束识别，也可在输入框内按住鼠标左键 600 毫秒开始识别、松开结束；拖动选取文本不会触发长按识别。浏览器可能要求允许访问麦克风；识别过程中输入框会显示状态，结束后识别文本插入当前光标位置。此功能默认开启，可通过 `AiAssistant` 的 `features` 配置关闭：

```tsx
<AiAssistant features={{ speechRecognition: false }} {...otherProps} />
```

不支持该 API 的浏览器不会显示语音输入按钮。
