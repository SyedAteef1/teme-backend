import { Injectable } from '@nestjs/common';

export interface ModerationVerdict {
  flagged: boolean;
  reason?: string;
}

/**
 * Pluggable content-moderation hook (DESIGN.md §9.5, Phase 4).
 *
 * This MVP ships a lightweight text screen (egregious-term + spam heuristics) so the
 * pipeline is real and wired end-to-end. The production integration point is here: swap
 * `checkText` to call a toxicity classifier, and add `checkImage` backed by AWS Rekognition
 * (NSFW frame sampling) for the video path — both behind this same interface so callers
 * don't change.
 */
@Injectable()
export class ModerationService {
  // Placeholder list — replace with a real classifier. Kept minimal on purpose.
  private static readonly BLOCKED = [/\bkill yourself\b/i, /\bchild\s*porn\b/i];

  checkText(text: string): ModerationVerdict {
    for (const re of ModerationService.BLOCKED) {
      if (re.test(text)) return { flagged: true, reason: 'prohibited_content' };
    }
    // Crude spam heuristic: a long run of identical characters.
    if (/(.)\1{30,}/.test(text)) return { flagged: true, reason: 'spam' };
    return { flagged: false };
  }

  /**
   * Image/frame moderation stub for the video path. Wire to AWS Rekognition
   * `DetectModerationLabels` (sample frames client-side, post here). Returns "not flagged"
   * until configured so it never blocks calls by default.
   */
  async checkImage(_imageBytes: Buffer): Promise<ModerationVerdict> {
    return { flagged: false };
  }
}
