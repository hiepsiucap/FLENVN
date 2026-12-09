import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';

export function isGeminiConfigured(config: ConfigService): boolean {
  return Boolean(
    config.get<string>('services.vertex.apiKey') ||
    config.get<string>('services.vertex.project'),
  );
}

export function createGeminiClient(config: ConfigService): GoogleGenAI {
  const apiKey = config.get<string>('services.vertex.apiKey');
  return new GoogleGenAI(
    apiKey
      ? { apiKey, vertexai: false }
      : {
          vertexai: true,
          project: config.get<string>('services.vertex.project'),
          location: config.get<string>('services.vertex.location', 'global'),
        },
  );
}
