const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cache = { keys: null, at: 0, maxAge: 3600 * 1000 };

const b64uToBytes = s => {
  let b = s.replace(/-/g, '+').replace(/_/g, '/');
  b += '='.repeat((4 - (b.length % 4)) % 4);
  const bin = atob(b);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const decodePart = p => JSON.parse(new TextDecoder().decode(b64uToBytes(p)));

const fail = (m) => { const e = new Error(m); e.hwa = true; return e; };

async function getKeys() {
  const now = Date.now();
  if (cache.keys && now - cache.at < cache.maxAge) return cache.keys;
  const res = await fetch(JWKS_URL, { headers: { 'Cache-Control': 'max-age=3600' } });
  if (!res.ok) throw new Error('Could not fetch Firebase signing keys');
  const maxAge = Number((res.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  const data = await res.json();
  cache = { keys: data.keys, at: now, maxAge: maxAge * 1000 };
  return cache.keys;
}

export async function verifyIdToken(token, projectId) {
  try {
    const parts = (token || '').split('.');
    if (parts.length !== 3) throw fail('No valid token provided.');
    let header, payload;
    try { header = decodePart(parts[0]); payload = decodePart(parts[1]); }
    catch { throw fail('Malformed token.'); }
    if (header.alg !== 'RS256') throw fail('Unexpected signing algorithm.');
    if (payload.aud !== projectId) throw fail(`Token audience "${payload.aud || ''}" does not match this project.`);
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw fail('Wrong token issuer.');
    if (typeof payload.exp !== 'number' || Math.floor(Date.now() / 1000) > payload.exp) throw fail('Token expired — sign in again.');
    const keys = await getKeys();
    const jwk = (keys || []).find(k => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) throw fail('Signing key not found.');
    const pub = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', alg: 'RS256', use: 'sig', kid: jwk.kid, n: jwk.n, e: jwk.e },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pub, b64uToBytes(parts[2]), data);
    if (!ok) throw fail('Invalid token signature.');
    return payload.sub;
  } catch (e) {
    if (e && e.hwa) throw e;
    throw fail((e && e.message) || 'Token verification failed.');
  }
}

export const jsonHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };