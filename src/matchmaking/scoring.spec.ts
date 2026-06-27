import { Role } from '@prisma/client';
import { intentCompatible, overlap, score } from './scoring';
import { MatchPrefs } from './matchmaking.types';

const mk = (over: Partial<MatchPrefs>): MatchPrefs => ({
  userId: 'u',
  displayName: 'n',
  region: 'eu',
  role: Role.fullstack,
  techStack: [],
  interestedIn: [],
  languages: [],
  ...over,
});

describe('overlap', () => {
  it('counts common elements', () => {
    expect(overlap(['ts', 'react', 'pg'], ['react', 'pg', 'go'])).toBe(2);
  });
  it('is zero with no commonality', () => {
    expect(overlap(['a'], ['b'])).toBe(0);
  });
});

describe('intentCompatible', () => {
  it('allows when either side has no stated interests', () => {
    expect(intentCompatible(mk({ interestedIn: [] }), mk({ interestedIn: ['x'] }))).toBe(true);
  });
  it('requires overlap when both list interests', () => {
    expect(intentCompatible(mk({ interestedIn: ['a'] }), mk({ interestedIn: ['b'] }))).toBe(false);
    expect(intentCompatible(mk({ interestedIn: ['a', 'b'] }), mk({ interestedIn: ['b'] }))).toBe(
      true,
    );
  });
});

describe('score', () => {
  it('rewards shared tech stack most heavily', () => {
    const s = score(mk({ techStack: ['ts', 'react'] }), mk({ techStack: ['ts', 'react'] }));
    expect(s).toBeGreaterThanOrEqual(6); // 2 overlaps * 3
  });

  it('adds a complementary-role bonus (frontend ↔ backend)', () => {
    const fe = mk({ role: Role.frontend });
    const be = mk({ role: Role.backend });
    expect(score(fe, be)).toBe(2);
  });

  it('adds a same-role bonus', () => {
    expect(score(mk({ role: Role.devops }), mk({ role: Role.devops }))).toBe(1);
  });

  it('ranks a strong overlap above a weak one', () => {
    const me = mk({ techStack: ['ts', 'react', 'pg'], interestedIn: ['pair'] });
    const strong = mk({ techStack: ['ts', 'react', 'pg'], interestedIn: ['pair'] });
    const weak = mk({ techStack: ['go'], interestedIn: ['pair'] });
    expect(score(me, strong)).toBeGreaterThan(score(me, weak));
  });
});
