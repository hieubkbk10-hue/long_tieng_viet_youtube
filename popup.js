(() => {
  'use strict';

  const CFG = window.LTVConfig;
  const DEFAULTS = CFG.DEFAULTS;
  const VI = /^vi([-_]|$)/i;
  const $ = (id) => document.getElementById(id);

  const fmt = {
    rate: (v) => '×' + Number(v).toFixed(2),
    duckSpeaking: (v) => Math.round(v * 100) + '%',
    duckGap: (v) => Math.round(v * 100) + '%',
    dubVolume: (v) => Math.round(v * 100) + '%',
  };

  let settings = { ...DEFAULTS };
  let apiKeyValue = '';

  const save = (k, v) => {
    settings[k] = v;
    chrome.storage.sync.set({ [k]: v });
  };

  function viVoices() {
    return speechSynthesis.getVoices().filter((v) => VI.test(v.lang));
  }

  function fillVoices() {
    const sel = $('voice');
    sel.textContent = '';
    const add = (value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      sel.appendChild(o);
    };

    add('', 'Microsoft Hoài My (Tự nhiên - Nữ)');
    add('ms-namminh', 'Microsoft Nam Minh (Tự nhiên - Nam)');

    viVoices().forEach((v) => {
      if (!/hoaimy|namminh/i.test(v.name)) {
        add(v.name, v.name);
      }
    });

    add('google', 'Google Dịch (Dự phòng)');
    sel.value = settings.voice;
    if (sel.value !== settings.voice) sel.value = '';
  }

  function updateApiPill() {
    const pill = $('apiPill');
    if (!pill) return;
    if (!settings.aiEnabled) {
      pill.textContent = 'Google Dịch (Mặc định)';
      pill.className = 'pill';
    } else if (apiKeyValue) {
      pill.textContent = 'AI API sẵn sàng';
      pill.className = 'pill ok';
    } else {
      pill.textContent = 'Thiếu API Key';
      pill.className = 'pill';
    }
  }

  function setApiStatus(msg, kind = '') {
    const el = $('apiStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'status-line' + (kind ? ' ' + kind : '');
  }

  function ensureModelOption(modelId, label) {
    const sel = $('aiModel');
    if (!sel || !modelId) return;
    const exists = Array.from(sel.options).some((o) => o.value === modelId);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = modelId;
      opt.textContent = label || modelId;
      sel.appendChild(opt);
    }
  }

  function populateModels(models) {
    const sel = $('aiModel');
    if (!sel || !Array.isArray(models) || !models.length) return;
    const prev = sel.value || settings.aiModel || CFG.DEFAULT_API_MODEL;
    sel.textContent = '';

    const defOpt = document.createElement('option');
    defOpt.value = 'default';
    defOpt.textContent = 'default (Model mặc định của Gateway)';
    sel.appendChild(defOpt);

    models.forEach((m) => {
      if (!m || !m.id || m.id === 'default') return;
      const opt = document.createElement('option');
      opt.value = m.id;
      const suffix = m.default ? ' ★ mặc định' : (m.alias_for ? ` → ${m.alias_for}` : '');
      opt.textContent = `${m.id}${suffix}`;
      sel.appendChild(opt);
    });

    ensureModelOption(prev);
    sel.value = prev;
  }

  function render() {
    ['autoStart', 'dubShorts', 'skipVietnamese', 'skipMusicVideo', 'smartFilter', 'showSubs', 'aiEnabled'].forEach((k) => {
      if ($(k)) $(k).checked = !!settings[k];
    });

    $('pitch').value = String(settings.pitch ?? 0);
    if ($('aiBaseUrl')) $('aiBaseUrl').value = settings.aiBaseUrl || CFG.DEFAULT_API_BASE_URL;
    if ($('aiApiKey')) $('aiApiKey').value = apiKeyValue;
    if ($('aiModel')) {
      ensureModelOption(settings.aiModel);
      $('aiModel').value = settings.aiModel || CFG.DEFAULT_API_MODEL;
    }

    for (const k of Object.keys(fmt)) {
      if ($(k) && $(k + 'Val')) {
        $(k).value = settings[k];
        $(k + 'Val').textContent = fmt[k](settings[k]);
      }
    }
    fillVoices();
    updateApiPill();
  }

  Promise.all([
    chrome.storage.sync.get(DEFAULTS),
    CFG.getApiKey(),
  ]).then(([s, key]) => {
    settings = { ...DEFAULTS, ...s };
    apiKeyValue = key || '';
    render();
  });

  speechSynthesis.addEventListener('voiceschanged', fillVoices);

  ['autoStart', 'dubShorts', 'skipVietnamese', 'skipMusicVideo', 'smartFilter', 'showSubs', 'aiEnabled'].forEach((k) => {
    if ($(k)) {
      $(k).addEventListener('change', (e) => {
        save(k, e.target.checked);
        if (k === 'aiEnabled') updateApiPill();
      });
    }
  });

  Object.keys(fmt).forEach((k) => {
    if ($(k)) {
      $(k).addEventListener('input', (e) => {
        const v = Number(e.target.value);
        $(k + 'Val').textContent = fmt[k](v);
        save(k, v);
      });
    }
  });

  $('voice').addEventListener('change', (e) => save('voice', e.target.value));
  $('pitch').addEventListener('change', (e) => save('pitch', Number(e.target.value)));
  $('aiModel').addEventListener('change', (e) => save('aiModel', e.target.value));

  $('toggleKeyVis').addEventListener('click', () => {
    const inp = $('aiApiKey');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  async function ensureHostPermissionFor(baseUrl) {
    const pattern = CFG.getOriginPattern(baseUrl);
    if (!pattern || !chrome.permissions) return true;
    try {
      const has = await chrome.permissions.contains({ origins: [pattern] });
      if (has) return true;
      return await chrome.permissions.request({ origins: [pattern] });
    } catch {
      return true;
    }
  }

  async function saveApiInputs() {
    const normalized = CFG.normalizeApiBaseUrl($('aiBaseUrl').value);
    const key = ($('aiApiKey').value || '').trim();
    const model = $('aiModel').value || CFG.DEFAULT_API_MODEL;

    $('aiBaseUrl').value = normalized;
    save('aiBaseUrl', normalized);
    save('aiModel', model);
    apiKeyValue = await CFG.setApiKey(key);
    updateApiPill();

    return { baseUrl: normalized, apiKey: apiKeyValue, model };
  }

  $('aiBaseUrl').addEventListener('blur', () => { saveApiInputs(); });
  $('aiApiKey').addEventListener('blur', () => { saveApiInputs(); });

  $('testApi').addEventListener('click', async () => {
    const btn = $('testApi');
    const cfg = await saveApiInputs();
    if (!cfg.apiKey) {
      setApiStatus('Hãy nhập API Key (Bearer Token từ /admin) trước khi kiểm tra.', 'err');
      return;
    }

    const granted = await ensureHostPermissionFor(cfg.baseUrl);
    if (!granted) {
      setApiStatus('Trình duyệt chưa cấp quyền truy cập tới domain API này.', 'err');
      return;
    }

    btn.disabled = true;
    setApiStatus('Đang kiểm tra kết nối tới AI Pool Gateway…');

    chrome.runtime.sendMessage({
      type: 'aiTest',
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
    }, (r) => {
      btn.disabled = false;
      if (chrome.runtime.lastError || !r || !r.ok) {
        const msg = (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
          (r && r.error) || 'Không thể kết nối API.';
        setApiStatus('Lỗi kết nối: ' + msg, 'err');
        return;
      }
      const res = r.result;
      if (res.models && res.models.length) {
        populateModels(res.models);
      }
      const poolNote = res.poolKey ? ` · Pool key: ${res.poolKey}` : '';
      const countNote = res.models && res.models.length ? ` · ${res.models.length} model` : '';
      setApiStatus(`Kết nối OK (${res.model}${poolNote}${countNote})`, 'ok');
    });
  });

  $('saveApiRetranslate').addEventListener('click', async () => {
    const cfg = await saveApiInputs();
    if (cfg.apiKey) {
      await ensureHostPermissionFor(cfg.baseUrl);
      if (!settings.aiEnabled) {
        save('aiEnabled', true);
        if ($('aiEnabled')) $('aiEnabled').checked = true;
        updateApiPill();
      }
    }
    setApiStatus('Đã lưu cấu hình. Đang dịch lại video hiện tại…');
    sendToTab({ type: 'retranslate' }, (r) => {
      if (r && r.ok) {
        setApiStatus('Đã gửi lệnh dịch lại video bằng cấu hình mới!', 'ok');
        query('status');
      } else {
        setApiStatus('Đã lưu cấu hình API.' + (r && r.error ? ` (${r.error})` : ''), 'ok');
      }
    });
  });

  // ---------- Nghe thử giọng ----------
  let testAudio = null;
  $('test').addEventListener('click', () => {
    const text = 'Xin chào, đây là giọng lồng tiếng Việt chuẩn cho video YouTube và YouTube Shorts của bạn.';
    const btn = $('test');
    btn.textContent = '⏳ Đang tải...';

    if (testAudio) {
      testAudio.pause();
      testAudio = null;
    }

    chrome.runtime.sendMessage({
      type: 'tts',
      text,
      voice: settings.voice,
      rate: settings.rate,
      pitch: settings.pitch,
    }, (r) => {
      btn.textContent = '▶ Nghe thử giọng';
      if (!r || !r.ok) {
        alert('Không phát được âm thanh: ' + ((r && r.error) || 'Lỗi kết nối'));
        return;
      }
      const a = new Audio('data:audio/mpeg;base64,' + r.result);
      a.playbackRate = 1.0;
      a.volume = settings.dubVolume;
      testAudio = a;
      a.play().catch(() => {});
    });
  });

  // ---------- Kết nối tab YouTube ----------
  function findActiveTab(callback) {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
      if (tabs && tabs.length && tabs[0].id) return callback(tabs[0]);
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs2) => {
        if (tabs2 && tabs2.length && tabs2[0].id) return callback(tabs2[0]);
        chrome.tabs.query({ active: true }, (tabs3) => {
          const yt = (tabs3 || []).find((t) => t.url && t.url.includes('youtube.com'));
          callback(yt || (tabs3 && tabs3[0]) || null);
        });
      });
    });
  }

  let activeTabId = null;

  function query(type) {
    findActiveTab((tab) => {
      if (!tab || !tab.id) {
        showStatus(null);
        return;
      }
      activeTabId = tab.id;
      chrome.tabs.sendMessage(activeTabId, { type }, (r) => {
        if (chrome.runtime.lastError) {
          showStatus(null);
          return;
        }
        showStatus(r);
      });
    });
  }

  function showStatus(r) {
    const btn = $('toggle');
    if (!r) {
      btn.disabled = false;
      btn.className = 'off';
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = 'Chưa kết nối tới video (F5 lại trang YouTube nếu vừa cài lại extension).';
      return;
    }
    if (!r.videoId) {
      btn.disabled = false;
      btn.className = 'off';
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = 'Mở một video YouTube hoặc YouTube Shorts để dùng.';
      return;
    }

    const modeTag = r.mode === 'shorts' ? '[Shorts] ' : '';
    btn.disabled = false;
    btn.className = r.active ? '' : 'off';

    if (r.active) {
      btn.textContent = 'Tắt lồng tiếng';
      const musicNote = r.inMusicWindow ? ' · ♪ Đang qua đoạn nhạc'
        : (r.musicRangesCount ? ` · lọc ${r.musicRangesCount} đoạn nhạc` : '');
      $('status').textContent = r.loading
        ? `${modeTag}Đang lấy phụ đề và dịch…`
        : `${modeTag}Đang lồng tiếng ${r.count} câu · ${r.voice}${musicNote}`;
    } else if (r.isVietnamese) {
      btn.textContent = 'Bật lồng tiếng thủ công';
      $('status').textContent = `${modeTag}Video gốc là tiếng Việt (Tự động bỏ qua).`;
    } else if (r.isMusicVideo) {
      btn.textContent = 'Ép lồng tiếng thủ công';
      $('status').textContent = `${modeTag}♪ Video âm nhạc (${r.musicReason || 'tự nhận diện'}) — Đã tự động bỏ qua.`;
    } else {
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = `${modeTag}Đang tắt.`;
    }

    if ($('aiBadge')) {
      $('aiBadge').style.display = r.custom ? '' : 'none';
    }
  }

  query('status');
  setInterval(() => query('status'), 1000);
  $('toggle').addEventListener('click', () => query('toggle'));

  // ---------- Kịch bản dán thủ công ----------
  const aiSay = (t) => { if ($('aiStatus')) $('aiStatus').textContent = t || ''; };

  function sendToTab(msg, cb) {
    findActiveTab((tab) => {
      if (!tab || !tab.id) { aiSay('Mở một video YouTube để dùng.'); return; }
      chrome.tabs.sendMessage(tab.id, msg, (r) => {
        if (chrome.runtime.lastError) { aiSay('Chưa kết nối tới video (F5 lại trang).'); return; }
        cb && cb(r);
      });
    });
  }

  if ($('getPrompt')) $('getPrompt').addEventListener('click', () => {
    aiSay('Đang lấy sub gốc…');
    sendToTab({ type: 'getPrompt' }, (r) => {
      if (!r || !r.orig) { aiSay('Video chưa có phụ đề để lấy (bật lồng tiếng 1 lần trước).'); return; }
      const full = r.prompt + '\n\n--- KỊCH BẢN GỐC (' + r.count + ' dòng) ---\n' + r.orig;
      navigator.clipboard.writeText(full).then(() => {
        aiSay('Đã copy prompt + ' + r.count + ' dòng sub gốc.');
      }).catch(() => aiSay('Không copy được, thử lại.'));
    });
  });

  if ($('useAi')) $('useAi').addEventListener('click', () => {
    const raw = $('aiScript') ? $('aiScript').value : '';
    if (!raw.trim()) { aiSay('Ô dán đang trống — hãy dán bản dịch AI vào.'); return; }
    aiSay('Đang ép vào đúng nhịp video…');
    sendToTab({ type: 'setCustom', raw }, (r) => {
      if (r && r.ok) {
        aiSay('Đang lồng bằng bản dán (' + r.count + ' dòng).');
        if ($('aiBadge')) $('aiBadge').style.display = '';
        query('status');
      } else aiSay('Lỗi: ' + ((r && r.error) || 'không rõ'));
    });
  });

  if ($('clearAi')) $('clearAi').addEventListener('click', () => {
    sendToTab({ type: 'clearCustom' }, (r) => {
      if (r && r.ok) {
        if ($('aiScript')) $('aiScript').value = '';
        if ($('aiBadge')) $('aiBadge').style.display = 'none';
        aiSay('Đã xóa bản dán. Bật lại để dùng bản dịch tự động.');
        query('status');
      } else aiSay('Lỗi: ' + ((r && r.error) || 'không rõ'));
    });
  });
})();
