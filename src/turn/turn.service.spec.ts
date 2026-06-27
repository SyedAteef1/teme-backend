import { createHmac } from 'crypto';
import { TurnService } from './turn.service';

const SECRET = 'unit-test-turn-secret';
const cfg = {
  TURN_SECRET: SECRET,
  TURN_TTL: 3600,
  TURN_URLS: ['turn:turn.example.com:3478'],
  STUN_URLS: ['stun:stun.example.com:19302'],
};

function makeService(): TurnService {
  const config = { get: (k: keyof typeof cfg) => cfg[k] } as never;
  const redis = { client: {} } as never;
  return new TurnService(config, redis);
}

describe('TurnService.mintFor', () => {
  it('produces a coturn-compatible username and HMAC credential', () => {
    const { iceServers, ttl } = makeService().mintFor('user-123');
    expect(ttl).toBe(3600);

    const turn = iceServers.find((s) => s.urls.some((u) => u.startsWith('turn:')));
    expect(turn).toBeDefined();

    // username = "<unix-expiry>:<userId>"
    const [expiry, userId] = turn!.username!.split(':');
    expect(userId).toBe('user-123');
    expect(Number(expiry)).toBeGreaterThan(Math.floor(Date.now() / 1000));

    // credential = base64(HMAC-SHA1(secret, username)) — exactly what coturn recomputes.
    const expected = createHmac('sha1', SECRET).update(turn!.username!).digest('base64');
    expect(turn!.credential).toBe(expected);
  });

  it('always includes a STUN server', () => {
    const { iceServers } = makeService().mintFor('u');
    expect(iceServers.some((s) => s.urls.some((u) => u.startsWith('stun:')))).toBe(true);
  });
});
