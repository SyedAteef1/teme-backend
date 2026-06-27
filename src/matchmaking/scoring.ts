import { Role } from '@prisma/client';
import { MatchPrefs } from './matchmaking.types';

/** Roles that pair well together (complementary), used as a soft scoring bonus. */
export const COMPLEMENTARY: Partial<Record<Role, Role>> = {
  frontend: Role.backend,
  backend: Role.frontend,
  design: Role.frontend,
  ml: Role.backend,
};

export function overlap(a: string[], b: string[]): number {
  const set = new Set(a);
  let n = 0;
  for (const x of b) if (set.has(x)) n++;
  return n;
}

/** Hard filter: if both list interests, require overlap; an empty list = open to anyone. */
export function intentCompatible(a: MatchPrefs, b: MatchPrefs): boolean {
  if (a.interestedIn.length === 0 || b.interestedIn.length === 0) return true;
  return overlap(a.interestedIn, b.interestedIn) > 0;
}

/** Soft score — higher is a better pairing (DESIGN.md §7.2). */
export function score(a: MatchPrefs, b: MatchPrefs): number {
  let s = 0;
  s += overlap(a.techStack, b.techStack) * 3;
  s += overlap(a.interestedIn, b.interestedIn) * 2;
  s += overlap(a.languages, b.languages) * 1;
  if (a.role === b.role) s += 1;
  if (COMPLEMENTARY[a.role] === b.role) s += 2;
  return s;
}
