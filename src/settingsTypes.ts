import type { ReactNode } from 'react';
import type { ReasoningEffort } from './modelConfig';
import type { AssistantTheme } from './useResolvedTheme';
import type { AiFeatures } from './features';
import type { LocalFontSelection } from './fonts';
import type { ImageModelConfig } from './image-generation/types';

export type { LocalFontSelection } from './fonts';
export type { ImageModelConfig } from './image-generation/types';

export interface AiModelConfig {
  id: string; label: string; modelId: string; maxTokens: number; contextWindow: number;
  thinkingAvailable: boolean; supportsVision: boolean; supportedReasoningEfforts: ReasoningEffort[];
  thinkingEnabled: boolean; reasoningEffort: ReasoningEffort; defaultThinkingEnabled?: boolean;
  defaultReasoningEffort?: ReasoningEffort; temperature?: number;
}
export interface AiEndpointConfig { id: string; name: string; endpoint: string; apiKey: string; models: AiModelConfig[] }
export interface AiSkillConfig { name: string; description: string; content: string }
export interface QuickSnippet { label: string; text?: string; sendImmediately?: boolean }
export interface AiConfig {
  endpoints: AiEndpointConfig[]; imageModels?: ImageModelConfig[];
  activeSelection: { endpointId: string; modelId: string }; systemPrompt: string; imageToolPrompt?: string;
  skills?: AiSkillConfig[]; localFonts?: LocalFontSelection[]; quickSnippets?: (string | QuickSnippet)[];
  maxToolRounds?: number; maxImageFailures?: number;
  /** Generate a session title from the first turn; disabled when omitted */
  autoConversationTitle?: boolean;
  /** Timeout in seconds for ask_questions when the user has not interacted; 0 or omitted means wait indefinitely */
  askQuestionTimeoutSeconds?: number;
}
export type EncryptionStatus = 'missing' | 'ready' | 'locked';
export interface EncryptionManager {
  status: () => Promise<EncryptionStatus>;
  generate: (mode: 'create' | 'rotate' | 'reset') => Promise<Uint8Array<ArrayBuffer>>;
  import: (key: CryptoKey) => Promise<void>;
}

export interface SettingsProps {
  config: AiConfig;
  onSave: (config: AiConfig) => Promise<void>;
  onBack: () => void;
  english: boolean;
  theme?: AssistantTheme;
  features?: Partial<AiFeatures>;
  store: { encryption?: EncryptionManager; loadConfig: () => Promise<AiConfig> };
  onKeyChanged: () => Promise<void>;
  initialSecurity?: boolean;
  showTurnLimits?: boolean;
  /** Show the automatic title switch when the host implements this capability */
  showAutoConversationTitle?: boolean;
  supportsVision?: boolean;
  recommendedSnippets?: (string | QuickSnippet)[];
  /** 宿主应用内置的只读技能，透传给 renderSkills 展示 */
  builtInSkills?: AiSkillConfig[];
  notice?: ReactNode;
  createEndpoint: (provider: 'openai' | 'deepseek' | 'agnes' | 'local' | 'custom') => AiEndpointConfig;
  createModel: (modelId: string) => AiModelConfig;
  normalizeConfig: (config: AiConfig) => AiConfig;
  resolveSelection: (config: AiConfig) => { endpoint: AiEndpointConfig; model: AiModelConfig };
  defaults: { systemPrompt: string; imageToolPrompt: string; quickSnippets: (string | QuickSnippet)[]; maxToolRounds: number; maxImageFailures: number; askQuestionTimeoutSeconds?: number };
  renderImageModels?: (config: AiConfig, onChange: (config: AiConfig) => void, english: boolean) => ReactNode;
  renderBackgroundRemoval?: (english: boolean) => ReactNode;
  renderFonts?: (fonts: LocalFontSelection[], onChange: (fonts: LocalFontSelection[]) => void, english: boolean, enabled: { localFonts: boolean; onlineFonts: boolean }) => ReactNode;
  renderSkills?: (skills: AiSkillConfig[], onChange: (skills: AiSkillConfig[]) => Promise<void>, english: boolean, builtInSkills?: AiSkillConfig[]) => ReactNode;
  /** 记忆管理页；仅在 features.memory 开启且提供该插槽时显示标签页。记忆即时写入宿主存储，不随配置的保存按钮提交 */
  renderMemory?: (english: boolean) => ReactNode;
  renderEncryption?: (manager: EncryptionManager, callbacks: { onStatus: (status: EncryptionStatus) => void; onBusy: (busy: boolean) => void; onBackupPending: (pending: boolean) => void; onChanged: () => Promise<void> }, english: boolean) => ReactNode;
}