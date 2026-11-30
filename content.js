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

  /**
   * يبحث عن أول فقاعة نصية تلي الصورة المصغرة مباشرة في ترتيب الـ DOM
   */
  function findFollowingCommentBubble(img) {
    const threadContainer = img.closest('[role="grid"], [role="main"], section') || document.body;
    const allElements = Array.from(threadContainer.querySelectorAll('div, span'));
    const imgIndex = allElements.indexOf(img);
    if (imgIndex === -1) return null;

    // نفحص العناصر التي تأتي بعد الصورة مباشرة في شجرة DOM (ضمن نطاق 35 عنصراً)
    for (let i = imgIndex + 1; i < Math.min(imgIndex + 35, allElements.length); i++) {
      const el = allElements[i];
      if (el.contains(img) || img.contains(el)) continue;
      // إذا وصلنا لصورة رسالة أخرى نتوقف فوراً
      if (el.querySelector('img[src*="ig_cache_key="]')) break;

      const txt = (el.innerText || '').trim();
      if (
        txt.length >= 4 &&
        txt.length <= 450 &&
        !/^(Seen|Sent|Delivered|Reply|React|You sent)$/i.test(txt) &&
        !/^\d+[smhdw]$/.test(txt)
      ) {
        // نبحث عن الفقاعة الخارجية الملوّنة التي تحتوي هذا النص
        let bubble = el;
        while (bubble.parentElement && (bubble.parentElement.innerText || '').trim() === txt) {
          const bg = getComputedStyle(bubble).backgroundColor;
          if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') break;
          bubble = bubble.parentElement;
        }
        return bubble;
      }
    }
    return null;
  }

  function makeClickable(el, getUrl, isBubble = false) {
    if (!el || el.hasAttribute(BOUND_ATTR)) return;
    el.setAttribute(BOUND_ATTR, 'true');
    el.style.cursor = 'pointer';

    if (isBubble && !el.querySelector('.ig-dm-arrow')) {
      const s = document.createElement('span');
      s.className = 'ig-dm-arrow';
      s.textContent = ' ↗';
      s.style.cssText = 'color:#38bdf8;font-weight:700;font-size:12px;margin-left:4px;';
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

      const bubble = findFollowingCommentBubble(img);

      const buildUrl = () => {
        const currentBubble = bubble || findFollowingCommentBubble(img);
        const rawTxt = currentBubble ? (currentBubble.innerText || '').replace('↗', '').trim() : '';
        const lines = rawTxt.split('\n').map(l => l.trim()).filter(Boolean);
        let author = '';
        let snippet = '';

        if (lines.length >= 2) {
          author = lines[0];
          snippet = lines.slice(1).join(' ');
        } else if (lines.length === 1) {
          const parts = lines[0].split(/\s+/);
          if (parts[0] && /^[a-zA-Z0-9._]{2,30}$/.test(parts[0])) {
            author = parts[0];
            snippet = parts.slice(1).join(' ');
          } else {
            snippet = lines[0];
          }
        }

        snippet = snippet.replace(/\.{3}|…/g, '').trim().slice(0, 60);
        const base = `https://www.instagram.com/p/${info.code}/`;
        if (!author && !snippet) return base;
        return `${base}#ig_dm_hl=${encodeURIComponent(JSON.stringify({ a: author, s: snippet }))}`;
      };

      makeClickable(img.parentElement || img, buildUrl, false);
      if (bubble) makeClickable(bubble, buildUrl, true);
    }
  }

  /**
   * يكتشف التعليقات الفارغة (GIFs المخفية في إنستقرام ويب) ويضع عليها شارة توضيحية
   */
  function labelEmptyGifComments() {
    if (!isEnabled || !location.pathname.startsWith('/p/')) return;
    const commentItems = document.querySelectorAll('ul li');
    for (const li of commentItems) {
      if (li.hasAttribute('data-ig-gif-checked')) continue;
      const userLink = li.querySelector('a[href^="/"]');
      const replyBtn = Array.from(li.querySelectorAll('button, span')).find(el => el.textContent.trim() === 'Reply');
      if (!userLink || !replyBtn) continue;

      li.setAttribute('data-ig-gif-checked', 'true');
      const fullText = (li.innerText || '').trim();
      const username = (userLink.textContent || '').trim();

      // إذا كان التعليق لا يحتوي إلا على اسم المستخدم والوقت وعدد اللايكات بدون أي نص أو صورة ظاهرة
      const stripped = fullText
        .replace(username, '')
        .replace(/\d+[smhdw]/g, '')
        .replace(/[\d,]+\s*likes?/gi, '')
        .replace(/Reply|See translation/gi, '')
        .trim();

      const hasVisibleMedia = li.querySelector('img:not([alt*="profile picture" i])');
      if (stripped.length === 0 && !hasVisibleMedia) {
        const badge = document.createElement('span');
        badge.textContent = ' [GIF / Sticker — مخفي في نسخة الويب]';
        badge.style.cssText = 'display:inline-block;margin-top:4px;padding:2px 7px;border-radius:6px;background:rgba(255,255,255,0.08);color:#a1a1aa;font-size:11.5px;font-style:italic;';
        userLink.parentElement?.appendChild(badge);
      }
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
        toast.textContent = `⚠️ تعليق ${target.a ? '@' + target.a : ''} غير ظاهر بأول القائمة لكثرة التعليقات`;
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
      labelEmptyGifComments();
      setInterval(() => {
        scanDmPage();
        labelEmptyGifComments();
      }, 1500);
    }
  });
})();
