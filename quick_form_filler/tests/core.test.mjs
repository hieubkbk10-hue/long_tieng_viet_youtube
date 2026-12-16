import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  removeVietnameseDiacritics,
  generatePersonProfile,
  classifyFieldKind,
  generateFieldValue
} from '../lib/faker-vn.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('manifest.json is valid Manifest V3 with required permissions, commands, and existing assets', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name.length > 0);
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.equal(manifest.commands['fill-form']?.suggested_key?.default, 'Alt+Shift+F');

  const requiredFiles = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...(manifest.web_accessible_resources?.[0]?.resources || []),
    'content/filler.js',
    'popup/popup.css',
    'popup/popup.js',
    'lib/theme.css'
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing referenced file: ${rel}`);
  }
});

test('all PNG icons have valid PNG signatures and exact dimensions', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid PNG header for icon-${size}.png`);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS and MJS files pass Node syntax check', () => {
  const files = [
    'background/service-worker.js',
    'content/filler.js',
    'lib/faker-vn.js',
    'popup/popup.js',
    'scripts/generate-icons.mjs',
    'tests/core.test.mjs'
  ];

  for (const rel of files) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('removeVietnameseDiacritics normalizes accented Vietnamese names cleanly', () => {
  assert.equal(removeVietnameseDiacritics('Nguyễn Minh Khang'), 'Nguyen Minh Khang');
  assert.equal(removeVietnameseDiacritics('Đặng Quốc Bảo - Đà Nẵng'), 'Dang Quoc Bao - Da Nang');
});

test('generatePersonProfile produces realistic Vietnamese and Global EN profiles', () => {
  const vi = generatePersonProfile('vi', makeSeededRng(7));
  assert.equal(vi.locale, 'vi');
  assert.match(vi.phone, /^(090|091|098|035|086|093|097|038|070|079|088|089)\d{7}$/);
  assert.match(vi.cccd, /^\d{12}$/);
  assert.match(vi.taxId, /^03\d{8}$/);
  assert.match(vi.email, /^[a-z]+\.[a-z]+\d{2}@gmail\.com$/);
  assert.match(vi.birthDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(vi.address.includes(vi.city));

  const en = generatePersonProfile('en', makeSeededRng(13));
  assert.equal(en.locale, 'en');
  assert.match(en.phone, /^\+1-\d{3}-555-\d{4}$/);
  assert.match(en.email, /^[a-z]+\.[a-z]+\d{2}@example\.com$/);
  assert.match(en.taxId, /^\d{2}-\d{7}$/);
});

test('classifyFieldKind accurately detects Vietnamese and English form inputs', () => {
  assert.equal(classifyFieldKind({ name: 'ho_va_ten', type: 'text' }), 'fullName');
  assert.equal(classifyFieldKind({ labelText: 'Số điện thoại liên hệ', type: 'text' }), 'phone');
  assert.equal(classifyFieldKind({ placeholder: 'Nhập số CCCD / CMND', type: 'text' }), 'cccd');
  assert.equal(classifyFieldKind({ name: 'mst_doanh_nghiep', type: 'text' }), 'taxId');
  assert.equal(classifyFieldKind({ labelText: 'Nhập lại mật khẩu', type: 'password' }), 'confirmPassword');
  assert.equal(classifyFieldKind({ type: 'password', name: 'password' }), 'password');
  assert.equal(classifyFieldKind({ name: 'tong_tien', type: 'number' }), 'amount');
  assert.equal(classifyFieldKind({ labelText: 'Ngày sinh', type: 'date' }), 'birthDate');
  assert.equal(classifyFieldKind({ name: 'dia_chi_giao_hang', type: 'text' }), 'address');
  assert.equal(classifyFieldKind({ tagName: 'select', name: 'province' }), 'select');
});

test('generateFieldValue honors numeric min/max/step, date bounds, and maxLength', () => {
  const profile = generatePersonProfile('vi', makeSeededRng(99));

  const clampedAmount = generateFieldValue('amount', profile, { min: '100', max: '500', step: '50' });
  assert.equal(Number(clampedAmount), 500);

  const clampedDate = generateFieldValue('birthDate', profile, { min: '2005-01-01', max: '2010-12-31' });
  assert.equal(clampedDate, '2005-01-01');

  const truncated = generateFieldValue('fullName', profile, { maxLength: '6' });
  assert.equal(truncated.length, 6);

  const otp = generateFieldValue('otp', profile, {}, makeSeededRng(5));
  assert.match(otp, /^\d{6}$/);
});
