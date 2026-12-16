import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  formatJsonPath,
  safeParseJson,
  countJsonStats,
  jsonToTypeScript,
  jsonToZod,
  computeJsonDiff
} from '../lib/json-tools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 and all referenced assets exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name.length > 0);
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.content_scripts?.length === 1);

  const requiredFiles = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts[0].js,
    ...manifest.content_scripts[0].css,
    ...(manifest.web_accessible_resources?.[0]?.resources || []),
    'popup/popup.css',
    'popup/popup.js',
    'studio/studio.html',
    'studio/studio.css',
    'studio/studio.js'
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing referenced file: ${rel}`);
  }
});

test('all PNG icons have valid PNG signatures and exact dimensions', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid PNG signature for icon-${size}.png`);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS and MJS files pass Node syntax check', () => {
  const files = [
    'background/service-worker.js',
    'content/auto-json.js',
    'lib/json-tools.js',
    'popup/popup.js',
    'studio/studio.js',
    'scripts/generate-icons.mjs',
    'tests/core.test.mjs'
  ];

  for (const rel of files) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('formatJsonPath formats nested keys, array indices, and special keys cleanly', () => {
  assert.equal(formatJsonPath([]), '$');
  assert.equal(formatJsonPath(['data', 'users', 0, 'email']), '$.data.users[0].email');
  assert.equal(formatJsonPath(['meta', 'x-rate-limit', 2]), '$.meta["x-rate-limit"][2]');
});

test('safeParseJson and countJsonStats handle valid and invalid JSON payloads', () => {
  const ok = safeParseJson('{"a": 1, "b": [true, null]}');
  assert.equal(ok.ok, true);
  assert.deepEqual(countJsonStats(ok.value), { nodes: 5 });

  const bad = safeParseJson('{broken');
  assert.equal(bad.ok, false);
  assert.ok(bad.error.includes('Lỗi cú pháp JSON'));

  const empty = safeParseJson('   ');
  assert.equal(empty.ok, false);
});

test('jsonToTypeScript and jsonToZod infer nested objects, arrays, optional, and nullable fields', () => {
  const sample = {
    status: 'ok',
    users: [
      { id: 1, name: 'An', note: null },
      { id: 2, name: 'Bình', note: 'VIP', role: 'admin' }
    ]
  };

  const ts = jsonToTypeScript(sample, 'ApiResponse');
  assert.ok(ts.includes('export interface ApiResponse'));
  assert.ok(ts.includes('export interface User'));
  assert.ok(ts.includes('users: User[];'));
  assert.ok(ts.includes('note: string | null;'));
  assert.ok(ts.includes('role?: string;'));

  const zod = jsonToZod(sample, 'ApiResponse');
  assert.ok(zod.includes('import { z } from "zod";'));
  assert.ok(zod.includes('export const ApiResponseSchema = z.object('));
  assert.ok(zod.includes('note: z.string().nullable()'));
  assert.ok(zod.includes('role: z.string().optional()'));
  assert.ok(zod.includes('export type ApiResponse = z.infer<typeof ApiResponseSchema>;'));
});

test('computeJsonDiff reports added, removed, and changed paths accurately', () => {
  const a = { version: 1, keep: true, removedKey: 'old', items: [10, 20] };
  const b = { version: 2, keep: true, addedKey: 'new', items: [10, 25, 30] };

  const diff = computeJsonDiff(a, b);
  assert.deepEqual(diff.summary, { added: 2, removed: 1, changed: 2, total: 5 });

  const byPath = new Map(diff.entries.map((e) => [e.path, e]));
  assert.equal(byPath.get('$.version')?.type, 'changed');
  assert.equal(byPath.get('$.removedKey')?.type, 'removed');
  assert.equal(byPath.get('$.addedKey')?.type, 'added');
  assert.equal(byPath.get('$.items[1]')?.type, 'changed');
  assert.equal(byPath.get('$.items[2]')?.type, 'added');

  const same = computeJsonDiff(a, { ...a, items: [10, 20] });
  assert.equal(same.summary.total, 0);
});
