import { expect, test } from 'bun:test';
import { builtInToolDefinitions, createBuiltInTools } from './builtInTools';
import { DEFAULT_AI_FEATURES } from './features';
import { createEndpoint } from './modelConfig';
import { parseAskQuestionsArgs } from './askQuestions';
import { listAvailableTools } from './toolRegistry';
import type { AiConfig } from './settingsTypes';

function sampleConfig(): AiConfig {
  const endpoint = createEndpoint('openai');
  return {
    endpoints: [endpoint],
    activeSelection: { endpointId: endpoint.id, modelId: endpoint.models[0].id },
    systemPrompt: 'System'
  };
}

test('askQuestions is disabled by default and requires explicit opt-in', () => {
  expect(DEFAULT_AI_FEATURES.askQuestions).toBe(false);
  const config = sampleConfig();
  expect(builtInToolDefinitions({ config }).some(t => t.name === 'ask_questions')).toBe(false);
  expect(listAvailableTools({ config }).some(t => t.name === 'ask_questions')).toBe(false);
  expect(
    createBuiltInTools({
      config,
      askQuestions: async () => ({ cancelled: false, answers: {} })
    }).tools.some(t => t.name === 'ask_questions')
  ).toBe(false);
});

test('registers ask_questions when features.askQuestions is true and handler is provided', async () => {
  const config = sampleConfig();
  const features = { askQuestions: true };
  expect(builtInToolDefinitions({ config, features }).some(t => t.name === 'ask_questions')).toBe(true);
  expect(listAvailableTools({ config, features }).some(t => t.name === 'ask_questions')).toBe(true);
  expect(createBuiltInTools({ config, features }).tools.some(t => t.name === 'ask_questions')).toBe(false);

  let receivedHeaders: string[] = [];
  const builtIn = createBuiltInTools({
    config,
    features,
    askQuestions: async questions => {
      receivedHeaders = questions.map(q => q.header);
      return {
        cancelled: false,
        answers: {
          风格: { selected: ['极简'] },
          补充: { selected: [], freeText: '支持深色模式' }
        }
      };
    }
  });
  const tool = builtIn.tools.find(t => t.name === 'ask_questions');
  expect(tool).toBeDefined();

  const result = await tool!.execute(
    {
      questions: [
        { header: '风格', question: '选择风格', options: [{ label: '极简', recommended: true }, { label: '复古' }] },
        { header: '补充', question: '还有其他需求吗？' }
      ]
    },
    new AbortController().signal
  );
  expect(receivedHeaders).toEqual(['风格', '补充']);
  expect(result).toEqual({
    cancelled: false,
    answers: {
      风格: { selected: ['极简'] },
      补充: { selected: [], freeText: '支持深色模式' }
    }
  });
});

test('parseAskQuestionsArgs validates structure, deduplicates headers, and enforces option rules', () => {
  expect(() => parseAskQuestionsArgs({ questions: [] })).toThrow('non-empty array');
  expect(() => parseAskQuestionsArgs({ questions: [{ header: 'A', question: 'Q', allowFreeformInput: false }] })).toThrow(
    'must provide options'
  );
  expect(() => parseAskQuestionsArgs({ questions: [{ header: 'A', question: 'Q' }], extra: 1 })).toThrow(
    'Unknown ask_questions parameter'
  );

  const parsed = parseAskQuestionsArgs({
    questions: [
      { header: '偏好', question: '第一题', options: [{ label: '选项1', recommended: true }] },
      { header: '偏好', question: '第二题' }
    ]
  });
  expect(parsed[0].header).toBe('偏好');
  expect(parsed[1].header).toBe('偏好 (2)');
});

test('passes askQuestionTimeoutSeconds from config to askQuestions handler', async () => {
  const config = { ...sampleConfig(), askQuestionTimeoutSeconds: 45 };
  let receivedTimeout: number | undefined;
  const builtIn = createBuiltInTools({
    config,
    features: { askQuestions: true },
    askQuestions: async (_questions, _signal, opts) => {
      receivedTimeout = opts?.timeoutSeconds;
      return { cancelled: false, answers: {} };
    }
  });
  const tool = builtIn.tools.find(t => t.name === 'ask_questions')!;
  await tool.execute({ questions: [{ header: 'Q', question: 'Test?' }] }, new AbortController().signal);
  expect(receivedTimeout).toBe(45);
});
