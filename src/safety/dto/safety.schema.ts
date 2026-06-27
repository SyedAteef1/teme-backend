import { z } from 'zod';
import { BanIssuer, ReportReason, ReportStatus } from '@prisma/client';

export const createReportSchema = z.object({
  reportedId: z.string().uuid(),
  sessionId: z.string().uuid().optional(),
  reason: z.nativeEnum(ReportReason),
  details: z.string().trim().max(1000).optional(),
});

export const reviewReportSchema = z.object({
  status: z.nativeEnum(ReportStatus),
});

export const createBlockSchema = z.object({
  blockedId: z.string().uuid(),
});

export const createBanSchema = z.object({
  userId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
  // ISO timestamp; omit for a permanent ban.
  expiresAt: z.string().datetime().optional(),
});

export type CreateReportDto = z.infer<typeof createReportSchema>;
export type ReviewReportDto = z.infer<typeof reviewReportSchema>;
export type CreateBlockDto = z.infer<typeof createBlockSchema>;
export type CreateBanDto = z.infer<typeof createBanSchema>;

export { BanIssuer };
