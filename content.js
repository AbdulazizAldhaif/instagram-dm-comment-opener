(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';
  const BADGE_TEXT = 'Open Comment ↗';

  let isEnabled = true;
  let observer = null;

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
   * يصعد لصف الرسالة الكامل في DM لاستخراج اسم المعلق ومقتطف التعليق بدقة
   */
  function extractCommentMetadata(img) {
    const container =
      img.closest('[role="row"]') ||
      img.closest('[role="gridcell"]') ||
      img.parentElement?.parentElement?.parentElement?.parentElement;

    if (!container) return { commentId: null, author: '', snippet: '' };

    const html = container.innerHTML || '';
    const cidMatch =
      html.match(/\/c\/(\d{15,22})/) ||
      html.match(/"comment_id"\s*:\s*"(\d{15,22})"/);
    const commentId = cidMatch ? cidMatch[1] : null;

    // جمع كل العقد النصية داخل صف الرسالة
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) {
      const t = node.nodeValue.trim();
      if (
        t.length >= 2 &&
        t !== BADGE_TEXT &&
        t !== 'Open Post ↗' &&
        !/^\d+[smhdw]$/.test(t) &&
        !/^(Seen|Sent|Delivered|Reply|React|You sent|sent a comment|Comment)$/i.test(t) &&
        !/^sent a comment/i.test(t)
      ) {
        texts.push(t);
      }
    }

    const unique = [...new Set(texts)];
    // البحث عن اسم المستخدم (يحتوي أحرف/أرقام/نقاط/شرطة سفلية بدون مسافات)
    const author = unique.find(t => /^[a-zA-Z0-9._]{2,30}$/.test(t)) || '';
    // أطول نص غالباً هو نص التعليق نفسه
    const commentCandidates = unique
      .filter(t => t !== author && !t.includes('sent a comment'))
      .sort((a, b) => b.length - a.length);

    const snippet = (commentCandidates[0] || '')
      .replace(/\.{3}|…/g, '')
      .trim()
      .slice(0, 70);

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

      if (meta.commentId) {
        targetUrl = `${basePostUrl}c/${meta.commentId}/`;
      } else {
        const payload = encodeURIComponent(JSON.stringify({
          m: mediaInfo.mediaId,
          a: meta.author,
          s: meta.snippet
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
   * يبحث في التعليقات الرئيسية والردود (child_comments) عبر API إنستقرام الداخلي
   */
  async function fetchFullCommentViaApi(mediaId, author, snippet) {
    const cleanAuthor = (author || '').toLowerCase().replace(/^@/, '');
    const cleanSnippet = (snippet || '').toLowerCase();
    if (!cleanAuthor && !cleanSnippet) return null;

    let maxId = '';
    let pagesChecked = 0;

    while (pagesChecked < 25) {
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

      // دمج التعليقات الرئيسية مع أي ردود ظاهرة معها
      const allItems = [];
      for (const c of comments) {
        allItems.push(c);
        if (Array.isArray(c.preview_child_comments)) {
          allItems.push(...c.preview_child_comments);
        }
      }

      for (const c of allItems) {
        const u = (c.user && c.user.username ? c.user.username : '').toLowerCase();
        const t = (c.text || '').toLowerCase();

        const authorMatches = cleanAuthor && u === cleanAuthor;
        const snippetMatches = cleanSnippet.length >= 3 && t.includes(cleanSnippet);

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
    banner.style.maxWidth = '540px';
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
    body.style.cssText = 'color:#f4f4f5;font-size:14px;line-height:1.55;max-height:240px;overflow-y:auto;white-space:pre-wrap;word-break:break-word;user-select:text;';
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
    banner.innerHTML = `<span>⏳ Searching comment${target.a ? ` by <strong>@${target.a}</strong>` : ''}...</span><button style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px;">✕</button>`;
    banner.querySelector('button').onclick = () => banner.remove();
    document.body.appendChild(banner);

    try {
      const found = await fetchFullCommentViaApi(target.m, target.a, target.s);
      if (found) {
        renderCommentCard(banner, found.username, found.text, found.likes);
      } else {
        banner.querySelector('span').textContent = `⚠️ Could not locate comment (${target.a || target.s || 'no metadata captured'}).`;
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
