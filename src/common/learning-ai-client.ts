import { ConfigService } from '@nestjs/config';
import {
  BedrockRuntimeClient,
  ConverseCommand,
  type Message,
} from '@aws-sdk/client-bedrock-runtime';

export interface LearningAiRequest {
  model?: string;
  contents: string | { role: string; parts: { text: string }[] }[];
  config?: {
    systemInstruction?: string;
    maxOutputTokens?: number;
    temperature?: number;
    responseMimeType?: string;
    responseJsonSchema?: object;
    abortSignal?: AbortSignal;
    httpOptions?: { timeout?: number };
  };
}

export class LearningAiClient {
  private readonly client: BedrockRuntimeClient;

  constructor(private readonly config: ConfigService) {
    this.client = new BedrockRuntimeClient({
      region: config.get<string>('services.bedrock.region', 'us-east-1'),
      maxAttempts: 2,
    });
  }

  async generate(request: LearningAiRequest): Promise<{
    text: string;
    usageMetadata: { promptTokenCount?: number; candidatesTokenCount?: number };
  }> {
    const options = request.config ?? {};
    const messages: Message[] =
      typeof request.contents === 'string'
        ? [{ role: 'user', content: [{ text: request.contents }] }]
        : request.contents.map((message) => ({
            role: message.role === 'model' ? 'assistant' : 'user',
            content: message.parts.map((part) => ({ text: part.text })),
          }));
    const instructions = [options.systemInstruction];
    if (options.responseMimeType === 'application/json') {
      instructions.push('Return valid JSON only, without markdown fences.');
      if (options.responseJsonSchema) {
        instructions.push(
          `The JSON must conform to this schema: ${JSON.stringify(options.responseJsonSchema)}`,
        );
      }
    }
    const timeout = AbortSignal.timeout(
      options.httpOptions?.timeout ??
        this.config.get<number>('services.bedrock.timeoutMs', 30000),
    );
    const response = await this.client.send(
      new ConverseCommand({
        modelId:
          request.model ||
          this.config.get<string>(
            'services.bedrock.model',
            'global.openai.gpt-6-luna',
          ),
        messages,
        system: instructions
          .filter((text): text is string => Boolean(text))
          .map((text) => ({ text })),
        inferenceConfig: { maxTokens: options.maxOutputTokens ?? 3000 },
        // Luna defaults to medium reasoning. Disable it for predictable learning-task costs.
        additionalModelRequestFields: { reasoning: { effort: 'none' } },
      }),
      {
        abortSignal: options.abortSignal
          ? AbortSignal.any([timeout, options.abortSignal])
          : timeout,
      },
    );
    if (response.stopReason !== 'end_turn') {
      throw new Error(
        `AI response did not complete: ${response.stopReason ?? 'unknown'}`,
      );
    }
    const text = response.output?.message?.content
      ?.map((block) => block.text ?? '')
      .join('')
      .trim();
    if (!text) throw new Error('AI returned no text');
    if (options.responseMimeType === 'application/json') JSON.parse(text);
    return {
      text,
      usageMetadata: {
        promptTokenCount: response.usage?.inputTokens,
        candidatesTokenCount: response.usage?.outputTokens,
      },
    };
  }
}
