import { expect, test } from 'bun:test';
import type { Response, ResponseStreamEvent } from 'openai/resources/responses/responses';
import { readResponse } from './responses';

async function* events(items: unknown[]): AsyncIterable<ResponseStreamEvent> {
  for (const item of items) yield item as ResponseStreamEvent;
}

test('reads text and reasoning before returning the completed response', async () => {
  const text: string[] = [];
  const reasoning: string[] = [];
  const response = { id: 'response' } as Response;
  const result = await readResponse(events([
    { type: 'response.output_text.delta', delta: 'hello' },
    { type: 'response.reasoning_summary_text.delta', delta: 'thinking' },
    { type: 'response.completed', response }
  ]), value => text.push(value), new AbortController().signal, value => reasoning.push(value));
  expect(result).toBe(response);
  expect(text).toEqual(['hello']);
  expect(reasoning).toEqual(['thinking']);
});

test('reports stream errors and disconnections', async () => {
  const signal = new AbortController().signal;
  await expect(readResponse(events([{ type: 'error', message: 'failed' }]), () => {}, signal)).rejects.toThrow('failed');
  await expect(readResponse(events([]), () => {}, signal)).rejects.toThrow('disconnected');
});

test('stops when aborted', async () => {
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  await expect(readResponse(events([{ type: 'response.output_text.delta', delta: 'ignored' }]), () => {}, controller.signal)).rejects.toThrow('stopped');
});

test('can yield after a completed message while preserving output order', async () => {
  const message = { type: 'message', status: 'completed', content: [] };
  const reasoning = { type: 'reasoning', id: 'reason' };
  const partial = { id: 'partial' } as Response;
  const result = await readResponse(events([
    { type: 'response.output_item.added', output_index: 0, item: reasoning },
    { type: 'response.output_item.done', output_index: 0, item: reasoning },
    { type: 'response.output_item.added', output_index: 1, item: message },
    { type: 'response.output_item.done', output_index: 1, item: message }
  ]), () => {}, new AbortController().signal, undefined, items => {
    expect(items).toEqual([reasoning, message]);
    return partial;
  });
  expect(result).toBe(partial);
});

test('does not yield a message while a tool call is pending', async () => {
  const response = { id: 'complete' } as Response;
  let yielded = false;
  const result = await readResponse(events([
    { type: 'response.output_item.added', output_index: 0, item: { type: 'function_call' } },
    { type: 'response.output_item.done', output_index: 1, item: { type: 'message', status: 'completed' } },
    { type: 'response.completed', response }
  ]), () => {}, new AbortController().signal, undefined, () => { yielded = true; return response; });
  expect(yielded).toBe(false);
  expect(result).toBe(response);
});