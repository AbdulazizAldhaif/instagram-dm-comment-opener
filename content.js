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

  function makeClickable(el, getUrl) {
    if (!el || el.hasAttribute(BOUND_ATTR)) return;
    el.setAttribute(BOUND_ATTR, 'true');
    el.style.cursor = 'pointer';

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

  function getOuterBubble(spanEl) {
    let cur = spanEl;
    const targetText = (spanEl.innerText || '').trim();
    for (let i = 0; i < 6 && cur && cur.parentElement; i++) {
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

    const unlinkedImgs = Array.from(document.querySelectorAll('img[src*="ig_cache_key="]')).filter(img => {
      const a = img.closest('a[href]');
      return !a || !a.getAttribute('href') || a.getAttribute('href') === '#';
    });

    updateBadge(unlinkedImgs.length);

    const cards = unlinkedImgs.map(img => ({
      img,
      info: decodeMediaId(img.currentSrc || img.src),
      rect: img.getBoundingClientRect()
    })).filter(c => c.info && c.rect.width > 30);

    for (const c of cards) {
      let matchedSpan = null;
      let bestDist = 260;

      const spans = Array.from(document.querySelectorAll('span[style*="-webkit-line-clamp"]'));
      for (const sp of spans) {
        if (sp.closest('a[href]')) continue;
        const r = sp.getBoundingClientRect();
        if (!r.width) continue;

        const dy = r.top - c.rect.bottom;
        const dx = Math.abs(r.left - c.rect.left);
        if (dy >= -30 && dy <= bestDist && dx < 220) {
          bestDist = dy;
          matchedSpan = sp;
        }
      }

      const getUrl = () => {
        const base = `https://www.instagram.com/p/${c.info.code}/`;
        if (!matchedSpan) return base;
        const clean = (matchedSpan.innerText || '').trim();
        const spaceIdx = clean.indexOf(' ');
        let author = '';
        let snippet = clean;
        if (spaceIdx > 1 && spaceIdx <= 30 && /^[a-zA-Z0-9._]+$/.test(clean.slice(0, spaceIdx))) {
          author = clean.slice(0, spaceIdx);
          snippet = clean.slice(spaceIdx + 1);
        }
        snippet = snippet.replace(/\.{3}|…/g, '').trim().slice(0, 70);
        if (!author && !snippet) return base;
        return `${base}#ig_dm_hl=${encodeURIComponent(JSON.stringify({ m: c.info.mediaId, a: author, s: snippet }))}`;
      };

      makeClickable(c.img.parentElement || c.img, getUrl);
      if (matchedSpan) {
        const bubble = getOuterBubble(matchedSpan);
        makeClickable(bubble, getUrl);
      }
    }
  }

  function getCsrfToken() {
    return document.cookie.match(/csrftoken=([^;]+)/)?.[1] || '';
  }

  async function searchCommentPkDeep(mediaId, author, snippet) {
    const aLow = (author || '').toLowerCase().replace(/^@/, '');
    const sLow = (snippet || '').toLowerCase();
    if (!aLow && !sLow) return null;

    let cursor = '';
    for (let page = 0; page < 30; page++) {
      const endpoint = `/api/v1/media/${mediaId}/comments/?can_support_threading=true&permalink_enabled=false${cursor ? `&min_id=${encodeURIComponent(cursor)}` : ''}`;
      const res = await fetch(endpoint, {
        credentials: 'include',
        headers: {
          'X-IG-App-ID': '936619743392459',
          'X-CSRFToken': getCsrfToken(),
          'X-Requested-With': 'XMLHttpRequest'
        }
      });
      if (!res.ok) break;
      const data = await res.json();
      const list = data.comments || [];

      for (const c of list) {
        const u = (c.user?.username || '').toLowerCase();
        const t = (c.text || '').toLowerCase();
        if ((aLow && u === aLow) || (sLow.length >= 5 && t.includes(sLow))) {
          return String(c.pk || c.id);
        }
        if (Array.isArray(c.preview_child_comments)) {
          for (const r of c.preview_child_comments) {
            const ru = (r.user?.username || '').toLowerCase();
            const rt = (r.text || '').toLowerCase();
            if ((aLow && ru === aLow) || (sLow.length >= 5 && rt.includes(sLow))) {
              return String(r.pk || r.id);
            }
          }
        }
      }

      if (!data.next_min_id) break;
      cursor = data.next_min_id;
    }
    return null;
  }

  function applyHighlightStyle(row) {
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.style.transition = 'background-color 0.3s ease';
    row.style.backgroundColor = 'rgba(142, 142, 147, 0.22)';
    row.style.boxShadow = 'inset 3px 0 0 #0095f6';
    row.style.borderRadius = '8px';
    row.style.padding = '6px 8px';
  }

  async function highlightOnPostPage() {
    const hash = location.hash || '';
    const isPermLink = /\/c\/\d+\/?/.test(location.pathname);

    if (isPermLink) {
      let tries = 0;
      const iv = setInterval(() => {
        tries++;
        const firstComment = document.querySelector('main ul ul li, article ul ul li') || document.querySelectorAll('main ul li, article ul li')[1];
        if (firstComment) {
          clearInterval(iv);
          applyHighlightStyle(firstComment);
          if (hash.includes('ig_dm_hl=')) {
            history.replaceState(null, '', location.pathname + location.search);
          }
        } else if (tries >= 15) {
          clearInterval(iv);
        }
      }, 400);
      return;
    }

    if (!hash.includes('ig_dm_hl=')) return;
    let target = null;
    try {
      target = JSON.parse(decodeURIComponent(hash.split('ig_dm_hl=')[1].split('&')[0]));
    } catch { return; }
    if (!target || (!target.a && !target.s)) return;

    const toast = document.createElement('div');
    toast.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:999999;background:#18181b;color:#f4f4f5;padding:9px 15px;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:12.5px;border:1px solid #333;box-shadow:0 8px 24px rgba(0,0,0,.45);display:flex;align-items:center;gap:10px;';
    toast.innerHTML = `<span>🔍 جاري فتح تعليق <strong>${target.a ? '@' + target.a : ''}</strong>...</span>`;
    document.body.appendChild(toast);

    const aLow = (target.a || '').toLowerCase();
    const sLow = (target.s || '').toLowerCase().slice(0, 30);

    const items = Array.from(document.querySelectorAll('ul li, div[role="button"]')).filter(e => e.closest('main, article'));
    const immediate = items.find(e => {
      const t = (e.textContent || '').toLowerCase();
      return (aLow && sLow) ? (t.includes(aLow) && t.includes(sLow)) : ((aLow && t.includes(aLow)) || (sLow && t.includes(sLow)));
    });

    if (immediate) {
      applyHighlightStyle(immediate.closest('li') || immediate.parentElement);
      toast.remove();
      history.replaceState(null, '', location.pathname + location.search);
      return;
    }

    if (target.m) {
      try {
        const pk = await searchCommentPkDeep(target.m, target.a, target.s);
        if (pk) {
          toast.remove();
          const basePath = location.pathname.replace(/\/$/, '');
          location.replace(`${basePath}/c/${pk}/#ig_dm_hl=${encodeURIComponent(JSON.stringify({ a: target.a, s: target.s }))}`);
          return;
        }
      } catch {}
    }

    toast.textContent = `⚠️ تعليق ${target.a ? '@' + target.a : ''} غير متاح في واجهة الويب`;
    setTimeout(() => toast.remove(), 4000);
    history.replaceState(null, '', location.pathname + location.search);
  }

  /**
   * يستخرج سياق البوست (الكابشن + وصف الصورة alt) لإرساله مع التعليق للترجمة الذكية
   */
  function getPostContext() {
    const root = document.querySelector('main, article') || document.body;
    const firstCaptionEl = root.querySelector('h1, ul li:first-child span[dir="auto"]');
    const postCaption = firstCaptionEl ? (firstCaptionEl.innerText || '').trim().slice(0, 600) : '';

    const mediaImg = Array.from(root.querySelectorAll('img[alt]')).find(img => {
      const alt = img.getAttribute('alt') || '';
      return alt.length > 15 && !alt.toLowerCase().includes('profile picture');
    });
    const imageAlt = mediaImg ? mediaImg.getAttribute('alt') : '';

    return { postCaption, imageAlt };
  }

  /**
   * يضيف زر "✨ ترجم بالسياق" بجانب زر Reply تحت كل تعليق في صفحة البوست
   */
  function injectContextTranslateButtons() {
    if (!isEnabled || !location.pathname.startsWith('/p/')) return;

    const replyButtons = Array.from(document.querySelectorAll('button, span')).filter(
      el => el.children.length === 0 && el.textContent.trim() === 'Reply'
    );

    for (const replyEl of replyButtons) {
      const actionBar = replyEl.parentElement;
      if (!actionBar || actionBar.querySelector('.ig-ctx-translate-btn')) continue;

      const commentLi = replyEl.closest('li');
      if (!commentLi) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ig-ctx-translate-btn';
      btn.textContent = '✨ ترجم بالسياق';

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        // إزالة الصندوق القديم إذا ضغط المستخدم مرة ثانية (Toggle)
        const existingBox = commentLi.querySelector('.ig-ctx-translation-box');
        if (existingBox) {
          existingBox.remove();
          return;
        }

        // استخراج نص التعليق الفعلي بدون اسم المستخدم وأزرار التفاعل
        const userLink = commentLi.querySelector('a[href^="/"]');
        const username = userLink ? userLink.textContent.trim() : '';
        const textSpans = Array.from(commentLi.querySelectorAll('span[dir="auto"]'))
          .map(s => s.innerText.trim())
          .filter(t =>
            t.length > 1 &&
            t !== username &&
            t !== 'Reply' &&
            t !== 'See translation' &&
            !t.startsWith('✨') &&
            !/^\d+[smhdw]$/.test(t) &&
            !/^[\d,]+\s*likes?$/i.test(t)
          );

        const commentText = textSpans[0] || '';
        if (!commentText) return;

        btn.disabled = true;
        const origLabel = btn.textContent;
        btn.textContent = '⏳ جاري الفهم والترجمة...';

        const { postCaption, imageAlt } = getPostContext();

        chrome.runtime.sendMessage(
          {
            type: 'TRANSLATE_COMMENT_CONTEXT',
            payload: { commentText, postCaption, imageAlt }
          },
          (response) => {
            btn.disabled = false;
            btn.textContent = origLabel;

            const box = document.createElement('div');
            box.className = 'ig-ctx-translation-box';

            if (response && response.ok && response.data) {
              const { translation, context } = response.data;
              box.innerHTML = `
                <div class="ig-ctx-trans-main">${translation || ''}</div>
                ${context ? `<div class="ig-ctx-trans-note">💡 <strong>السياق:</strong> ${context}</div>` : ''}
              `;
            } else if (response && response.error === 'NO_API_KEY') {
              box.innerHTML = `<div class="ig-ctx-trans-main">🔑 أضف مفتاح Gemini API المجاني من أيقونة الإضافة بالأعلى لتفعيل الترجمة السياقية وشرح النكت.</div>`;
            } else {
              box.innerHTML = `<div class="ig-ctx-trans-main">⚠️ تعذرت الترجمة حالياً: ${response?.error || 'تأكد من صحة مفتاح API'}</div>`;
            }

            actionBar.insertAdjacentElement('afterend', box);
          }
        );
      });

      actionBar.appendChild(btn);
    }
  }

  chrome.storage.local.get({ [STORAGE_KEY]: true }, (res) => {
    isEnabled = Boolean(res[STORAGE_KEY]);
    updateBadge(0);
    if (isEnabled) {
      highlightOnPostPage();
      scanDmPage();
      injectContextTranslateButtons();
      setInterval(() => {
        scanDmPage();
        injectContextTranslateButtons();
      }, 1200);
    }
  });
})();
