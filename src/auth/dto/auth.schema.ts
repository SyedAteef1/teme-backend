import { z } from 'zod';

/** Email + password registration/login payloads. Password policy per OWASP ASVS. */
export const credentialsSchema = z.object({
  // Normalise (trim + lowercase) BEFORE validating, so " Dev@X.com " is accepted.
  email: z.string().trim().toLowerCase().pipe(z.string().email().max(254)),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128, 'Password too long'),
});

export type CredentialsDto = z.infer<typeof credentialsSchema>;
