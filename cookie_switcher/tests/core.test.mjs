import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';

import {
  buildCookieSetDetails,
  decodeJwtToken,
  formatCookieHeader,
  formatShortTimestamp,
  parseImportJson
} from '../lib/jwt-and-storage.js';

const ROOT = process.cwd();

function makeFakeJwt(headerObj, payloadObj, sig = 'sig123456') {
  const b64u = (obj) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  return `${b64u(headerObj)}.${b64u(payloadObj)}.${sig}`;
}

test('manifest.json is valid Manifest V3 and all referenced assets exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.type, 'module');
  assert.ok(manifest.background?.service_worker);
  assert.ok(manifest.action?.default_popup);
  assert.ok(manifest.permissions.includes('cookies'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.commands?._execute_action?.suggested_key?.default === 'Alt+Shift+C');

  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action.default_icon || {}),
    'lib/theme.css',
    'lib/jwt-and-storage.js',
    'popup/popup.css',
    'popup/popup.js',
    'README.md'
  ];

  for (const rel of files) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing referenced file: ${rel}`);
  }
});

test('all PNG icons have valid signatures and exact dimensions', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.deepEqual(buf.subarray(0, 8), pngSig);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS files pass Node syntax check', () => {
  const jsFiles = [
    'background/service-worker.js',
    'popup/popup.js',
    'lib/jwt-and-storage.js'
  ];
  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('decodeJwtToken decodes valid, expired, Bearer-prefixed, and UTF-8 Vietnamese JWTs', () => {
  const nowMs = Date.UTC(2026, 11, 16, 10, 0, 0);
  const futureExp = Math.floor(nowMs / 1000) + 7200; // +2 hours
  const pastExp = Math.floor(nowMs / 1000) - 3600; // -1 hour

  const validToken = makeFakeJwt(
    { alg: 'HS256', typ: 'JWT' },
    { sub: 'u_99', name: 'Nguyễn Văn An', role: 'admin', exp: futureExp }
  );

  const decoded = decodeJwtToken(`Bearer ${validToken}`, nowMs);
  assert.ok(decoded);
  assert.equal(decoded.valid, true);
  assert.equal(decoded.isExpired, false);
  assert.equal(decoded.statusLabel, 'Còn hạn');
  assert.equal(decoded.header.alg, 'HS256');
  assert.equal(decoded.payload.name, 'Nguyễn Văn An');

  const expiredToken = makeFakeJwt(
    { alg: 'RS256', typ: 'JWT' },
    { sub: 'u_1', exp: pastExp }
  );
  const expDecoded = decodeJwtToken(expiredToken, nowMs);
  assert.ok(expDecoded);
  assert.equal(expDecoded.isExpired, true);
  assert.equal(expDecoded.statusLabel, 'Hết hạn');

  // Non-JWT strings return null
  assert.equal(decodeJwtToken('plain-session-token-123'), null);
  assert.equal(decodeJwtToken('a.b.c'), null);
  assert.equal(decodeJwtToken(''), null);
});

test('formatCookieHeader formats valid cookies for curl and Postman', () => {
  const header = formatCookieHeader([
    { name: 'session_id', value: 'xyz123' },
    { name: 'theme', value: 'light' },
    { name: '   ', value: 'ignored' },
    { name: 'empty_val', value: '' }
  ]);
  assert.equal(header, 'session_id=xyz123; theme=light; empty_val=');
  assert.equal(formatCookieHeader([]), '');
});

test('parseImportJson handles arrays, key-value objects, and rejects invalid JSON', () => {
  const cookiesFromArr = parseImportJson(
    JSON.stringify([{ name: 'sid', value: 'abc', secure: true, httpOnly: true }]),
    'cookies'
  );
  assert.equal(cookiesFromArr.length, 1);
  assert.equal(cookiesFromArr[0].name, 'sid');
  assert.equal(cookiesFromArr[0].secure, true);

  const cookiesFromObj = parseImportJson(
    JSON.stringify({ token: 't1', locale: 'vi' }),
    'cookies'
  );
  assert.equal(cookiesFromObj.length, 2);
  assert.equal(cookiesFromObj[0].name, 'token');

  const lsEntries = parseImportJson(
    JSON.stringify({ user: { id: 1 }, mode: 'pro' }),
    'localStorage'
  );
  assert.equal(lsEntries.length, 2);
  assert.equal(lsEntries[0].value, '{"id":1}');
  assert.equal(lsEntries[1].value, 'pro');

  assert.throws(() => parseImportJson('{bad json', 'cookies'));
  assert.throws(() => parseImportJson('[]', 'localStorage'));
});

test('buildCookieSetDetails enforces __Host-, __Secure-, hostOnly, and SameSite=None rules', () => {
  const hostPrefixed = buildCookieSetDetails(
    { name: '__Host-auth', value: 'v1', domain: '.app.example.com', path: '/admin', secure: false },
    'http://app.example.com/admin'
  );
  assert.equal(hostPrefixed.secure, true);
  assert.equal(hostPrefixed.path, '/');
  assert.equal(hostPrefixed.domain, undefined);
  assert.ok(hostPrefixed.url.startsWith('https://'));

  const sameSiteNone = buildCookieSetDetails(
    { name: 'cross', value: 'v2', sameSite: 'no_restriction', secure: false, hostOnly: true },
    'https://api.example.com/'
  );
  assert.equal(sameSiteNone.secure, true);
  assert.equal(sameSiteNone.sameSite, 'no_restriction');
  assert.equal(sameSiteNone.domain, undefined);

  const sharedSubdomain = buildCookieSetDetails(
    {
      name: 'org',
      value: 'acme',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: true,
      session: false,
      expirationDate: 1900000000
    },
    'https://app.example.com/dashboard'
  );
  assert.equal(sharedSubdomain.domain, '.example.com');
  assert.equal(sharedSubdomain.expirationDate, 1900000000);

  const sessionCookie = buildCookieSetDetails(
    { name: 'tmp', value: '1', session: true, expirationDate: 1900000000 },
    'https://app.example.com/'
  );
  assert.equal(sessionCookie.expirationDate, undefined);

  assert.equal(formatShortTimestamp(Date.now() - 10_000), 'Vừa lưu');
});
