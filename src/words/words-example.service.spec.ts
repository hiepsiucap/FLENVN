import { ConfigService } from '@nestjs/config';
import { WordsExampleService } from './words-example.service';

const mockGenerateContent = jest.fn(
  (request: { model: string; contents: string }) =>
    Promise.resolve({ text: request.contents }),
);

jest.mock('../common/learning-ai-client', () => ({
  LearningAiClient: jest.fn().mockImplementation(() => ({
    generate: mockGenerateContent,
  })),
}));

describe('WordsExampleService', () => {
  afterEach(() => {
    mockGenerateContent.mockReset();
    jest.restoreAllMocks();
  });

  const createService = () =>
    new WordsExampleService({
      get: jest.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          'services.bedrock.model': 'test-project',
          'services.bedrock.region': 'global',
          'services.bedrock.model': 'global.openai.gpt-6-luna',
          'services.bedrock.fallbackModel': 'global.openai.gpt-6-luna-fallback',
        };
        return values[key] ?? defaultValue;
      }),
    } as unknown as ConfigService);

  const validOutput = {
    suggestions: [
      {
        partOfSpeech: 'adjective',
        definition: 'Giving off a lot of light.',
        translation: 'sáng',
        example: 'The room is bright.',
        exampleTranslation: 'Căn phòng sáng.',
      },
    ],
  };

  it('uses Luna primary model when its result is valid', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validOutput),
    });

    await expect(
      createService().generateSuggestions('bright', 'vi'),
    ).resolves.toEqual(
      validOutput.suggestions.map((suggestion) => ({
        ...suggestion,
        source: 'bedrock',
      })),
    );
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe(
      'global.openai.gpt-6-luna',
    );
  });

  it('asks for a Vietnamese definition and English translation when searching Vietnamese', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        suggestions: [
          {
            partOfSpeech: 'noun',
            definition: 'Nơi giữ tiền và cung cấp dịch vụ tài chính.',
            translation: 'bank',
            example: 'Cô ấy đến ngân hàng.',
            exampleTranslation: 'She went to the bank.',
          },
        ],
      }),
    });

    await createService().generateSuggestions('ngân hàng', 'en', 'vi');

    expect(mockGenerateContent.mock.calls[0][0].contents).toContain(
      'definition must be short, precise, beginner-friendly Vietnamese',
    );
    expect(mockGenerateContent.mock.calls[0][0].contents).toContain(
      'Back-translate translation into Vietnamese',
    );
  });

  it('keeps existing English-source prompts when callers request English output', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validOutput),
    });
    await createService().generateSuggestions('bright', 'en');
    expect(mockGenerateContent.mock.calls[0][0].contents).toContain(
      'definition must be short, precise, beginner-friendly English',
    );
  });

  it('treats Chinese words as Chinese when generating definitions', async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify(validOutput),
    });

    await createService().generateSuggestions('你好', 'en', 'zh');

    expect(mockGenerateContent.mock.calls[0][0].contents).toContain(
      'dictionary senses of the requested Chinese word',
    );
  });

  it('uses Luna fallback when Lite returns unaccented Vietnamese', async () => {
    const unaccentedOutput = {
      suggestions: [
        {
          ...validOutput.suggestions[0],
          translation: 'sang',
          exampleTranslation: 'Can phong sang.',
        },
      ],
    };
    mockGenerateContent
      .mockResolvedValueOnce({ text: JSON.stringify(unaccentedOutput) })
      .mockResolvedValueOnce({ text: JSON.stringify(validOutput) });

    await expect(
      createService().generateSuggestions('bright', 'vi'),
    ).resolves.toEqual(
      validOutput.suggestions.map((suggestion) => ({
        ...suggestion,
        source: 'bedrock',
      })),
    );
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(mockGenerateContent.mock.calls[1][0].model).toBe(
      'global.openai.gpt-6-luna-fallback',
    );
  });

  it('returns no suggestions when both Bedrock models fail', async () => {
    mockGenerateContent.mockRejectedValue(new Error('Bedrock unavailable'));

    await expect(
      createService().generateSuggestions('bright', 'vi'),
    ).resolves.toEqual([]);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });
});
