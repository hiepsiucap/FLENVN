import { registerAs } from '@nestjs/config';

export default registerAs('services', () => ({
  // AWS Configuration
  aws: {
    region: process.env.AWS_REGION || 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    s3: {
      bucket: process.env.AWS_S3_BUCKET,
      region: process.env.AWS_S3_REGION || process.env.AWS_REGION,
      signedUrlExpires: parseInt(
        process.env.AWS_S3_SIGNED_URL_EXPIRES || '3600',
        10,
      ),
    },
    polly: {
      region: process.env.AWS_POLLY_REGION || process.env.AWS_REGION,
      voiceId: process.env.AWS_POLLY_VOICE_ID || 'Joanna',
      engine: process.env.AWS_POLLY_ENGINE || 'standard',
    },
    ses: {
      region: process.env.AWS_SES_REGION || process.env.AWS_REGION,
    },
  },

  // OpenAI Configuration
  openai: {
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL || 'gpt-3.5-turbo',
    imageModel: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    maxTokens: parseInt(process.env.OPENAI_MAX_TOKENS || '1000', 10),
    temperature: parseFloat(process.env.OPENAI_TEMPERATURE || '0.7'),
  },

  // Gemini Developer API (key takes precedence) or Google Vertex AI
  vertex: {
    apiKey: process.env.GEMINI_API_KEY,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION || 'global',
    model: process.env.GEMINI_API_KEY
      ? process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
      : process.env.GOOGLE_VERTEX_MODEL || 'gemini-3.5-flash-lite',
    fallbackModel: process.env.GEMINI_API_KEY
      ? process.env.GEMINI_FALLBACK_MODEL ||
        process.env.GEMINI_MODEL ||
        'gemini-3.5-flash-lite'
      : process.env.GOOGLE_VERTEX_FALLBACK_MODEL || 'gemini-3.5-flash',
    maxOutputTokens: parseInt(
      process.env.GOOGLE_VERTEX_MAX_OUTPUT_TOKENS || '3000',
      10,
    ),
  },

  supadata: {
    apiKey: process.env.SUPADATA_API_KEY,
    baseUrl: process.env.SUPADATA_BASE_URL || 'https://api.supadata.ai',
    requestTimeoutMs: parseInt(
      process.env.SUPADATA_REQUEST_TIMEOUT_MS || '15000',
      10,
    ),
  },

  autoLabeling: {
    enabled: process.env.AUTO_LABELING_ENABLED === 'true',
    queueUrl: process.env.AUTO_LABELING_QUEUE_URL || '',
    geminiTimeoutMs: parseInt(
      process.env.AUTO_LABELING_GEMINI_TIMEOUT_MS || '20000',
      10,
    ),
    pendingRecoveryMinutes: parseInt(
      process.env.AUTO_LABELING_PENDING_RECOVERY_MINUTES || '5',
      10,
    ),
  },

  aiChat: {
    timeoutMs: parseInt(process.env.AI_CHAT_TIMEOUT_MS || '30000', 10),
    maxInputChars: parseInt(process.env.AI_CHAT_MAX_INPUT_CHARS || '5000', 10),
    historyMessages: parseInt(process.env.AI_CHAT_HISTORY_MESSAGES || '20', 10),
    historyChars: parseInt(process.env.AI_CHAT_HISTORY_CHARS || '12000', 10),
    rateLimitPerMinute: parseInt(
      process.env.AI_CHAT_RATE_LIMIT_PER_MINUTE || '10',
      10,
    ),
  },

  // Image Search Configuration
  pexels: {
    apiKey: process.env.PEXELS_API_KEY,
  },
  unsplash: {
    accessKey: process.env.UNSPLASH_ACCESS_KEY,
  },

  // Email Service Configuration
  email: {
    service: process.env.EMAIL_SERVICE || 'gmail',
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT || '587', 10),
    secure: process.env.EMAIL_SECURE === 'true',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
    from: process.env.EMAIL_FROM || 'noreply@flennest.com',
  },
}));
