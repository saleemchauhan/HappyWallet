import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { Buffer } from 'node:buffer';

const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cache = { keys: null, at: 0, maxAge: 3600 * 1000 };

const b64u = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const decodePart = p => JSON.parse(b64u(p).toString('utf8'));

async function getCertificates() {
  const now = Date.now();
  if (cache.keys && now - cache.at < cache.maxAge) return cache.keys;
  const res = await fetch(CERT_URL, { headers: { 'Cache-Control': 'max-age=3600' } });
  if (!res.ok) throw new Error('Could not fetch Firebase signing certificates');
  const maxAge = Number((res.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  cache = { keys: await res.json(), at: now, maxAge: maxAge * 1000 };
  return cache.keys;
}

export async function verifyIdToken(token, projectId) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (header.alg !== 'RS256') throw new Error('Unexpected signing algorithm');
  if (payload.aud !== projectId) throw new Error('Token audience does not match this project');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Wrong token issuer');
  if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) throw new Error('Token expired');
  const certs = await getCertificates();
  const cert = certs[header.kid];
  if (!cert) throw new Error('Signing key not found');
  const certPem = `-----BEGIN CERTIFICATE-----\n${cert.replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----`;
  const signature = b64u(parts[2]);
  const signData = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const key = createPublicKey(certPem);
  if (!cryptoVerify('sha256', signData, key, signature)) throw new Error('Invalid token signature');
  return payload.sub;
}

export const jsonHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };