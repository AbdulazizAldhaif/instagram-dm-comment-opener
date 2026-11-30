(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';
  const BADGE_TEXT = 'Open Comment ↗';

  let isEnabled = true;
  let observer = null;

  /**
   * يستخرج Media ID الرقمي + Shortcode من ig_cache_key
   */
  function decodeCacheKey(rawCacheKey) {
    if (!rawCacheKey) return null;
    try {
      const decodedParam = decodeURIComponent(rawCacheKey);
      const base64Part = decodedParam.split('.')[0].trim();
      if (!base64Part) return null;

      const mediaIdStr = atob(base64Part).trim();
      const numericIdMatch = mediaIdStr.match(/^(\d+)/);
      if (!numericIdMatch) return null;

      const mediaId = numericIdMatch[1];
      let id = BigInt(mediaId);
      if (id <= 0n) return null;

      let shortcode = '';
      while (id > 0n) {
        const remainder = Number(id % 64n);
        shortcode = ALPHABET[remainder] + shortcode;
        id = id / 64n;
      }
      return shortcode ? { mediaId, shortcode } : null;
    } catch {
      return null;
    }
  }

  function extractMediaInfoFromImg(img) {
    const src = img.currentSrc || img.getAttribute('src');
    if (!src || !src.includes('ig_cache_key=')) return null;
    try {
      const url = new URL(src, window.location.origin);
      const cacheKey = url.searchParams.get('ig_cache_key');
      return decodeCacheKey(cacheKey);
    } catch {
      return null;
    }
  }

  /**
   * يصعد للأعلى من الصورة ليصل لحاوية بطاقة التعليق الكاملة ويستخرج اسم المعلّق ونص التعليق بدقة
   */
  function extractCommentMetadata(img) {
    // نصعد 3 إلى 6 مستويات للوصول لبطاقة الرسالة كاملة (التي تضم الصورة + الاسم + نص التعليق)
    let card = img.parentElement;
    for (let i = 0; i < 6 && card && card.parentElement; i++) {
      const textLen = (card.innerText || '').trim().length;
      if (textLen > 12 && textLen < 1200) break;
      card = card.parentElement;
    }
    if (!card) return null;

    const html = card.innerHTML || '';
    const cidMatch = html.match(/\/c\/(\d{15,22})/) || html.match(/"comment_id"\s*:\s*"(\d{15,22})"/);
    const commentId = cidMatch ? cidMatch[1] : null;

    // استخراج الأسطر النصية الحقيقية وتجاهل نص البادج والأوقات
    const lines = (card.innerText || '')
      .split('\n')
      .map(l => l.trim())
      .filter(l =>
        l.length > 0 &&
        l !== BADGE_TEXT &&
        l !== 'Open Post ↗' &&
        !/^\d+[smhdw]$/.test(l) &&
        !/^(Seen|Sent|Delivered|Reply|React)$/i.test(l)
      );

    // غالباً السطر الأول أو الثاني هو اسم حساب صاحب التعليق (بدون مسافات)
    const authorIndex = lines.findIndex(l => /^[a-zA-Z0-9._]{2,30}$/.test(l));
    const author = authorIndex !== -1 ? lines[authorIndex] : (lines[0] || '');

    const commentLines = lines.filter((_, idx) => idx !== authorIndex);
    const snippet = (commentLines.join(' ') || '')
      .replace(/\.{3}|…/g, '')
      .trim()
      .slice(0, 80);

    return { commentId, author, snippet };
  }

  function isEligibleDmThumbnail(img) {
    if (!(img instanceof HTMLImageElement)) return false;
    if (img.hasAttribute(PROCESSED_ATTR)) return false;

    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src.includes('ig_cache_key=')) return false;

    const existingAnchor = img.closest('a[href]');
    if (existingAnchor) {
      const href = existingAnchor.getAttribute('href') || '';
      if (href && href !== '#' && !href.startsWith('javascript:')) {
        return false;
      }
    }

    const isDirectPage = window.location.pathname.startsWith('/direct');
    const isInMessageContainer = Boolean(
      img.closest('[role="gridcell"], [role="row"], [aria-label*="Direct" i], [aria-label*="Messages" i]')
    );
    return isDirectPage || isInMessageContainer;
  }

  function enhanceThumbnail(img) {
    if (!isEnabled) return;
    if (!isEligibleDmThumbnail(img)) return;

    const mediaInfo = extractMediaInfoFromImg(img);
    img.setAttribute(PROCESSED_ATTR, 'true');
    if (!mediaInfo) return;

    const basePostUrl = `https://www.instagram.com/p/${mediaInfo.shortcode}/`;
    const wrapper = img.parentElement;
    if (!wrapper) return;

    const computedPosition = window.getComputedStyle(wrapper).position;
    if (computedPosition === 'static') {
      wrapper.classList.add('ig-dm-opener-relative');
    }

    wrapper.classList.add('ig-dm-opener-target');
    wrapper.setAttribute('title', 'Open post & fetch full comment');
    wrapper.setAttribute('role', 'link');
    wrapper.setAttribute('tabindex', '0');

    if (!wrapper.querySelector('.ig-dm-opener-badge')) {
      const badge = document.createElement('span');
      badge.className = 'ig-dm-opener-badge';
      badge.textContent = BADGE_TEXT;
      badge.setAttribute('aria-hidden', 'true');
      wrapper.appendChild(badge);
    }

    const openPost = (event) => {
      if (!isEnabled) return;
      event.preventDefault();
      event.stopPropagation();

      const meta = extractCommentMetadata(img);
      let targetUrl = basePostUrl;

      if (meta && meta.commentId) {
        targetUrl = `${basePostUrl}c/${meta.commentId}/`;
      } else {
        const payload = encodeURIComponent(JSON.stringify({
          m: mediaInfo.mediaId,
          a: meta ? meta.author : '',
          s: meta ? meta.snippet : ''
        }));
        targetUrl = `${basePostUrl}#ig_dm_find=${payload}`;
      }

      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    };

    const handleKeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        openPost(event);
      }
    };

    wrapper._igDmOpenerHandlers = { openPost, handleKeydown };
    wrapper.addEventListener('click', openPost);
    wrapper.addEventListener('keydown', handleKeydown);
  }

  function getCsrfToken() {
    const match = document.cookie.match(/csrftoken=([^;]+)/);
    return match ? match[1] : '';
  }

  /**
   * يسحب التعليقات مباشرة من API إنستقرام الداخلي بدون الحاجة للتمرير اليدوي
   */
  async function fetchFullCommentViaApi(mediaId, author, snippet) {
    const cleanAuthor = (author || '').toLowerCase().replace(/^@/, '');
    const cleanSnippet = (snippet || '').toLowerCase();
    let maxId = '';
    let pagesChecked = 0;

    while (pagesChecked < 12) {
      pagesChecked++;
      const url = `/api/v1/media/${mediaId}/comments/?can_support_threading=true&permalink_enabled=false${maxId ? `&max_id=${encodeURIComponent(maxId)}` : ''}`;
      const res = await fetch(url, {
        credentials: 'include',
        headers: {
          'X-IG-App-ID': '936619743392459',
          'X-CSRFToken': getCsrfToken(),
          'X-Requested-With': 'XMLHttpRequest'
        }
      });
      if (!res.ok) break;
      const data = await res.json();
      const comments = data.comments || [];

      for (const c of comments) {
        const u = (c.user && c.user.username ? c.user.username : '').toLowerCase();
        const t = (c.text || '').toLowerCase();

        const authorMatches = cleanAuthor && u === cleanAuthor;
        const snippetMatches = cleanSnippet.length >= 4 && t.includes(cleanSnippet);

        if ((authorMatches && snippetMatches) || (authorMatches && !cleanSnippet) || snippetMatches) {
          return {
            username: c.user ? c.user.username : author,
            text: c.text,
            likes: c.comment_like_count || 0
          };
        }
      }

      if (!data.has_more_comments || !data.next_max_id) break;
      maxId = data.next_max_id;
    }
    return null;
  }

  function renderCommentCard(banner, username, fullText, likes) {
    banner.innerHTML = '';
    banner.style.maxWidth = '520px';
    banner.style.width = '92vw';
    banner.style.flexDirection = 'column';
    banner.style.alignItems = 'stretch';
    banner.style.gap = '8px';
    banner.style.padding = '14px 16px';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #2e2e32;padding-bottom:6px;';
    header.innerHTML = `<span style="color:#38bdf8;font-weight:700;">💬 @${username} <span style="color:#9ca3af;font-weight:400;font-size:12px;">(❤️ ${likes})</span></span>`;

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    closeBtn.style.cssText = 'background:none;border:none;color:#a1a1aa;cursor:pointer;font-size:16px;padding:0 4px;';
    closeBtn.onclick = () => banner.remove();
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'color:#f4f4f5;font-size:14px;line-height:1.55;max-height:220px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;user-select:text;';
    body.textContent = fullText;

    banner.appendChild(header);
    banner.appendChild(body);
  }

  async function handlePostPageCommentFetch() {
    const hash = window.location.hash || '';
    if (!hash.includes('ig_dm_find=')) return;

    let target = null;
    try {
      const raw = decodeURIComponent(hash.split('ig_dm_find=')[1].split('&')[0]);
      target = JSON.parse(raw);
    } catch {
      return;
    }
    if (!target || !target.m) return;

    const banner = document.createElement('div');
    banner.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:999999;background:#18181b;color:#fff;padding:10px 16px;border-radius:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;box-shadow:0 10px 30px rgba(0,0,0,.45);display:flex;align-items:center;gap:10px;border:1px solid #3f3f46;';
    banner.innerHTML = `<span>⏳ Fetching full comment${target.a ? ` by <strong>@${target.a}</strong>` : ''}...</span><button style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px;">✕</button>`;
    banner.querySelector('button').onclick = () => banner.remove();
    document.body.appendChild(banner);

    try {
      const found = await fetchFullCommentViaApi(target.m, target.a, target.s);
      if (found) {
        renderCommentCard(banner, found.username, found.text, found.likes);
      } else {
        banner.querySelector('span').textContent = '⚠️ Comment is deep in the thread or hidden by Instagram filters.';
        setTimeout(() => banner.remove(), 5000);
      }
    } catch {
      banner.querySelector('span').textContent = '⚠️ Could not fetch comment automatically.';
      setTimeout(() => banner.remove(), 4000);
    }
  }

  function cleanupAll() {
    document.querySelectorAll('.ig-dm-opener-badge').forEach((badge) => badge.remove());
    document.querySelectorAll('.ig-dm-opener-target').forEach((wrapper) => {
      wrapper.classList.remove('ig-dm-opener-target', 'ig-dm-opener-relative');
      wrapper.removeAttribute('title');
      wrapper.removeAttribute('role');
      wrapper.removeAttribute('tabindex');
      if (wrapper._igDmOpenerHandlers) {
        wrapper.removeEventListener('click', wrapper._igDmOpenerHandlers.openPost);
        wrapper.removeEventListener('keydown', wrapper._igDmOpenerHandlers.handleKeydown);
        delete wrapper._igDmOpenerHandlers;
      }
    });
    document.querySelectorAll(`[${PROCESSED_ATTR}]`).forEach((img) => {
      img.removeAttribute(PROCESSED_ATTR);
    });
  }

  function scanNode(root) {
    if (!isEnabled || !root || root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.tagName === 'IMG') {
      enhanceThumbnail(root);
      return;
    }
    const images = root.querySelectorAll(`img[src*="ig_cache_key="]:not([${PROCESSED_ATTR}])`);
    for (const img of images) {
      enhanceThumbnail(img);
    }
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      if (!isEnabled) return;
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const node of mutation.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              scanNode(node);
            }
          }
        } else if (
          mutation.type === 'attributes' &&
          mutation.attributeName === 'src' &&
          mutation.target instanceof HTMLImageElement
        ) {
          mutation.target.removeAttribute(PROCESSED_ATTR);
          enhanceThumbnail(mutation.target);
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src']
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function applyState(enabled) {
    isEnabled = enabled;
    if (isEnabled) {
      handlePostPageCommentFetch();
      scanNode(document.body);
      startObserver();
    } else {
      stopObserver();
      cleanupAll();
    }
  }

  chrome.storage.local.get({ [STORAGE_KEY]: true }, (result) => {
    applyState(Boolean(result[STORAGE_KEY]));
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[STORAGE_KEY]) {
      applyState(Boolean(changes[STORAGE_KEY].newValue));
    }
  });
})();
