import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db?schema=public',
    REDIS_URL: 'redis://localhost:6379',
  };

  it('accepts a minimal valid config and applies defaults', () => {
    const env = validateEnv(base);
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173']);
  });

  it('splits CORS_ORIGINS into an array', () => {
    const env = validateEnv({ ...base, CORS_ORIGINS: 'https://a.com, https://b.com' });
    expect(env.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => validateEnv({ REDIS_URL: base.REDIS_URL })).toThrow(/environment configuration/);
  });

  it('refuses production boot with default JWT secrets', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(/default secrets/);
  });

  it('allows production with strong secrets', () => {
    const env = validateEnv({
      ...base,
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      TURN_SECRET: 'c'.repeat(40),
    });
    expect(env.NODE_ENV).toBe('production');
  });
});
