import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_EXE = path.resolve(
  __dirname,
  '..',
  'rust-engine',
  'target',
  'release',
  'streamvault-engine.exe'
);

test('Rust Turbo Engine handles health, CORS allowlist & 6-thread parallel Range download byte-perfect', async () => {
  assert.ok(fs.existsSync(ENGINE_EXE), `Missing compiled Rust binary at ${ENGINE_EXE}`);

  // 1. Start local mock Range CDN serving a 4 MB deterministic payload
  const payload = crypto.randomBytes(4 * 1024 * 1024);
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');
  let rangeHits = 0;

  const mockCdn = http.createServer((req, res) => {
    if (req.url === '/private-fb') {
      const ck = req.headers.cookie || '';
      if (!ck.includes('c_user=12345')) {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<div id="checkpoint_title">Login required</div>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><script>{"browser_native_hd_url":"https:\\/\\/video.fbcdn.net\\/private_hd.mp4"}</script></html>');
      return;
    }

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), payload.length - 1) : payload.length - 1;
        if (end > start) rangeHits += 1;
        res.writeHead(206, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${payload.length}`,
          'Content-Length': String(end - start + 1),
        });
        res.end(payload.subarray(start, end + 1));
        return;
      }
    }
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(payload.length),
    });
    res.end(payload);
  });

  await new Promise((resolve) => mockCdn.listen(0, '127.0.0.1', resolve));
  const cdnPort = mockCdn.address().port;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamvault-test-'));
  const enginePort = 47899;
  const engineUrl = `http://127.0.0.1:${enginePort}`;

  const child = spawn(ENGINE_EXE, [], {
    env: {
      ...process.env,
      STREAMVAULT_ADDR: `127.0.0.1:${enginePort}`,
      STREAMVAULT_DIR: tmpDir,
    },
    stdio: 'ignore',
  });

  try {
    // Wait for /health
    let health = null;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`${engineUrl}/health`, {
          headers: { Origin: 'chrome-extension://test-id' },
        });
        if (r.ok) {
          assert.equal(r.headers.get('access-control-allow-origin'), 'chrome-extension://test-id');
          health = await r.json();
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.ok(health?.ok, 'Rust engine failed to respond on /health');
    assert.equal(health.engine, 'rust-tokio');

    // Verify CORS rejects untrusted web origins
    const blocked = await fetch(`${engineUrl}/health`, {
      headers: { Origin: 'https://untrusted-site.example' },
    });
    assert.equal(blocked.status, 403);

    // Submit 6-connection parallel download
    const startRes = await fetch(`${engineUrl}/api/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://test-id',
      },
      body: JSON.stringify({
        title: 'Parallel Range Video Test',
        platform: 'tiktok',
        quality: '1080p',
        video_url: `http://127.0.0.1:${cdnPort}/clip.mp4`,
        ext: 'mp4',
        connections: 6,
      }),
    });
    const startJson = await startRes.json();
    assert.equal(startJson.ok, true);
    const taskId = startJson.id;

    // Poll until done
    let finishedTask = null;
    for (let i = 0; i < 60; i++) {
      const tRes = await fetch(`${engineUrl}/api/tasks`);
      const tJson = await tRes.json();
      const found = (tJson.tasks || []).find((t) => t.id === taskId);
      if (found && (found.status === 'done' || found.status === 'error')) {
        finishedTask = found;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.ok(finishedTask, 'Task did not complete in time');
    assert.equal(finishedTask.status, 'done', `Unexpected error: ${finishedTask.error}`);
    assert.equal(finishedTask.percent, 100);
    assert.ok(rangeHits >= 6, `Expected >= 6 parallel range requests, got ${rangeHits}`);

    const savedBytes = fs.readFileSync(finishedTask.output_path);
    const actualSha = crypto.createHash('sha256').update(savedBytes).digest('hex');
    assert.equal(actualSha, expectedSha, 'Downloaded file SHA-256 mismatch!');

    // Verify POST /api/fetch-page fetches private HTML using user's cookie header
    const fetchPageRes = await fetch(`${engineUrl}/api/fetch-page`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://test-id',
      },
      body: JSON.stringify({
        url: `http://127.0.0.1:${cdnPort}/private-fb`,
        cookie: 'c_user=12345; xs=demo',
      }),
    });
    const fetchPageJson = await fetchPageRes.json();
    assert.equal(fetchPageJson.ok, true);
    assert.equal(fetchPageJson.data.status, 200);
    assert.ok(fetchPageJson.data.html.includes('private_hd.mp4'));
  } finally {
    child.kill();
    mockCdn.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
