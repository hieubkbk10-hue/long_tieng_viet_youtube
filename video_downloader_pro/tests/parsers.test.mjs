import assert from 'node:assert/strict';
import test from 'node:test';

import { parseBilibiliData } from '../lib/parsers/bilibili-parser.js';
import {
  cleanFbTitle,
  decodeFbEfg,
  extractFbVideoIdFromUrl,
  groupSniffedFbStreams,
  parseFacebookMultiVideos,
  parseFacebookSource,
  stripFbByteRange,
} from '../lib/parsers/facebook-parser.js';
import { parseTikTokData } from '../lib/parsers/tiktok-parser.js';
import { parseYouTubePlayerResponse } from '../lib/parsers/youtube-parser.js';
import { detectPlatformFromUrl, formatBytes, sanitizeDownloadFilename } from '../lib/constants.js';

test('Platform URL detection works for all 4 platforms', () => {
  assert.equal(detectPlatformFromUrl('https://www.youtube.com/watch?v=abc'), 'youtube');
  assert.equal(detectPlatformFromUrl('https://youtu.be/abc'), 'youtube');
  assert.equal(detectPlatformFromUrl('https://www.bilibili.com/video/BV1xx411c7mD'), 'bilibili');
  assert.equal(detectPlatformFromUrl('https://www.facebook.com/groups/123/posts/456'), 'facebook');
  assert.equal(detectPlatformFromUrl('https://fb.watch/xyz/'), 'facebook');
  assert.equal(detectPlatformFromUrl('https://www.tiktok.com/@user/video/12345'), 'tiktok');
  assert.equal(detectPlatformFromUrl('https://example.com/video'), 'generic');
});

