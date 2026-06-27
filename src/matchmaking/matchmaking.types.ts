import { Role } from '@prisma/client';

/** Snapshot of a user's matching preferences, taken from their profile when they queue. */
export interface MatchPrefs {
  userId: string;
  displayName: string;
  region: string;
  role: Role;
  techStack: string[];
  interestedIn: string[];
  languages: string[];
}

/** A live match room shared by two users. */
export interface Room {
  id: string;
  a: string; // userId
  b: string; // userId
  createdAt: number;
}

/** What the partner sees about you in a match (never exposes email/id-less data). */
export interface PartnerView {
  userId: string;
  displayName: string;
  role: Role;
  techStack: string[];
  interestedIn: string[];
  languages: string[];
}

/** A created match: the room plus both participants' prefs (a = initiator for immediate matches). */
export interface Pairing {
  room: Room;
  a: MatchPrefs;
  b: MatchPrefs;
}

export type LeaveReason = 'next' | 'disconnect' | 'reported' | 'banned';

/** Project a user's prefs into what their partner is allowed to see. */
export function toPartnerView(p: MatchPrefs): PartnerView {
  return {
    userId: p.userId,
    displayName: p.displayName,
    role: p.role,
    techStack: p.techStack,
    interestedIn: p.interestedIn,
    languages: p.languages,
  };
}
