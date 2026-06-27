import { z } from 'zod';

/** A single chat message. Length-capped to keep payloads small and blunt spam. */
export const chatMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
});

export type ChatMessageDto = z.infer<typeof chatMessageSchema>;
