import services from './services.config';
import { validationSchema } from './validation';

describe('AI Studio configuration', () => {
  const original = process.env;
  afterEach(() => {
    process.env = original;
  });
  it('uses Flash-Lite without a second model by default in API key mode', () => {
    process.env = {
      GEMINI_API_KEY: 'test-key',
      GOOGLE_VERTEX_MODEL: 'old-vertex-model',
    };
    const config = services();
    expect(config.vertex).toMatchObject({
      apiKey: 'test-key',
      model: 'gemini-3.5-flash-lite',
      fallbackModel: 'gemini-3.5-flash-lite',
    });
  });
  it('allows API-key-only auto labeling', () => {
    const { error } = validationSchema.validate(
      { GEMINI_API_KEY: 'test-key', AUTO_LABELING_ENABLED: 'true' },
      { abortEarly: false },
    );
    expect(
      error?.details.filter((d) => d.path[0] === 'GOOGLE_CLOUD_PROJECT') ?? [],
    ).toEqual([]);
  });
});
