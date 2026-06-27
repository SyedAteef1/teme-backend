import { credentialsSchema } from './auth.schema';

describe('credentialsSchema', () => {
  it('lowercases and trims the email', () => {
    const parsed = credentialsSchema.parse({
      email: '  Dev@Example.COM ',
      password: 'longenough12',
    });
    expect(parsed.email).toBe('dev@example.com');
  });

  it('rejects a short password', () => {
    expect(() => credentialsSchema.parse({ email: 'a@b.com', password: 'short' })).toThrow();
  });

  it('rejects a malformed email', () => {
    expect(() =>
      credentialsSchema.parse({ email: 'not-an-email', password: 'longenough12' }),
    ).toThrow();
  });
});