test('YouTube parser extracts progressive, adaptive DASH, audio & login gate', () => {
  const sample = {
    playabilityStatus: { status: 'OK' },
    videoDetails: {
      videoId: 'abc123',
      title: 'Demo Rust 4K Video',
      author: 'Stondy Channel',
      lengthSeconds: '120',
      thumbnail: { thumbnails: [{ url: 'https://i.ytimg.com/vi/abc123/maxresdefault.jpg' }] },
    },
    streamingData: {
      formats: [
        { itag: 22, qualityLabel: '720p', height: 720, mimeType: 'video/mp4; codecs="avc1"', url: 'https://rr1.googlevideo.com/v720', contentLength: '24000000' },
      ],
      adaptiveFormats: [
        { itag: 137, qualityLabel: '1080p', height: 1080, mimeType: 'video/mp4; codecs="avc1"', url: 'https://rr1.googlevideo.com/v1080', contentLength: '48000000' },
        { itag: 313, qualityLabel: '2160p', height: 2160, mimeType: 'video/webm; codecs="vp9"', signatureCipher: 's=xxx', bitrate: 15000000 },
        { itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', url: 'https://rr1.googlevideo.com/a140', bitrate: 128000, contentLength: '2000000' },
      ],
    },
  };

  const res = parseYouTubePlayerResponse(sample, 'https://www.youtube.com/watch?v=abc123');
  assert.equal(res.platform, 'youtube');
  assert.equal(res.verificationRequired, false);
  assert.equal(res.tracks[0].quality, '2160p');
  assert.equal(res.tracks[0].viaYtdlp, true);
  const fhd = res.tracks.find((t) => t.quality === '1080p');
  assert.equal(fhd.isDash, true);
  assert.equal(fhd.viaYtdlp, false);
  assert.equal(fhd.videoUrl, 'https://rr1.googlevideo.com/v1080');
  assert.equal(fhd.audioUrl, 'https://rr1.googlevideo.com/a140');
  assert.equal(res.tracks.at(-1).isAudioOnly, true);

  const gated = parseYouTubePlayerResponse({
    playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you are not a bot' },
  });
  assert.equal(gated.verificationRequired, true);
});

test('Bilibili parser extracts DASH 4K/1080p60 paired with best audio', () => {
  const playinfo = {
    data: {
      dash: {
        duration: 180,
        video: [
          { id: 120, height: 2160, codecid: 12, codecs: 'hev1', bandwidth: 8000000, baseUrl: 'https://upos.bilivideo.com/4k.m4s' },
          { id: 116, height: 1080, codecid: 7, codecs: 'avc1', bandwidth: 4000000, baseUrl: 'https://upos.bilivideo.com/1080p60.m4s' },
        ],
        audio: [
          { id: 30216, bandwidth: 64000, baseUrl: 'https://upos.bilivideo.com/a64.m4s' },
          { id: 30280, bandwidth: 192000, baseUrl: 'https://upos.bilivideo.com/a192.m4s' },
        ],
      },
    },
  };
  const initialState = { videoData: { title: 'Bili Demo', pic: 'http://i0.hdslb.com/cover.jpg', owner: { name: 'UP' } } };

  const res = parseBilibiliData(playinfo, initialState);
  assert.equal(res.platform, 'bilibili');
  assert.equal(res.thumbnail, 'https://i0.hdslb.com/cover.jpg');
  assert.equal(res.tracks.length, 3);
  assert.equal(res.tracks[0].quality, '4K UHD');
  assert.equal(res.tracks[0].audioUrl, 'https://upos.bilivideo.com/a192.m4s');
  assert.equal(res.tracks[0].referer, 'https://www.bilibili.com/');
  assert.equal(res.tracks[2].isAudioOnly, true);
});

test('Facebook private HTML source parser extracts HD, SD, escaped DASH & detects checkpoint', () => {
  const html = `
    <html><head>
      <meta property="og:title" content="Video nhóm riêng tư &amp; HD" />
      <meta property="og:image" content="https://scontent.fbcdn.net/thumb.jpg?a=1&amp;b=2" />
    </head><body><script type="application/json">
      {"playable_duration_in_ms":65000,"browser_native_hd_url":"https:\\/\\/video.fbcdn.net\\/hd.mp4?a=1\\u0026b=2","browser_native_sd_url":"https:\\/\\/video.fbcdn.net\\/sd.mp4","dash_manifest":"\\u003CRepresentation mimeType=\\"video\\/mp4\\" height=\\"1080\\" FBQualityLabel=\\"1080p\\" bandwidth=\\"3000000\\" codecs=\\"avc1\\"\\u003E\\u003CBaseURL\\u003Ehttps:\\/\\/video.fbcdn.net\\/dash1080.mp4?x=1\\u0026y=2\\u003C\\/BaseURL\\u003E\\u003C\\/Representation\\u003E\\u003CRepresentation mimeType=\\"audio\\/mp4\\" bandwidth=\\"128000\\"\\u003E\\u003CBaseURL\\u003Ehttps:\\/\\/video.fbcdn.net\\/audio.m4a\\u003C\\/BaseURL\\u003E\\u003C\\/Representation\\u003E"}
    </script></body></html>
  `;

  const res = parseFacebookSource(html);
  assert.equal(res.title, 'Video nhóm riêng tư & HD');
  assert.equal(res.duration, 65);
  assert.equal(res.verificationRequired, false);
  assert.ok(res.tracks.some((t) => t.videoUrl === 'https://video.fbcdn.net/hd.mp4?a=1&b=2'));
  const dash1080 = res.tracks.find((t) => t.quality === '1080p');
  assert.ok(dash1080);
  assert.equal(dash1080.isDash, true);
  assert.equal(dash1080.audioUrl, 'https://video.fbcdn.net/audio.m4a');

  const checkpointHtml = `<html><body><div id="checkpoint_title">Xác minh bảo mật</div></body></html>`;
  const gated = parseFacebookSource(checkpointHtml);
  assert.equal(gated.verificationRequired, true);
});

test('TikTok parser extracts bitrateInfo and DOM live streams', () => {
  const universal = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        itemInfo: {
          itemStruct: {
            desc: 'Clip TikTok siêu nét',
            author: { nickname: 'CreatorVN' },
            video: {
              duration: 19,
              height: 1080,
              cover: 'https://p16.tiktokcdn.com/cover.jpg',
              bitrateInfo: [
                {
                  GearName: 'normal_1080_0',
                  CodecType: 'h265_hvc1',
                  PlayAddr: { Height: 1080, DataSize: 5500000, UrlList: ['https://v16.tiktokcdn.com/hd1080.mp4'] },
                },
              ],
            },
          },
        },
      },
    },
  };

  const res = parseTikTokData(universal, null, [{ url: 'https://v16.tiktokcdn.com/live.mp4', height: 720 }]);
  assert.equal(res.platform, 'tiktok');
  assert.equal(res.tracks.length, 2);
  assert.equal(res.tracks[0].quality, '1080p HD');
  assert.equal(res.tracks[1].badge, 'LIVE');
});

