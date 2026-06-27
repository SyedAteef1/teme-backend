import { upsertProfileSchema } from './profile.schema';

describe('upsertProfileSchema', () => {
  const valid = {
    displayName: 'Isha',
    techStack: ['TypeScript', 'React'],
    role: 'fullstack',
    interestedIn: ['pair-programming'],
    region: 'in',
    languages: ['en'],
  };

  it('accepts a valid profile', () => {
    expect(upsertProfileSchema.parse(valid).region).toBe('in');
  });

  it('defaults optional arrays to empty', () => {
    const parsed = upsertProfileSchema.parse({
      displayName: 'No Tags',
      role: 'backend',
      region: 'eu',
    });
    expect(parsed.techStack).toEqual([]);
    expect(parsed.languages).toEqual([]);
  });

  it('rejects an invalid role', () => {
    expect(() => upsertProfileSchema.parse({ ...valid, role: 'wizard' })).toThrow();
  });

  it('rejects an unparseable region', () => {
    expect(() => upsertProfileSchema.parse({ ...valid, region: 'not a region!' })).toThrow();
  });

  it('rejects too many tech stack tags', () => {
    const techStack = Array.from({ length: 21 }, (_, i) => `tag${i}`);
    expect(() => upsertProfileSchema.parse({ ...valid, techStack })).toThrow();
  });

  it('rejects tags with injection-y characters', () => {
    expect(() => upsertProfileSchema.parse({ ...valid, techStack: ['<script>'] })).toThrow();
  });

  it('normalises a GitHub URL to a bare handle', () => {
    const parsed = upsertProfileSchema.parse({ ...valid, githubHandle: 'https://github.com/torvalds' });
    expect(parsed.githubHandle).toBe('torvalds');
  });

  it('strips a leading @ from an X handle', () => {
    const parsed = upsertProfileSchema.parse({ ...valid, xHandle: '@elonmusk' });
    expect(parsed.xHandle).toBe('elonmusk');
  });

  it('treats an empty handle as null', () => {
    const parsed = upsertProfileSchema.parse({ ...valid, githubHandle: '' });
    expect(parsed.githubHandle).toBeNull();
  });

  it('rejects a handle with invalid characters', () => {
    expect(() => upsertProfileSchema.parse({ ...valid, xHandle: 'bad handle!' })).toThrow();
  });

  it('leaves handles undefined when omitted', () => {
    expect(upsertProfileSchema.parse(valid).githubHandle).toBeUndefined();
  });
});
