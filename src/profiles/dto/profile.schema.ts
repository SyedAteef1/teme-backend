import { z } from 'zod';
import { Role } from '@prisma/client';

const tag = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-zA-Z0-9+#.\- ]+$/, 'Invalid characters');

/**
 * A social handle (GitHub / X). We accept a bare handle, a "@handle", or a full profile URL
 * and normalise to the bare handle. Empty string clears it (stored as null).
 * GitHub/X usernames are 1–39 chars, alphanumeric plus dash/underscore.
 */
const handle = z
  .string()
  .trim()
  .max(120)
  .transform((raw) =>
    raw
      .replace(/^https?:\/\/(www\.)?(github\.com|x\.com|twitter\.com)\//i, '')
      .replace(/^@/, '')
      .replace(/\/+$/, '')
      .trim(),
  )
  .refine((h) => h === '' || /^[a-zA-Z0-9_-]{1,39}$/.test(h), {
    message: 'Use a valid handle (letters, numbers, dash or underscore)',
  })
  .transform((h) => (h === '' ? null : h))
  .nullish();

/**
 * Profile preferences (DESIGN.md §6). These drive matchmaking, so we cap list sizes and
 * normalise tags to keep the Redis match index tight and prevent abuse via huge payloads.
 */
export const upsertProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(40),
  techStack: z.array(tag).max(20).default([]),
  role: z.nativeEnum(Role),
  interestedIn: z.array(tag).max(15).default([]),
  region: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[a-z]{2}(-[a-z0-9]{2,})?$/i, 'Use a region code like "eu", "na", or "in"'),
  languages: z.array(tag).max(10).default([]),
  githubHandle: handle,
  xHandle: handle,
});

export type UpsertProfileDto = z.infer<typeof upsertProfileSchema>;