test('Helpers sanitize filenames and format bytes accurately', () => {
  assert.equal(formatBytes(1048576), '1.0 MB');
  assert.equal(sanitizeDownloadFilename('A:B/C?D*E', '1080p', 'mp4'), 'A B C D E [1080p].mp4');
});

test('Facebook multi-video feed parser separates multiple scrolled videos & fixes vertical 720p badge + title', () => {
  assert.equal(cleanFbTitle('(2) Facebook'), '');
  assert.equal(cleanFbTitle('(5) Bản thánh ca Tết | Facebook'), 'Bản thánh ca Tết');

  // Realistic adjacent Reels NDJSON (< 500 bytes apart!) — must NEVER mix Video A title with Video B URL!
  const ndjson = [
    JSON.stringify({
      data: {
        reels: [
          {
            node: {
              id: '1833817237674374',
              owner: { name: 'The Market Brief' },
              message: { text: '[Phần 4] Game Theory #20 Mid-Term Examination' },
              playable_duration_in_ms: 90000,
              videoDeliveryResponseFragment: {
                videoDeliveryResponseResult: {
                  progressive_urls: [
                    { progressive_url: 'https://video.fbcdn.net/game_theory_hd.mp4', metadata: { quality: 'HD' } },
                  ],
                },
              },
            },
          },
          {
            node: {
              id: '999999888888',
              owner: { name: 'Mỏ Hỗn' },
              message: { text: 'Highlight Liên Minh 6:40' },
              playable_duration_in_ms: 400000,
              dash_manifest:
                '<Representation mimeType="video/mp4" width="720" height="1280" FBQualityLabel="720p" bandwidth="2400000" codecs="avc1"><BaseURL>https://video.fbcdn.net/lol_720.mp4</BaseURL></Representation><Representation mimeType="audio/mp4" bandwidth="128000"><BaseURL>https://video.fbcdn.net/lol_a.m4a</BaseURL></Representation>',
            },
          },
        ],
      },
    }),
  ].join('\n');

  const res = parseFacebookMultiVideos(ndjson);
  assert.equal(res.videos.length, 2);
  assert.equal(res.videos[0].videoId, '1833817237674374');
  assert.equal(res.videos[0].title, '[Phần 4] Game Theory #20 Mid-Term Examination');
  assert.equal(res.videos[0].tracks[0].videoUrl, 'https://video.fbcdn.net/game_theory_hd.mp4');
  assert.equal(res.videos[0].tracks[0].isDash, false);
  assert.equal(res.videos[0].tracks[0].hasAudio, true);

  assert.equal(res.videos[1].videoId, '999999888888');
  assert.equal(res.videos[1].author, 'Mỏ Hỗn');
  assert.equal(res.videos[1].tracks[0].videoUrl, 'https://video.fbcdn.net/lol_720.mp4');
  assert.equal(res.videos[1].tracks[0].quality, '720p');
  assert.equal(res.videos[1].tracks[0].badge, 'HD');
});

