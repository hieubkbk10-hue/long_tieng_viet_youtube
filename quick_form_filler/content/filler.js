(() => {
  if (window.__QFF_PRO_INIT__) {
    return;
  }
  window.__QFF_PRO_INIT__ = true;

  let faker = null;
  let lastContextTarget = null;
  let toastEl = null;
  let toastTimer = null;

  document.addEventListener('contextmenu', (e) => {
    lastContextTarget = e.target;
  }, true);

  async function ensureFaker() {
    if (faker) return faker;
    faker = await import(chrome.runtime.getURL('lib/faker-vn.js'));
    return faker;
  }

  function showToast(text, tone = 'success') {
    if (!toastEl || !document.documentElement.contains(toastEl)) {
      toastEl = document.createElement('div');
      toastEl.id = 'qff-pro-toast';
      Object.assign(toastEl.style, {
        position: 'fixed',
        right: '20px',
        bottom: '20px',
        zIndex: '2147483647',
        padding: '9px 15px',
        borderRadius: '9999px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif',
        fontSize: '13px',
        fontWeight: '700',
        boxShadow: '0 10px 20px rgba(15, 23, 42, 0.12), 0 3px 6px rgba(15, 23, 42, 0.06)',
        pointerEvents: 'none',
        transition: 'opacity 0.18s ease'
      });
      document.documentElement.appendChild(toastEl);
    }

    if (tone === 'warn') {
      toastEl.style.background = '#fef3c7';
      toastEl.style.color = '#78350f';
      toastEl.style.border = '1px solid #fcd34d';
    } else {
      toastEl.style.background = '#ecfdf5';
      toastEl.style.color = '#065f46';
      toastEl.style.border = '1px solid #a7f3d0';
    }

    toastEl.textContent = text;
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.opacity = '0';
    }, 2200);
  }

  function pulseField(el) {
    const prevOutline = el.style.outline;
    const prevOutlineOffset = el.style.outlineOffset;
    el.style.outline = '2px solid #2563eb';
    el.style.outlineOffset = '1px';
    setTimeout(() => {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOutlineOffset;
    }, 750);
  }

  function setNativeValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;

    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
  }

  function setNativeChecked(el, checked) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, checked);
    } else {
      el.checked = checked;
    }

    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
  }

  function isVisibleControl(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const t = (el.type || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(t)) return false;
    }
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getLabelText(el) {
    const parts = [];
    if (el.labels && el.labels.length) {
      for (const lbl of el.labels) {
        if (lbl.textContent) parts.push(lbl.textContent.trim());
      }
    }
    if (el.id) {
      const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit && explicit.textContent) parts.push(explicit.textContent.trim());
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent) {
      parts.push(parentLabel.textContent.trim());
    }
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      for (const refId of labelledBy.split(/\s+/)) {
        const node = document.getElementById(refId);
        if (node && node.textContent) parts.push(node.textContent.trim());
      }
    }
    // Check immediately preceding sibling label/span in common form layouts
    const prev = el.previousElementSibling;
    if (prev && ['LABEL', 'SPAN', 'P'].includes(prev.tagName) && prev.textContent.length <= 80) {
      parts.push(prev.textContent.trim());
    }
    return parts.join(' ');
  }

  function getDescriptor(el) {
    return {
      tagName: el.tagName.toLowerCase(),
      type: el.type || 'text',
      autocomplete: el.getAttribute('autocomplete') || '',
      name: el.name || '',
      id: el.id || '',
      placeholder: el.placeholder || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      labelText: getLabelText(el),
      inputMode: el.getAttribute('inputmode') || ''
    };
  }

  function getConstraints(el) {
    return {
      min: el.getAttribute('min') ?? undefined,
      max: el.getAttribute('max') ?? undefined,
      step: el.getAttribute('step') ?? undefined,
      maxLength: el.maxLength > 0 ? el.maxLength : undefined
    };
  }

  function pickValidSelectOption(selectEl) {
    const options = Array.from(selectEl.options || []);
    const placeholderRe = /^(--|—|chon|chọn|select|please select|vui long|vui lòng)/i;
    const valid = options.find((opt, idx) => {
      if (opt.disabled) return false;
      const val = (opt.value || '').trim();
      const txt = (opt.textContent || '').trim();
      if (!val && idx === 0) return false;
      if (placeholderRe.test(txt)) return false;
      return val.length > 0 || txt.length > 0;
    });
    return valid || options.find((opt) => !opt.disabled && opt.value !== '') || null;
  }

  function isConsentCheckbox(el) {
    const text = faker.removeVietnameseDiacritics(
      `${el.name || ''} ${el.id || ''} ${getLabelText(el)}`
    ).toLowerCase();
    return /(agree|accept|consent|terms|policy|privacy|dieu khoan|dong y|chinh sach|xac nhan)/.test(text);
  }

  function fillControl(el, profile, includeOptional = true) {
    const tag = el.tagName.toLowerCase();
    const type = (el.type || 'text').toLowerCase();

    if (tag === 'select') {
      const opt = pickValidSelectOption(el);
      if (!opt) return false;
      setNativeValue(el, opt.value);
      pulseField(el);
      return true;
    }

    if (type === 'checkbox') {
      if (el.required || isConsentCheckbox(el) || includeOptional) {
        setNativeChecked(el, true);
        pulseField(el);
        return true;
      }
      return false;
    }

    if (type === 'radio') {
      setNativeChecked(el, true);
      pulseField(el);
      return true;
    }

    const kind = faker.classifyFieldKind(getDescriptor(el));
    const value = faker.generateFieldValue(kind, profile, getConstraints(el));
    setNativeValue(el, value);
    pulseField(el);
    return true;
  }

  function collectFillableControls() {
    return Array.from(document.querySelectorAll('input, textarea, select')).filter(isVisibleControl);
  }

  async function fillForm({ locale = 'vi', includeOptional = true, submitAfter = false } = {}) {
    await ensureFaker();
    const controls = collectFillableControls();
    if (!controls.length) {
      showToast('Không tìm thấy trường nhập liệu trên trang', 'warn');
      return { ok: true, filledCount: 0 };
    }

    const profile = faker.generatePersonProfile(locale);
    const handledRadioGroups = new Set();
    let filledCount = 0;
    let primaryForm = null;

    for (const el of controls) {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'radio') {
        const groupKey = el.name || `__unnamed_${el.id}`;
        if (handledRadioGroups.has(groupKey)) continue;
        handledRadioGroups.add(groupKey);
      }

      if (!includeOptional && !el.required && type !== 'radio' && type !== 'checkbox') {
        // Still fill core inputs if no required fields exist; handled below
      }

      if (fillControl(el, profile, includeOptional)) {
        filledCount += 1;
        if (!primaryForm && el.form) primaryForm = el.form;
      }
    }

    const localeLabel = locale === 'en' ? 'Global EN' : 'Việt Nam';
    showToast(`Đã điền ${filledCount} trường · ${localeLabel}`);

    if (submitAfter && primaryForm) {
      setTimeout(() => {
        if (typeof primaryForm.requestSubmit === 'function') {
          primaryForm.requestSubmit();
        } else {
          const submitBtn = primaryForm.querySelector('button[type="submit"], input[type="submit"]');
          if (submitBtn) submitBtn.click();
        }
      }, 150);
    }

    return { ok: true, filledCount, locale };
  }

  async function fillSingleElement({ locale = 'vi' } = {}) {
    await ensureFaker();
    const candidate = [lastContextTarget, document.activeElement].find(
      (node) => node && ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) && isVisibleControl(node)
    );

    if (!candidate) {
      showToast('Hãy chuột phải trực tiếp vào ô nhập liệu', 'warn');
      return { ok: false, filledCount: 0 };
    }

    const profile = faker.generatePersonProfile(locale);
    fillControl(candidate, profile, true);
    showToast('Đã điền nhanh 1 trường');
    return { ok: true, filledCount: 1 };
  }

  function clearForm() {
    const controls = collectFillableControls();
    let clearedCount = 0;

    for (const el of controls) {
      const tag = el.tagName.toLowerCase();
      const type = (el.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        if (el.checked) {
          setNativeChecked(el, false);
          clearedCount += 1;
        }
      } else if (tag === 'select') {
        if (el.selectedIndex > 0) {
          setNativeValue(el, el.options[0]?.value ?? '');
          clearedCount += 1;
        }
      } else if (el.value !== '') {
        setNativeValue(el, '');
        clearedCount += 1;
      }
    }

    showToast(clearedCount > 0 ? `Đã xóa trắng ${clearedCount} trường` : 'Form đã trống');
    return { ok: true, clearedCount };
  }

  function togglePasswords() {
    const currentlyHidden = Array.from(document.querySelectorAll('input[type="password"]'));
    const previouslyRevealed = Array.from(document.querySelectorAll('input[data-qff-was-password="1"]'));

    if (currentlyHidden.length > 0) {
      for (const input of currentlyHidden) {
        input.setAttribute('data-qff-was-password', '1');
        input.type = 'text';
      }
      showToast(`Đã hiện ${currentlyHidden.length} ô mật khẩu`);
      return { ok: true, revealed: true, count: currentlyHidden.length };
    }

    if (previouslyRevealed.length > 0) {
      for (const input of previouslyRevealed) {
        input.type = 'password';
        input.removeAttribute('data-qff-was-password');
      }
      showToast(`Đã ẩn ${previouslyRevealed.length} ô mật khẩu`);
      return { ok: true, revealed: false, count: previouslyRevealed.length };
    }

    showToast('Không có ô mật khẩu nào trên trang', 'warn');
    return { ok: true, revealed: false, count: 0 };
  }

  function buildStableSelector(el, index) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const tag = el.tagName.toLowerCase();
    if (el.name) {
      const typePart = tag === 'input' && (el.type === 'radio' || el.type === 'checkbox') && el.value
        ? `[value="${CSS.escape(el.value)}"]`
        : '';
      return `${tag}[name="${CSS.escape(el.name)}"]${typePart}`;
    }
    return `__qff_idx:${index}`;
  }

  function captureSnapshot() {
    const controls = collectFillableControls();
    const fields = [];

    controls.forEach((el, index) => {
      const tag = el.tagName.toLowerCase();
      const type = (el.type || 'text').toLowerCase();
      const selector = buildStableSelector(el, index);

      if (type === 'checkbox' || type === 'radio') {
        fields.push({ selector, index, kind: type, checked: !!el.checked });
      } else if (tag === 'select' || el.value !== '') {
        fields.push({ selector, index, kind: tag === 'select' ? 'select' : 'value', value: el.value });
      }
    });

    return {
      ok: true,
      domain: window.location.host || 'local-page',
      fields,
      count: fields.length
    };
  }

  function applySnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.fields)) {
      return { ok: false, error: 'Mẫu form không hợp lệ.' };
    }
    const controls = collectFillableControls();
    let appliedCount = 0;

    for (const item of snapshot.fields) {
      let target = null;
      if (item.selector && !item.selector.startsWith('__qff_idx:')) {
        try {
          target = document.querySelector(item.selector);
        } catch {
          target = null;
        }
      }
      if (!target && Number.isInteger(item.index) && controls[item.index]) {
        target = controls[item.index];
      }
      if (!target || !isVisibleControl(target)) continue;

      if (item.kind === 'checkbox' || item.kind === 'radio') {
        setNativeChecked(target, !!item.checked);
      } else {
        setNativeValue(target, item.value ?? '');
      }
      pulseField(target);
      appliedCount += 1;
    }

    showToast(`Đã điền mẫu "${snapshot.name}" (${appliedCount} trường)`);
    return { ok: true, appliedCount };
  }

  function inspectPage() {
    const controls = collectFillableControls();
    const hiddenPasswords = document.querySelectorAll('input[type="password"]').length;
    const revealedPasswords = document.querySelectorAll('input[data-qff-was-password="1"]').length;
    return {
      ok: true,
      fieldCount: controls.length,
      passwordCount: hiddenPasswords + revealedPasswords,
      passwordsRevealed: hiddenPasswords === 0 && revealedPasswords > 0,
      domain: window.location.host || 'local-page'
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'QFF_PING') {
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'QFF_INSPECT_PAGE') {
      sendResponse(inspectPage());
      return;
    }
    if (msg.type === 'QFF_FILL_FORM') {
      fillForm(msg).then(sendResponse);
      return true;
    }
    if (msg.type === 'QFF_FILL_SINGLE') {
      fillSingleElement(msg).then(sendResponse);
      return true;
    }
    if (msg.type === 'QFF_CLEAR_FORM') {
      sendResponse(clearForm());
      return;
    }
    if (msg.type === 'QFF_TOGGLE_PASSWORDS') {
      sendResponse(togglePasswords());
      return;
    }
    if (msg.type === 'QFF_CAPTURE_SNAPSHOT') {
      sendResponse(captureSnapshot());
      return;
    }
    if (msg.type === 'QFF_APPLY_SNAPSHOT') {
      sendResponse(applySnapshot(msg.snapshot));
      return;
    }
  });
})();
