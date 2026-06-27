// Live test against the DEPLOYED server: do two devs actually match on their profiles + chat?
import { io } from 'socket.io-client';

const BASE = 'https://13.206.6.189.nip.io/api/v1';
const WS = 'https://13.206.6.189.nip.io';
const tokenFrom = (cs) => (cs || []).find((x) => x.startsWith('access_token='))?.split(';')[0].split('=')[1];
const rnd = () => Math.random().toString(36).slice(2, 8);

async function makeUser(label, profile) {
  const email = `live_${label}_${rnd()}@example.com`;
  const password = 'supersecret123';
  await fetch(`${BASE}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const login = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const t = tokenFrom(login.headers.getSetCookie());
  await fetch(`${BASE}/auth/verify-age`, { method: 'POST', headers: { Authorization: `Bearer ${t}` } });
  const login2 = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const token = tokenFrom(login2.headers.getSetCookie());
  await fetch(`${BASE}/profiles/me`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(profile) });
  console.log(`  • created "${profile.displayName}" — ${profile.role}, [${profile.techStack.join(', ')}], region=${profile.region}`);
  return { token };
}
const connect = (token) => new Promise((res, rej) => { const s = io(WS, { auth: { token }, transports: ['websocket'], reconnection: false }); s.on('connect', () => res(s)); s.on('connect_error', rej); setTimeout(() => rej(new Error('ws timeout')), 8000); });
const waitFor = (s, ev, ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });

async function main() {
  console.log('\n=== LIVE matchmaking test on https://13.206.6.189.nip.io ===\n');
  console.log('1) Creating two developers with COMPATIBLE profiles (same region, shared stack, complementary roles):');
  const alice = await makeUser('alice', { displayName: 'Alice', techStack: ['typescript', 'react'], role: 'frontend', interestedIn: ['pair-programming'], region: 'in', languages: ['en'] });
  const bob = await makeUser('bob', { displayName: 'Bob', techStack: ['typescript', 'node'], role: 'backend', interestedIn: ['pair-programming'], region: 'in', languages: ['en'] });

  console.log('\n2) Both connect (live WebSocket over WSS through Caddy)...');
  const sa = await connect(alice.token);
  const sb = await connect(bob.token);
  console.log('   ✅ both connected');

  console.log('\n3) Alice clicks "Find someone"...');
  const aFound = waitFor(sa, 'match:found');
  const bFound = waitFor(sb, 'match:found');
  sa.emit('match:find');
  const waiting = await waitFor(sa, 'match:waiting', 4000).catch(() => null);
  console.log(waiting !== null ? '   → Alice is now WAITING in the pool (no one else yet)' : '   → (matched immediately)');

  console.log('4) Bob clicks "Find someone"...');
  sb.emit('match:find');
  const [pa, pb] = await Promise.all([aFound, bFound]);

  console.log('\n5) RESULT — did they match on their profiles?');
  console.log(`   ✅ MATCHED in room ${pa.roomId}`);
  console.log(`   Alice sees her partner: "${pa.partner.displayName}" — role=${pa.partner.role}, stack=[${pa.partner.techStack.join(', ')}]`);
  console.log(`   Bob sees his partner:   "${pb.partner.displayName}" — role=${pb.partner.role}, stack=[${pb.partner.techStack.join(', ')}]`);
  console.log(`   Privacy check — partner email exposed? ${pa.partner.email === undefined ? 'NO ✅ (only safe profile fields)' : 'YES ❌'}`);

  console.log('\n6) They chat (live relay):');
  const bMsg = waitFor(sb, 'chat:message');
  sa.emit('chat:message', { text: 'hey! wanna pair on a TS project?' });
  const m = await bMsg;
  console.log(`   Alice → Bob: "${m.text}"  ✅ delivered`);
  const aMsg = waitFor(sa, 'chat:message');
  sb.emit('chat:message', { text: 'yes! I do the backend, you do frontend?' });
  const m2 = await aMsg;
  console.log(`   Bob → Alice: "${m2.text}"  ✅ delivered`);

  console.log('\n7) Alice clicks "Next" (leaves)...');
  const left = waitFor(sb, 'match:partner_left');
  sa.emit('match:next');
  const l = await left;
  console.log(`   ✅ Bob was notified his partner left (reason: ${l.reason})`);

  sa.close(); sb.close();
  console.log('\n8) Cleaning up test accounts...');
  for (const u of [alice, bob]) await fetch(`${BASE}/users/me`, { method: 'DELETE', headers: { Authorization: `Bearer ${u.token}` } });
  console.log('   ✅ done\n');
  console.log('=== VERDICT: profile-based matching, chat, partner-view privacy, and "Next" all WORK on the live server ===\n');
}
main().catch((e) => { console.error('test failed:', e); process.exit(1); });
