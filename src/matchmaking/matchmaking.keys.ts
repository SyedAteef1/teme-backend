/** Centralised Redis key builders so the key scheme lives in one place (DESIGN.md §6). */
export const mmKeys = {
  /** Sorted set of users waiting in a region; score = enqueue timestamp (ms). */
  pool: (region: string) => `mm:pool:${region}`,
  /** Hash of a waiting user's serialized prefs. */
  prefs: (userId: string) => `mm:prefs:${userId}`,
  /** Marker that two users matched recently (cooldown to avoid instant re-pairing). */
  recent: (userId: string, partnerId: string) => `mm:recent:${userId}:${partnerId}`,
  /** A match room. */
  room: (roomId: string) => `mm:room:${roomId}`,
  /** Reverse index: which room a user is currently in. */
  userRoom: (userId: string) => `mm:userroom:${userId}`,
  /** Marker that a user has offered to swap contacts in their current room. */
  contactOffer: (roomId: string, userId: string) => `mm:contact:${roomId}:${userId}`,
  /** Presence/heartbeat marker for an online user. */
  presence: (userId: string) => `mm:presence:${userId}`,
  /** Set of all region pool names (so the sweeper can iterate). */
  regions: 'mm:regions',
  /** Set of currently-connected user ids (for the live online count). */
  online: 'mm:online',
  /** Lifetime counter of matches made (dev ↔ dev connections). */
  totalConnections: 'mm:total_connections',
};

// Tunables (seconds).
export const MM_PREFS_TTL = 600; // waiting prefs expire after 10 min of inactivity
export const MM_RECENT_COOLDOWN = 900; // don't re-match the same pair for 15 min
export const MM_PRESENCE_TTL = 60; // presence heartbeat window
export const MM_STALE_WAIT_MS = 15_000; // after this, relax soft constraints
export const MM_CONTACT_OFFER_TTL = 3600; // a contact-swap offer lives at most an hour
