import type { BuiltInToolDefinition } from './builtInToolDefinitions';

export interface AskQuestionOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface AskQuestionItem {
  header: string;
  question: string;
  message?: string;
  multiSelect?: boolean;
  allowFreeformInput?: boolean;
  options?: AskQuestionOption[];
}

export interface AskQuestionAnswer {
  selected: string[];
  freeText?: string;
  skipped?: boolean;
}

export interface AskQuestionsResult {
  cancelled: boolean;
  timedOut?: boolean;
  message?: string;
  answers: Record<string, AskQuestionAnswer>;
}

export interface AskQuestionsRequest {
  id: string;
  questions: AskQuestionItem[];
  timeoutSeconds?: number;
  lastActivityAt?: number;
  touch?: () => void;
  resolve: (result: AskQuestionsResult) => void;
}

export type AskQuestionsHandler = (
  questions: AskQuestionItem[],
  signal: AbortSignal,
  options?: { timeoutSeconds?: number }
) => Promise<AskQuestionsResult>;

export const askQuestionsDefinition: BuiltInToolDefinition = {
  name: 'ask_questions',
  description: '向用户发起一个或多个交互式问题以获取明确选择或补充信息。仅在需要用户决策、澄清需求或收集额外输入时调用。',
  parameters: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: 10,
        description: '要向用户提出的问题列表，支持一次性提出多个问题。',
        items: {
          type: 'object',
          properties: {
            header: {
              type: 'string',
              maxLength: 50,
              description: '问题的简短标题标识（如「风格偏好」），多个问题时应保持唯一，用于结果映射。'
            },
            question: {
              type: 'string',
              minLength: 1,
              maxLength: 500,
              description: '展示给用户的具体问题内容，尽量简明清晰。'
            },
            message: {
              type: 'string',
              maxLength: 1000,
              description: '可选的补充说明或背景上下文，展示在问题下方。'
            },
            multiSelect: {
              type: 'boolean',
              description: '提供选项时是否允许用户多选，默认 false。'
            },
            allowFreeformInput: {
              type: 'boolean',
              description: '是否允许用户输入自定义文本回复，默认 true；设为 false 时仅限从预设选项中选择。'
            },
            options: {
              type: 'array',
              description: '可选的预设选项列表；省略时将直接以自由文本输入框形式向用户提问。',
              items: {
                type: 'object',
                properties: {
                  label: {
                    type: 'string',
                    minLength: 1,
                    description: '选项的展示文本与返回值。'
                  },
                  description: {
                    type: 'string',
                    description: '可选的选项说明。'
                  },
                  recommended: {
                    type: 'boolean',
                    description: '是否标记为推荐选项。'
                  }
                },
                required: ['label']
              }
            }
          },
          required: ['header', 'question']
        }
      }
    },
    required: ['questions']
  }
};

export function parseAskQuestionsArgs(args: Record<string, unknown>): AskQuestionItem[] {
  const allowedTopKeys = new Set(['questions']);
  for (const key of Object.keys(args)) {
    if (!allowedTopKeys.has(key)) throw new Error(`Unknown ask_questions parameter: ${key}.`);
  }
  if (!Array.isArray(args.questions) || args.questions.length === 0) {
    throw new Error('questions must be a non-empty array.');
  }
  if (args.questions.length > 10) {
    throw new Error('questions cannot exceed 10 items.');
  }
  const seenHeaders = new Set<string>();
  return args.questions.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Question at index ${index} must be an object.`);
    }
    const item = raw as Record<string, unknown>;
    const question = typeof item.question === 'string' ? item.question.trim() : '';
    if (!question) {
      throw new Error(`Question at index ${index} requires a non-empty question string.`);
    }
    const rawHeader = typeof item.header === 'string' ? item.header.trim() : '';
    let header = rawHeader ? rawHeader.slice(0, 50) : `问题 ${index + 1}`;
    if (seenHeaders.has(header)) {
      header = `${header} (${index + 1})`.slice(0, 50);
    }
    seenHeaders.add(header);

    if (item.message !== undefined && typeof item.message !== 'string') {
      throw new Error(`Question "${header}" message must be a string.`);
    }
    if (item.multiSelect !== undefined && typeof item.multiSelect !== 'boolean') {
      throw new Error(`Question "${header}" multiSelect must be a boolean.`);
    }
    if (item.allowFreeformInput !== undefined && typeof item.allowFreeformInput !== 'boolean') {
      throw new Error(`Question "${header}" allowFreeformInput must be a boolean.`);
    }

    let options: AskQuestionOption[] | undefined;
    if (item.options !== undefined) {
      if (!Array.isArray(item.options)) {
        throw new Error(`Question "${header}" options must be an array.`);
      }
      options = item.options.map((opt, optIndex) => {
        if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
          throw new Error(`Option ${optIndex} in "${header}" must be an object.`);
        }
        const optRecord = opt as Record<string, unknown>;
        const label = typeof optRecord.label === 'string' ? optRecord.label.trim() : '';
        if (!label) {
          throw new Error(`Option ${optIndex} in "${header}" requires a non-empty label.`);
        }
        if (optRecord.description !== undefined && typeof optRecord.description !== 'string') {
          throw new Error(`Option "${label}" in "${header}" description must be a string.`);
        }
        if (optRecord.recommended !== undefined && typeof optRecord.recommended !== 'boolean') {
          throw new Error(`Option "${label}" in "${header}" recommended must be a boolean.`);
        }
        return {
          label,
          ...(typeof optRecord.description === 'string' && optRecord.description.trim()
            ? { description: optRecord.description.trim() }
            : {}),
          ...(optRecord.recommended === true ? { recommended: true } : {})
        };
      });
    }

    const allowFreeformInput = item.allowFreeformInput !== false;
    if (!allowFreeformInput && (!options || options.length === 0)) {
      throw new Error(`Question "${header}" must provide options when allowFreeformInput is false.`);
    }

    return {
      header,
      question,
      ...(typeof item.message === 'string' && item.message.trim() ? { message: item.message.trim() } : {}),
      ...(item.multiSelect === true ? { multiSelect: true } : {}),
      ...(item.allowFreeformInput === false ? { allowFreeformInput: false } : {}),
      ...(options && options.length > 0 ? { options } : {})
    };
  });
}
