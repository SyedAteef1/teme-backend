import { z } from 'zod';

/**
 * Strict, fail-fast validation of environment variables at boot.
 * If anything is missing/malformed the app refuses to start — no silent misconfig.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  // HTTP rate limiting (global + per-route). Disable only for load/e2e tests.
  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  // Auth (Phase 1) — required in production, lenient in dev/test so Phase 0 boots alone.
  JWT_ACCESS_SECRET: z.string().min(32).default('dev-access-secret-change-me-32-characters'),
  JWT_REFRESH_SECRET: z.string().min(32).default('dev-refresh-secret-change-me-32-characters'),
  JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL: z.coerce.number().int().positive().default(2592000),
  COOKIE_DOMAIN: z.string().default('localhost'),

  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GITHUB_CALLBACK_URL: z.string().url().optional(),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CALLBACK_URL: z.string().url().optional(),

  // Slack bot for "new signup" notifications (chat.postMessage). Both optional.
  SLACK_BOT_TOKEN: z.string().optional(), // xoxb-...
  SLACK_CHANNEL: z.string().optional(), // channel id, e.g. C0BCXUS7GG0

  OAUTH_SUCCESS_REDIRECT: z.string().url().default('http://localhost:5173/auth/callback'),
  OAUTH_FAILURE_REDIRECT: z.string().url().default('http://localhost:5173/auth/error'),

  // ── WebRTC / TURN (Phase 3) ──
  // Must match coturn's static-auth-secret. Used to mint ephemeral TURN credentials.
  TURN_SECRET: z.string().min(16).default('dev-turn-secret-change-me-please'),
  TURN_TTL: z.coerce.number().int().positive().default(3600), // credential lifetime (s)
  TURN_URLS: z
    .string()
    .default('turn:localhost:3478')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  STUN_URLS: z
    .string()
    .default('stun:stun.l.google.com:19302')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  // ── Admin / safety (Phase 4) ──
  // Comma-separated allow-list of admin emails (moderation/ban tooling). Empty = no admins.
  ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`❌ Invalid environment configuration:\n${issues}`);
  }

  // Hard guard: never run production with default dev secrets.
  if (parsed.data.NODE_ENV === 'production') {
    const weak = [
      ['JWT_ACCESS_SECRET', parsed.data.JWT_ACCESS_SECRET],
      ['JWT_REFRESH_SECRET', parsed.data.JWT_REFRESH_SECRET],
      ['TURN_SECRET', parsed.data.TURN_SECRET],
    ].filter(([, v]) => (v as string).includes('change-me'));
    if (weak.length > 0) {
      throw new Error(
        `❌ Refusing to boot in production with default secrets: ${weak
          .map(([k]) => k)
          .join(', ')}`,
      );
    }
  }

  return parsed.data;
}
