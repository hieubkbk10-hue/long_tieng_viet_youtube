import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';

import {
  CORS_RULE_ID,
  compileDnrRules,
  computeBadgeState,
  isValidHeaderName,
  normalizeDomain,
  parseImportConfig,
  wildcardToRegex
} from '../lib/dnr-compiler.js';

const ROOT = process.cwd();

test('manifest.json is valid Manifest V3 and all referenced assets exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.type, 'module');
  assert.ok(manifest.permissions.includes('declarativeNetRequest'));
  assert.ok(manifest.permissions.includes('declarativeNetRequestWithHostAccess'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(manifest.permissions.includes('tabs'));

  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action.default_icon || {}),
    'lib/theme.css',
    'lib/dnr-compiler.js',
    'lib/storage.js',
    'popup/popup.css',
    'popup/popup.js'
  ];

  for (const rel of filesToCheck) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing referenced file: ${rel}`);
  }
});

test('all PNG icons have valid PNG signatures and expected dimensions', () => {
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
    'lib/dnr-compiler.js',
    'lib/storage.js'
  ];
  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('wildcardToRegex escapes regex metacharacters and maps wildcards to RE2 capture groups', () => {
  const single = wildcardToRegex(
    'https://staging.example.com/api/*',
    'http://localhost:3000/api/*'
  );
  assert.equal(single.regexFilter, '^https://staging\\.example\\.com/api/(.*)$');
  assert.equal(single.regexSubstitution, 'http://localhost:3000/api/\\1');
  assert.equal(single.captureGroups, 1);

  // Verify the compiled regex actually matches and transforms a real staging URL
  const re = new RegExp(single.regexFilter);
  const match = 'https://staging.example.com/api/v1/users?page=2'.match(re);
  assert.ok(match);
  assert.equal(match[1], 'v1/users?page=2');

  const multi = wildcardToRegex(
    'https://cdn.app.vn/assets/*/bundle.*.js',
    'http://localhost:5173/src/*/bundle.*.js'
  );
  assert.equal(multi.regexFilter, '^https://cdn\\.app\\.vn/assets/(.*)/bundle\\.(.*)\\.js$');
  assert.equal(multi.regexSubstitution, 'http://localhost:5173/src/\\1/bundle.\\2.js');
});

test('compileDnrRules generates valid CORS rules for global and domain scopes', () => {
  const globalRules = compileDnrRules({
    paused: false,
    cors: { enabled: true, scope: 'global', domain: '' },
    headers: [],
    redirects: []
  });

  assert.equal(globalRules.length, 1);
  assert.equal(globalRules[0].id, CORS_RULE_ID);
  assert.equal(globalRules[0].action.type, 'modifyHeaders');
  assert.equal(globalRules[0].condition.initiatorDomains, undefined);

  const headerMap = new Map(
    globalRules[0].action.responseHeaders.map((h) => [h.header, h])
  );
  assert.equal(headerMap.get('Access-Control-Allow-Origin')?.value, '*');
  assert.equal(
    headerMap.get('Access-Control-Allow-Methods')?.value,
    'GET, POST, PUT, PATCH, DELETE, OPTIONS'
  );
  assert.equal(headerMap.get('Access-Control-Allow-Headers')?.value, '*');
  assert.equal(headerMap.get('Access-Control-Allow-Credentials')?.value, 'true');
  assert.equal(headerMap.get('Cross-Origin-Resource-Policy')?.operation, 'remove');

  const domainRules = compileDnrRules({
    paused: false,
    cors: { enabled: true, scope: 'domain', domain: 'https://App.Example.com:8080/dashboard' },
    headers: [],
    redirects: []
  });
  assert.equal(domainRules.length, 1);
  assert.deepEqual(domainRules[0].condition.initiatorDomains, ['app.example.com']);
});

test('compileDnrRules compiles request headers, wildcard redirects, unique integer IDs, and omits disabled/paused rules', () => {
  const state = {
    paused: false,
    cors: { enabled: true, scope: 'global', domain: '' },
    headers: [
      { id: 'h1', name: 'Authorization', value: 'Bearer secret123', domain: 'api.example.com', enabled: true },
      { id: 'h2', name: 'X-Disabled', value: '1', domain: '', enabled: false },
      { id: 'h3', name: 'X-API-Key', value: 'key-999', domain: 'localhost, staging.api.vn', enabled: true },
      { id: 'h4', name: 'Bad Header Name', value: 'oops', domain: '', enabled: true }
    ],
    redirects: [
      {
        id: 'r1',
        from: 'https://staging.example.com/api/*',
        to: 'http://localhost:3000/api/*',
        enabled: true
      },
      {
        id: 'r2',
        from: 'https://disabled.example.com/*',
        to: 'http://localhost:4000/*',
        enabled: false
      }
    ]
  };

  const rules = compileDnrRules(state);
  // Expect: 1 CORS + 2 valid enabled headers + 1 enabled redirect = 4 rules
  assert.equal(rules.length, 4);

  const ids = rules.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.ok(Number.isInteger(id) && id >= 1);
  }

  const authRule = rules.find((r) => r.action.requestHeaders?.[0]?.header === 'Authorization');
  assert.ok(authRule);
  assert.equal(authRule.action.requestHeaders[0].value, 'Bearer secret123');
  assert.deepEqual(authRule.condition.requestDomains, ['api.example.com']);

  const apiKeyRule = rules.find((r) => r.action.requestHeaders?.[0]?.header === 'X-API-Key');
  assert.deepEqual(apiKeyRule.condition.requestDomains, ['localhost', 'staging.api.vn']);

  const redirectRule = rules.find((r) => r.action.type === 'redirect');
  assert.ok(redirectRule);
  assert.equal(redirectRule.condition.regexFilter, '^https://staging\\.example\\.com/api/(.*)$');
  assert.equal(redirectRule.action.redirect.regexSubstitution, 'http://localhost:3000/api/\\1');

  // Master pause omits all rules
  const pausedRules = compileDnrRules({ ...state, paused: true });
  assert.equal(pausedRules.length, 0);
  assert.equal(computeBadgeState({ ...state, paused: true }, pausedRules).text, 'OFF');
  assert.equal(computeBadgeState(state, rules).text, '4');
});

test('helpers normalize domains, validate header names, and parse JSON import configs', () => {
  assert.equal(normalizeDomain('https://API.Shopee.vn/v2/items'), 'api.shopee.vn');
  assert.equal(normalizeDomain('localhost:3000'), 'localhost');
  assert.equal(normalizeDomain('not a domain!!'), '');

  assert.equal(isValidHeaderName('X-Custom-Header'), true);
  assert.equal(isValidHeaderName('Invalid Space'), false);

  const good = parseImportConfig(JSON.stringify({
    cors: { enabled: true, scope: 'global' },
    headers: [{ name: 'X-Env', value: 'dev', enabled: true }],
    redirects: []
  }));
  assert.equal(good.ok, true);
  assert.equal(good.state.headers.length, 1);

  const bad = parseImportConfig('{invalid json');
  assert.equal(bad.ok, false);
});
