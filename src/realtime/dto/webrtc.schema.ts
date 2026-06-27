import { z } from 'zod';

// SDP blobs can be a few KB; cap generously to stop abuse but allow real offers/answers.
const sdp = z.string().min(1).max(20_000);

export const sdpOfferSchema = z.object({ type: z.literal('offer'), sdp });
export const sdpAnswerSchema = z.object({ type: z.literal('answer'), sdp });

/** ICE candidate as emitted by the browser; kept loose but size-bounded. */
export const iceCandidateSchema = z.object({
  candidate: z.string().max(2000),
  sdpMid: z.string().max(100).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(255).nullable().optional(),
  usernameFragment: z.string().max(256).nullable().optional(),
});

/** Reported by the client once the peer connection settles — feeds the cost metric. */
export const connectedSchema = z.object({ relay: z.boolean() });

export type SdpOfferDto = z.infer<typeof sdpOfferSchema>;
export type SdpAnswerDto = z.infer<typeof sdpAnswerSchema>;
export type IceCandidateDto = z.infer<typeof iceCandidateSchema>;
