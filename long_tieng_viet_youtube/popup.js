(() => {
  'use strict';

  const CFG = window.LTVConfig;
  const DEFAULTS = CFG.DEFAULTS;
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

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    document.querySelectorAll('.pane').forEach((p) => {
      p.classList.toggle('active', p.id === 'pane-' + tabName);
    });
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  function updateApiPills() {
    const text = !settings.aiEnabled
      ? 'Miễn phí'
      : apiKeyValue
        ? 'AI sẵn sàng'
        : 'Thiếu Key';
    const cls = !settings.aiEnabled
      ? 'pill ok'
      : apiKeyValue
        ? 'pill ok'
        : 'pill warn';
    ['apiPill', 'apiPillAdv'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.textContent = text;
      el.className = cls;
    });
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
    defOpt.textContent = 'default (Tự động)';
    sel.appendChild(defOpt);

    models.forEach((m) => {
      if (!m || !m.id || m.id === 'default') return;
      const opt = document.createElement('option');
      opt.value = m.id;
      const suffix = m.default ? ' ★' : (m.alias_for ? ` → ${m.alias_for}` : '');
      opt.textContent = `${m.id}${suffix}`;
      sel.appendChild(opt);
    });

    ensureModelOption(prev);
    sel.value = prev;
  }

  function renderSegmented() {
    const engine = settings.aiEnabled ? 'ai' : 'google';
    document.querySelectorAll('#engineSeg .seg-btn').forEach((b) => {
      const on = b.dataset.engine === engine;
      b.classList.toggle('active', on);
      b.classList.toggle('accent', on);
    });

    const voice = (settings.voice === 'ms-namminh' || settings.voice === 'google') ? settings.voice : '';
    document.querySelectorAll('#voiceSeg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.voice === voice);
    });

    const pitch = String(settings.pitch ?? 0);
    document.querySelectorAll('#pitchSeg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.pitch === pitch);
    });
  }

  function render() {
    ['autoStart', 'dubShorts', 'skipVietnamese', 'skipMusicVideo', 'smartFilter', 'showSubs'].forEach((k) => {
      if ($(k)) $(k).checked = !!settings[k];
    });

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

    renderSegmented();
    updateApiPills();
  }

  Promise.all([
    chrome.storage.sync.get(DEFAULTS),
    CFG.getApiKey(),
  ]).then(([s, key]) => {
    settings = { ...DEFAULTS, ...s };
    apiKeyValue = key || '';
    render();
  });

  // Segmented listeners
  document.querySelectorAll('#engineSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const useAi = btn.dataset.engine === 'ai';
      save('aiEnabled', useAi);
      renderSegmented();
      updateApiPills();
      if (useAi && !apiKeyValue) {
        switchTab('adv');
        setApiStatus('Dán API Key bên dưới để dùng AI API (hoặc chuyển lại Google Dịch).', 'err');
      } else {
        sendToTab({ type: 'retranslate' }, () => query('status'), true);
      }
    });
  });

  document.querySelectorAll('#voiceSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      save('voice', btn.dataset.voice || '');
      renderSegmented();
    });
  });

  document.querySelectorAll('#pitchSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      save('pitch', Number(btn.dataset.pitch || 0));
      renderSegmented();
    });
  });

  ['autoStart', 'dubShorts', 'skipVietnamese', 'skipMusicVideo', 'smartFilter', 'showSubs'].forEach((k) => {
    if ($(k)) {
      $(k).addEventListener('change', (e) => save(k, e.target.checked));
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
    updateApiPills();

    return { baseUrl: normalized, apiKey: apiKeyValue, model };
  }

  $('aiBaseUrl').addEventListener('blur', () => { saveApiInputs(); });
  $('aiApiKey').addEventListener('blur', () => { saveApiInputs(); });

  $('testApi').addEventListener('click', async () => {
    const btn = $('testApi');
    const cfg = await saveApiInputs();
    if (!cfg.apiKey) {
      setApiStatus('Hãy nhập API Key trước khi kiểm tra.', 'err');
      return;
    }

    const granted = await ensureHostPermissionFor(cfg.baseUrl);
    if (!granted) {
      setApiStatus('Trình duyệt chưa cấp quyền truy cập domain API này.', 'err');
      return;
    }

    btn.disabled = true;
    setApiStatus('Đang kiểm tra kết nối…');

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
        setApiStatus('Lỗi: ' + msg, 'err');
        return;
      }
      const res = r.result;
      if (res.models && res.models.length) {
        populateModels(res.models);
      }
      const poolNote = res.poolKey ? ` · ${res.poolKey}` : '';
      setApiStatus(`Kết nối OK (${res.model}${poolNote})`, 'ok');
    });
  });

  $('saveApiRetranslate').addEventListener('click', async () => {
    const cfg = await saveApiInputs();
    if (cfg.apiKey) {
      await ensureHostPermissionFor(cfg.baseUrl);
      save('aiEnabled', true);
      renderSegmented();
      updateApiPills();
    }
    setApiStatus('Đã lưu. Đang dịch lại video…');
    sendToTab({ type: 'retranslate' }, (r) => {
      if (r && r.ok) {
        setApiStatus('Đã dịch lại bằng cấu hình mới!', 'ok');
        query('status');
      } else {
        setApiStatus('Đã lưu cấu hình.' + (r && r.error ? ` (${r.error})` : ''), 'ok');
      }
    }, true);
  });

  // ---------- Nghe thử giọng ----------
  let testAudio = null;
  $('test').addEventListener('click', () => {
    const text = 'Xin chào, đây là giọng lồng tiếng Việt cho YouTube và YouTube Shorts.';
    const btn = $('test');
    btn.textContent = '⏳ Đang tải…';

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
      btn.textContent = '▶ Nghe thử';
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

  function query(type) {
    findActiveTab((tab) => {
      if (!tab || !tab.id) {
        showStatus(null);
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type }, (r) => {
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
      btn.className = 'off';
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = 'Chưa kết nối tới YouTube (F5 lại trang sau khi reload extension).';
      return;
    }
    if (!r.videoId) {
      btn.className = 'off';
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = 'Mở một video YouTube hoặc YouTube Shorts để dùng.';
      return;
    }

    const modeTag = r.mode === 'shorts' ? '[Shorts] ' : '';
    btn.className = r.active ? '' : 'off';

    if (r.active) {
      btn.textContent = r.audioBlocked ? '🔊 Mở khóa âm thanh' : 'Tắt lồng tiếng';
      const musicNote = r.inMusicWindow ? ' · ♪ Nhạc'
        : (r.musicRangesCount ? ` · lọc ${r.musicRangesCount} đoạn nhạc` : '');
      const extraNote = r.audioBlocked ? ' · 🔇 Bấm vào video để mở tiếng'
        : r.videoPaused ? ' · đang tạm dừng'
        : '';
      $('status').textContent = r.loading
        ? `${modeTag}Đang tải phụ đề & dịch…`
        : `${modeTag}${r.count} câu · ${r.voice}${musicNote}${extraNote}`;
    } else if (r.isVietnamese) {
      btn.textContent = 'Bật thủ công';
      $('status').textContent = `${modeTag}Video gốc tiếng Việt (tự bỏ qua).`;
    } else if (r.isMusicVideo) {
      btn.textContent = 'Ép lồng tiếng';
      $('status').textContent = `${modeTag}♪ Video âm nhạc (${r.musicReason || 'tự nhận diện'}).`;
    } else {
      btn.textContent = 'Bật lồng tiếng video này';
      $('status').textContent = `${modeTag}Đang tắt.`;
    }

    if ($('aiBadge')) {
      $('aiBadge').style.display = r.custom ? '' : 'none';
    }
  }

  query('status');
  setInterval(() => query('status'), 1200);
  $('toggle').addEventListener('click', () => query('toggle'));
  $('retranslateQuick').addEventListener('click', () => {
    $('status').textContent = 'Đang xóa cache & dịch lại…';
    sendToTab({ type: 'retranslate' }, () => query('status'), true);
  });

  // ---------- Kịch bản dán thủ công ----------
  const aiSay = (t) => { if ($('aiStatus')) $('aiStatus').textContent = t || ''; };

  function sendToTab(msg, cb, silent) {
    findActiveTab((tab) => {
      if (!tab || !tab.id) { if (!silent) aiSay('Mở một video YouTube để dùng.'); return; }
      chrome.tabs.sendMessage(tab.id, msg, (r) => {
        if (chrome.runtime.lastError) { if (!silent) aiSay('Chưa kết nối tới video (F5 lại trang).'); return; }
        cb && cb(r);
      });
    });
  }

  if ($('getPrompt')) $('getPrompt').addEventListener('click', () => {
    aiSay('Đang lấy sub gốc…');
    sendToTab({ type: 'getPrompt' }, (r) => {
      if (!r || !r.orig) { aiSay('Video chưa có phụ đề (bật lồng tiếng 1 lần trước).'); return; }
      const full = r.prompt + '\n\n--- KỊCH BẢN GỐC (' + r.count + ' dòng) ---\n' + r.orig;
      navigator.clipboard.writeText(full).then(() => {
        aiSay('Đã copy prompt + ' + r.count + ' dòng sub gốc.');
      }).catch(() => aiSay('Không copy được, thử lại.'));
    });
  });

  if ($('useAi')) $('useAi').addEventListener('click', () => {
    const raw = $('aiScript') ? $('aiScript').value : '';
    if (!raw.trim()) { aiSay('Ô dán đang trống.'); return; }
    aiSay('Đang áp dụng…');
    sendToTab({ type: 'setCustom', raw }, (r) => {
      if (r && r.ok) {
        aiSay('Đang dùng bản dán (' + r.count + ' dòng).');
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
        aiSay('Đã xóa bản dán.');
        query('status');
      } else aiSay('Lỗi: ' + ((r && r.error) || 'không rõ'));
    });
  });
})();
