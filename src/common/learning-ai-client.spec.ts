import { ConfigService } from '@nestjs/config';
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';
import { LearningAiClient } from './learning-ai-client';

describe('LearningAiClient', () => {
  const send = jest.spyOn(BedrockRuntimeClient.prototype, 'send');
  const config = new ConfigService({
    services: {
      bedrock: {
        region: 'us-east-1',
        model: 'global.openai.gpt-6-luna',
        timeoutMs: 30000,
      },
    },
  });

  afterEach(() => send.mockReset());

  it('sends history to Luna using role credentials and preserves usage', async () => {
    send.mockResolvedValueOnce({
      stopReason: 'end_turn',
      output: { message: { content: [{ text: 'Xin chào' }] } },
      usage: { inputTokens: 12, outputTokens: 5 },
    } as never);
    const result = await new LearningAiClient(config).generate({
      contents: [
        { role: 'user', parts: [{ text: 'Hello' }] },
        { role: 'model', parts: [{ text: 'Hi' }] },
      ],
      config: { systemInstruction: 'Teach English', maxOutputTokens: 1000 },
    });
    expect(result).toEqual({
      text: 'Xin chào',
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5 },
    });
    const command = send.mock.calls[0][0] as ConverseCommand;
    expect(command.input).toMatchObject({
      modelId: 'global.openai.gpt-6-luna',
      system: [{ text: 'Teach English' }],
      messages: [
        { role: 'user', content: [{ text: 'Hello' }] },
        { role: 'assistant', content: [{ text: 'Hi' }] },
      ],
      inferenceConfig: { maxTokens: 1000 },
      additionalModelRequestFields: { reasoning: { effort: 'none' } },
    });
    expect(send.mock.calls[0][1]).toHaveProperty('abortSignal');
  });

  it.each(['max_tokens', 'content_filtered', 'guardrail_intervened'])(
    'rejects %s output instead of saving an incomplete answer',
    async (stopReason) => {
      send.mockResolvedValueOnce({
        stopReason,
        output: { message: { content: [{ text: 'partial' }] } },
      } as never);
      await expect(
        new LearningAiClient(config).generate({ contents: 'Hello' }),
      ).rejects.toThrow();
    },
  );

  it('requires valid JSON for structured generation', async () => {
    send.mockResolvedValueOnce({
      stopReason: 'end_turn',
      output: { message: { content: [{ text: 'not json' }] } },
    } as never);
    await expect(
      new LearningAiClient(config).generate({
        contents: 'Define bank',
        config: { responseMimeType: 'application/json' },
      }),
    ).rejects.toThrow();
  });
});
