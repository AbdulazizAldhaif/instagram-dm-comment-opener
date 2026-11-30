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
      s.style.cssText = 'color:#38bdf8;font-weight:700;font-size:12px;margin-left:5px;';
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

  /**
   * يصعد من عنصر النص (-webkit-line-clamp) إلى الفقاعة الرمادية الخارجية
   */
  function getOuterBubble(spanEl) {
    let cur = spanEl;
    const targetText = (spanEl.innerText || '').trim();
    for (let i = 0; i < 5 && cur && cur.parentElement; i++) {
      const parentText = (cur.parentElement.innerText || '').trim();
      if (parentText !== targetText) break;
      const bg = getComputedStyle(cur).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        return cur;
      }
      cur = cur.parentElement;
    }
    return cur;
  }

  function scanDmPage() {
    if (!isEnabled || !location.pathname.startsWith('/direct')) return;

    const imgs = Array.from(document.querySelectorAll('img[src*="ig_cache_key="]')).filter(img => {
      const a = img.closest('a[href]');
      return !a || !a.getAttribute('href') || a.getAttribute('href') === '#';
    });

    updateBadge(imgs.length);

    // جمع بيانات كل صور البوستات الظاهرة في المحادثة مع إحداثياتها
    const mediaCards = imgs.map(img => ({
      img,
      info: decodeMediaId(img.currentSrc || img.src),
      rect: img.getBoundingClientRect()
    })).filter(m => m.info && m.rect.width > 40);

    // 1. تفعيل النقر على كل صورة بوست
    for (const m of mediaCards) {
      makeClickable(m.img.parentElement || m.img, () => `https://www.instagram.com/p/${m.info.code}/`, false);
    }

    // 2. استهداف فقاعات التعليق المقتبسة عبر سمة -webkit-line-clamp الحقيقية في إنستقرام
    const clampedSpans = Array.from(document.querySelectorAll('span[style*="-webkit-line-clamp"]'));
    for (const span of clampedSpans) {
      const rawTxt = (span.innerText || '').replace('↗', '').trim();
      if (rawTxt.length < 3) continue;

      const sRect = span.getBoundingClientRect();
      if (!sRect.width) continue;

      // البحث عن أقرب صورة بوست تقع فوق هذه الفقاعة مباشرة
      let matchedMedia = null;
      let bestGap = 200;
      for (const m of mediaCards) {
        const gapY = sRect.top - m.rect.bottom;
        const diffX = Math.abs(sRect.left - m.rect.left);
        if (gapY >= -15 && gapY <= bestGap && diffX < 140) {
          bestGap = gapY;
          matchedMedia = m;
        }
      }

      if (!matchedMedia) continue;

      const bubble = getOuterBubble(span);
      const getCommentUrl = () => {
        const clean = (span.innerText || '').replace('↗', '').trim();
        const firstSpace = clean.indexOf(' ');
        let author = '';
        let snippet = clean;
        if (firstSpace > 1 && firstSpace <= 30 && /^[a-zA-Z0-9._]+$/.test(clean.slice(0, firstSpace))) {
          author = clean.slice(0, firstSpace);
          snippet = clean.slice(firstSpace + 1);
        }
        snippet = snippet.replace(/\.{3}|…/g, '').trim().slice(0, 70);
        const payload = encodeURIComponent(JSON.stringify({ a: author, s: snippet }));
        return `https://www.instagram.com/p/${matchedMedia.info.code}/#ig_dm_hl=${payload}`;
      };

      // ربط الفقاعة الرمادية + تحديث رابط الصورة المرتبطة بها ليمررا بيانات التعليق معاً
      makeClickable(bubble, getCommentUrl, true);
      const imgTarget = matchedMedia.img.parentElement || matchedMedia.img;
      imgTarget.removeAttribute(BOUND_ATTR);
      makeClickable(imgTarget, getCommentUrl, false);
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
    toast.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:999999;background:#18181b;color:#f4f4f5;padding:10px 16px;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;border:1px solid #333;box-shadow:0 8px 24px rgba(0,0,0,.45);display:flex;align-items:center;gap:10px;';
    toast.innerHTML = `<span>🔍 جاري البحث عن تعليق <strong>${target.a ? '@' + target.a : target.s}</strong>...</span><button style="background:none;border:none;color:#a1a1aa;cursor:pointer;font-size:15px;">✕</button>`;
    toast.querySelector('button').onclick = () => toast.remove();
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
        toast.querySelector('span').innerHTML = `✅ تم تحديد تعليق <strong>${target.a ? '@' + target.a : ''}</strong>`;
        setTimeout(() => toast.remove(), 4500);
        history.replaceState(null, '', location.pathname + location.search);
      } else if (tries >= 16) {
        clearInterval(iv);
        toast.querySelector('span').innerHTML = `⚠️ تعليق <strong>${target.a ? '@' + target.a : ''}</strong> غير ظاهر بأول القائمة لكثرة التعليقات`;
        setTimeout(() => toast.remove(), 5500);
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
      setInterval(scanDmPage, 1200);
    }
  });
})();
