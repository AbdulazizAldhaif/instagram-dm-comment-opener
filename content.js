(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const BOUND_ATTR = 'data-ig-dm-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';

  let isEnabled = true;
  let lastClick = 0;

  function decodeMediaId(src) {
    if (!src || !src.includes('ig_cache_key=')) return null;
    try {
      const url = new URL(src, location.origin);
      const raw = url.searchParams.get('ig_cache_key');
      if (!raw) return null;
      const b64 = decodeURIComponent(raw).split('.')[0].trim();
      const mediaId = atob(b64).trim().match(/^(\d+)/)?.[1];
      if (!mediaId) return null;

      let id = BigInt(mediaId);
      let code = '';
      while (id > 0n) {
        code = ALPHABET[Number(id % 64n)] + code;
        id /= 64n;
      }
      return code ? { mediaId, code } : null;
    } catch {
      return null;
    }
  }

  function updateBadge(count) {
    try {
      chrome.runtime.sendMessage({
        type: 'UPDATE_BADGE',
        enabled: isEnabled,
        count
      });
    } catch {}
  }

  function makeClickable(el, getUrl, isBubble = false) {
    if (!el || el.hasAttribute(BOUND_ATTR)) return;
    el.setAttribute(BOUND_ATTR, 'true');
    el.style.cursor = 'pointer';

    if (isBubble && !el.querySelector('.ig-dm-arrow')) {
      const s = document.createElement('span');
      s.className = 'ig-dm-arrow';
      s.textContent = ' ↗';
      s.style.cssText = 'color:#38bdf8;font-weight:700;font-size:12px;';
      el.appendChild(s);
    }

    el.addEventListener('click', (e) => {
      if (!isEnabled) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const now = Date.now();
      if (now - lastClick < 800) return;
      lastClick = now;
      window.open(getUrl(), '_blank', 'noopener,noreferrer');
    }, true);
  }

  function scanDmPage() {
    if (!isEnabled) return;
    const isDirect = location.pathname.startsWith('/direct');
    const imgs = Array.from(document.querySelectorAll('img[src*="ig_cache_key="]')).filter(img => {
      const a = img.closest('a[href]');
      if (a && a.getAttribute('href') && a.getAttribute('href') !== '#') return false;
      return isDirect || img.closest('[role="row"], [role="gridcell"]');
    });

    updateBadge(imgs.length);

    for (const img of imgs) {
      const info = decodeMediaId(img.currentSrc || img.src);
      if (!info) continue;

      const imgRect = img.getBoundingClientRect();
      if (!imgRect.width) continue;

      // البحث عن فقاعة التعليق الرمادية الواقعة تحت هذه الصورة مباشرة في الإحداثيات
      let bubble = null;
      const allDivs = Array.from(document.querySelectorAll('div[dir="auto"], span[dir="auto"]'));
      for (const el of allDivs) {
        if (el.contains(img) || img.contains(el)) continue;
        const r = el.getBoundingClientRect();
        const gapY = r.top - imgRect.bottom;
        const diffX = Math.abs(r.left - imgRect.left);
        const txt = (el.innerText || '').trim();
        if (gapY >= -5 && gapY <= 130 && diffX < 100 && txt.length >= 3 && txt.length < 400) {
          bubble = el.closest('div[style*="border-radius"], div[class]') || el;
          break;
        }
      }

      const buildUrl = () => {
        const rawTxt = bubble ? (bubble.innerText || '').replace('↗', '').trim() : '';
        const parts = rawTxt.split(/\s+/);
        const author = parts[0] && /^[a-zA-Z0-9._]{2,30}$/.test(parts[0]) ? parts[0] : '';
        const snippet = (author ? parts.slice(1).join(' ') : rawTxt).replace(/\.{3}|…/g, '').trim().slice(0, 60);
        const base = `https://www.instagram.com/p/${info.code}/`;
        if (!author && !snippet) return base;
        return `${base}#ig_dm_hl=${encodeURIComponent(JSON.stringify({ a: author, s: snippet }))}`;
      };

      makeClickable(img.parentElement || img, buildUrl, false);
      if (bubble) makeClickable(bubble, buildUrl, true);
    }
  }

  function highlightOnPostPage() {
    const hash = location.hash || '';
    if (!hash.includes('ig_dm_hl=')) return;
    let target = null;
    try {
      target = JSON.parse(decodeURIComponent(hash.split('ig_dm_hl=')[1].split('&')[0]));
    } catch { return; }
    if (!target || (!target.a && !target.s)) return;

    const toast = document.createElement('div');
    toast.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:999999;background:#18181b;color:#fff;padding:10px 16px;border-radius:10px;font-family:sans-serif;font-size:13px;border:1px solid #333;box-shadow:0 8px 24px rgba(0,0,0,.45);';
    toast.textContent = `🔍 جاري البحث عن تعليق ${target.a ? '@' + target.a : target.s}...`;
    document.body.appendChild(toast);

    const aLow = (target.a || '').toLowerCase();
    const sLow = (target.s || '').toLowerCase().slice(0, 30);
    let tries = 0;

    const iv = setInterval(() => {
      tries++;
      const items = Array.from(document.querySelectorAll('ul li, div[role="button"]')).filter(e => e.closest('main, article'));
      const found = items.find(e => {
        const t = (e.textContent || '').toLowerCase();
        return (aLow && sLow) ? (t.includes(aLow) && t.includes(sLow)) : ((aLow && t.includes(aLow)) || (sLow && t.includes(sLow)));
      });

      if (found) {
        clearInterval(iv);
        const row = found.closest('li') || found.parentElement;
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.style.backgroundColor = 'rgba(142, 142, 147, 0.25)';
        row.style.boxShadow = 'inset 3px 0 0 #0095f6';
        row.style.borderRadius = '8px';
        toast.textContent = `✅ تم تحديد تعليق ${target.a ? '@' + target.a : ''}`;
        setTimeout(() => toast.remove(), 4000);
        history.replaceState(null, '', location.pathname + location.search);
      } else if (tries >= 15) {
        clearInterval(iv);
        toast.textContent = `⚠️ فتح البوست — تعليق ${target.a ? '@' + target.a : ''} غير ظاهر بأول القائمة لكثرة التعليقات`;
        setTimeout(() => toast.remove(), 5000);
        history.replaceState(null, '', location.pathname + location.search);
      }
    }, 500);
  }

  chrome.storage.local.get({ [STORAGE_KEY]: true }, (res) => {
    isEnabled = Boolean(res[STORAGE_KEY]);
    updateBadge(0);
    if (isEnabled) {
      highlightOnPostPage();
      scanDmPage();
      setInterval(scanDmPage, 1500);
    }
  });
})();