test('Facebook 2025-2026 modern schema (progressive_url + JSON base_url) & fbcdn efg Base64 reconstructor', () => {
  const modernJson = JSON.stringify({
    video_id: '9988776655',
    owner: { name: '360 Nhật Bản' },
    progressive_urls: [
      { progressive_url: 'https://video-hkg4.xx.fbcdn.net/v/t42.1790-2/clip_hd.mp4?oh=1', metadata: { quality: 'HD' } },
    ],
    representations: [
      { base_url: 'https://video-hkg4.xx.fbcdn.net/v/t42.1790-2/dash_1080.mp4?oh=2', mime_type: 'video/mp4', width: 1080, height: 1920, bandwidth: 4200000, codecs: 'avc1' },
      { base_url: 'https://video-hkg4.xx.fbcdn.net/v/t42.1790-2/dash_audio.m4a?oh=3', mime_type: 'audio/mp4', bandwidth: 128000, codecs: 'mp4a' },
    ],
  });
  const parsedModern = parseFacebookMultiVideos(modernJson);
  assert.equal(parsedModern.videos.length, 1);
  assert.ok(parsedModern.videos[0].tracks.some((t) => t.videoUrl.includes('clip_hd.mp4') && !t.isDash));
  assert.ok(parsedModern.videos[0].tracks.some((t) => t.videoUrl.includes('dash_1080.mp4') && t.audioUrl?.includes('dash_audio.m4a')));

  const efgVid720 = Buffer.from(JSON.stringify({ xpv_asset_id: 555001, vencode_tag: 'dash_v4_gen2_h264_basic_720p' })).toString('base64');
  const efgAud = Buffer.from(JSON.stringify({ xpv_asset_id: 555001, vencode_tag: 'dash_ln_heaac_vbr3_audio' })).toString('base64');
  const efgProg = Buffer.from(JSON.stringify({ xpv_asset_id: 555002, vencode_tag: 'xpv_progressive' })).toString('base64');

  const rawVidUrl = `https://video.xx.fbcdn.net/v/t42.1790-2/v720.mp4?efg=${encodeURIComponent(efgVid720)}&bytestart=0&byteend=65535`;
  const rawAudUrl = `https://video.xx.fbcdn.net/v/t42.1790-2/a1.mp4?efg=${encodeURIComponent(efgAud)}&bytestart=0&byteend=16383`;
  const rawProgUrl = `https://video.xx.fbcdn.net/v/t42.1790-2/p2.mp4?efg=${encodeURIComponent(efgProg)}&bytestart=0&byteend=32767`;

  assert.equal(stripFbByteRange(rawVidUrl).includes('bytestart'), false);
  assert.equal(decodeFbEfg(rawVidUrl).assetId, '555001');
  assert.equal(decodeFbEfg(rawVidUrl).height, 720);
  assert.equal(decodeFbEfg(rawAudUrl).isAudio, true);

  const grouped = groupSniffedFbStreams([
    { url: rawVidUrl, contentType: 'video/mp4', totalBytes: 8500000, timestamp: 2000 },
    { url: rawAudUrl, contentType: 'audio/mp4', totalBytes: 420000, timestamp: 2010 },
    { url: rawProgUrl, contentType: 'video/mp4', totalBytes: 3100000, timestamp: 1000 },
  ]);

  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].assetId, '555001');
  assert.equal(grouped[0].tracks[0].quality, '720p');
  assert.equal(grouped[0].tracks[0].isDash, true);
  assert.equal(grouped[0].tracks[0].videoUrl.includes('bytestart'), false);
  assert.equal(grouped[0].tracks[0].audioUrl.includes('a1.mp4'), true);
  assert.equal(grouped[1].assetId, '555002');
  assert.equal(grouped[1].tracks[0].isDash, false);
});

test('STRICT AUDIO RULE: never emits silent video-only tracks on Facebook or Bilibili', () => {
  assert.equal(
    extractFbVideoIdFromUrl('https://web.facebook.com/reel/1833817237674374'),
    '1833817237674374'
  );

  // 1. Facebook DASH video-only with NO audio representation -> must be dropped!
  const silentFbJson = JSON.stringify({
    video_id: '4444444444',
    dash_manifest:
      '<Representation mimeType="video/mp4" width="720" height="1280" FBQualityLabel="720p"><BaseURL>https://video.fbcdn.net/silent.mp4</BaseURL></Representation>',
  });
  assert.equal(parseFacebookMultiVideos(silentFbJson).videos.length, 0);

  // 2. Network-sniffed fbcdn video-only DASH without audio -> must be dropped!
  const efgSilent = Buffer.from(JSON.stringify({ xpv_asset_id: 777001, vencode_tag: 'dash_v4_h264_720p' })).toString('base64');
  const silentGrouped = groupSniffedFbStreams([
    {
      url: `https://video.xx.fbcdn.net/v/t42/silent.mp4?efg=${encodeURIComponent(efgSilent)}`,
      contentType: 'video/mp4',
      totalBytes: 4200000,
      timestamp: 5000,
    },
  ]);
  assert.equal(silentGrouped.length, 0);

  // 3. Bilibili DASH video-only without audio -> must be dropped!
  const silentBili = parseBilibiliData({
    data: { dash: { duration: 60, video: [{ id: 80, height: 1080, baseUrl: 'https://upos.bilivideo.com/v.m4s' }], audio: [] } },
  }, {});
  assert.equal(silentBili.tracks.length, 0);
});
