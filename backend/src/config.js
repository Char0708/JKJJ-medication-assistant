import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_TIMEZONE: z.string().default('Asia/Shanghai'),
  DEMO_ACTOR_ID: z.string().min(1).default('user-self'),
  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(3307),
  DB_NAME: z.string().regex(/^[a-zA-Z0-9_]+$/).default('jkjj_medication_assistant'),
  DB_USER: z.string().min(1).default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(50).default(10),
  OUTBOX_POLL_MS: z.coerce.number().int().min(250).default(5000),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  OUTBOX_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(3600).default(2),
  REMINDER_GENERATION_DAYS: z.coerce.number().int().min(1).max(90).default(35),
  SHOWAPI_DRUG_API_BASE_URL: z.string().url().default('https://route.showapi.com'),
  SHOWAPI_DRUG_API_APPKEY: z.string().optional()
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`环境配置无效：${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
}

export const config = Object.freeze({
  env: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  timezone: parsed.data.APP_TIMEZONE,
  demoActorId: parsed.data.DEMO_ACTOR_ID,
  db: {
    host: parsed.data.DB_HOST,
    port: parsed.data.DB_PORT,
    database: parsed.data.DB_NAME,
    user: parsed.data.DB_USER,
    password: parsed.data.DB_PASSWORD,
    connectionLimit: parsed.data.DB_CONNECTION_LIMIT
  },
  outbox: {
    pollMs: parsed.data.OUTBOX_POLL_MS,
    maxAttempts: parsed.data.OUTBOX_MAX_ATTEMPTS,
    retryBaseSeconds: parsed.data.OUTBOX_RETRY_BASE_SECONDS
  },
  generationDays: parsed.data.REMINDER_GENERATION_DAYS,
  showApi: {
    baseUrl: parsed.data.SHOWAPI_DRUG_API_BASE_URL,
    appKey: parsed.data.SHOWAPI_DRUG_API_APPKEY
  }
});
