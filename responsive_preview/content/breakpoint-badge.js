(() => {
  const ROOT_ID = 'rp-breakpoint-badge-root';
  const POSITIONS = ['rp-pos-br', 'rp-pos-bl', 'rp-pos-tl', 'rp-pos-tr'];

  // Toggle OFF if already mounted
  const existing = document.getElementById(ROOT_ID);
  if (existing) {
    if (typeof window.__rpCleanupBadge === 'function') {
      window.__rpCleanupBadge();
    } else {
      existing.remove();
    }
    return { active: false };
  }

  function detectBp(width) {
    if (width >= 1536) return '2xl';
    if (width >= 1280) return 'xl';
    if (width >= 1024) return 'lg';
    if (width >= 768) return 'md';
    if (width >= 640) return 'sm';
    return 'xs';
  }

  let posIndex = 0;

  const root = document.createElement('div');
  root.id = ROOT_ID;
  root.className = POSITIONS[posIndex];
  root.title = 'Bấm để đổi góc màn hình · Alt+Shift+B để tắt';

  const dimEl = document.createElement('span');
  dimEl.className = 'rp-bp-dim';

  const pillEl = document.createElement('span');
  pillEl.className = 'rp-bp-pill';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'rp-bp-close';
  closeBtn.textContent = '×';
  closeBtn.title = 'Đóng nhãn Breakpoint';
  closeBtn.setAttribute('aria-label', 'Đóng nhãn Breakpoint');

  root.appendChild(dimEl);
  root.appendChild(pillEl);
  root.appendChild(closeBtn);

  function update() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const bp = detectBp(w);
    dimEl.textContent = `${w} × ${h} px`;
    pillEl.textContent = bp;
    pillEl.dataset.bp = bp;
  }

  function cleanup() {
    window.removeEventListener('resize', update);
    root.remove();
    delete window.__rpCleanupBadge;
  }

  root.addEventListener('click', (e) => {
    if (e.target === closeBtn) {
      e.stopPropagation();
      cleanup();
      return;
    }
    root.classList.remove(POSITIONS[posIndex]);
    posIndex = (posIndex + 1) % POSITIONS.length;
    root.classList.add(POSITIONS[posIndex]);
  });

  window.__rpCleanupBadge = cleanup;
  window.addEventListener('resize', update, { passive: true });
  document.documentElement.appendChild(root);
  update();

  return { active: true };
})();
