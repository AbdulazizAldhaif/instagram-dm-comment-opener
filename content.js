(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';
  const BADGE_TEXT = 'Open Comment ↗';

  let isEnabled = true;
  let observer = null;
  const interceptedComments = new Map();

  // استقبال أرقام التعليقات التي يلتقطها interceptor.js من محادثات الـ DM
  window.addEventListener('IG_DM_COMMENT_MAP_UPDATED', (e) => {
    if (e.detail && e.detail.key && e.detail.commentId) {
      interceptedComments.set(e.detail.key, e.detail.commentId);
    }
  });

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

  function extractCommentMetadata(img, mediaId) {
    const container =
      img.closest('[role="row"]') ||
      img.closest('[role="gridcell"]') ||
      img.parentElement?.parentElement?.parentElement?.parentElement;

    let commentId = null;
    let author = '';
    let snippet = '';

    if (container) {
      const html = container.innerHTML || '';
      const cidMatch =
        html.match(/\/c\/(\d{15,22})/) ||
        html.match(/"comment_id"\s*:\s*"(\d{15,22})"/);
      if (cidMatch) commentId = cidMatch[1];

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
      author = unique.find(t => /^[a-zA-Z0-9._]{2,30}$/.test(t)) || '';
      const commentCandidates = unique
        .filter(t => t !== author && !t.includes('sent a comment'))
        .sort((a, b) => b.length - a.length);

      snippet = (commentCandidates[0] || '')
        .replace(/\.{3}|…/g, '')
        .trim()
        .slice(0, 70);
    }

    // التحقق من الخريطة الملتقطة مباشرة من Instagram Direct API
    if (!commentId) {
      const cleanAuthor = author.toLowerCase();
      const cleanSnippet = snippet.slice(0, 20).toLowerCase();
      commentId =
        interceptedComments.get(`ma:${mediaId}:${cleanAuthor}`) ||
        interceptedComments.get(`at:${cleanAuthor}:${cleanSnippet}`) ||
        interceptedComments.get(`m:${mediaId}`) ||
        null;
    }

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
    wrapper.setAttribute('title', 'Open post & jump to comment');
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

      const meta = extractCommentMetadata(img, mediaInfo.mediaId);
      const payload = encodeURIComponent(JSON.stringify({
        m: mediaInfo.mediaId,
        a: meta.author,
        s: meta.snippet
      }));

      // إذا التقطنا رقم التعليق من الـ DM، نفتح رابط التعليق الرسمي مباشرة!
      const targetUrl = meta.commentId
        ? `${basePostUrl}c/${meta.commentId}/#ig_dm_highlight=${payload}`
        : `${basePostUrl}#ig_dm_find=${payload}`;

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

  async function findCommentPkViaApi(mediaId, author, snippet) {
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
            pk: String(c.pk || c.id),
            username: c.user ? c.user.username : author,
            text: c.text
          };
        }
      }

      if (!data.has_more_comments || !data.next_max_id) break;
      maxId = data.next_max_id;
    }
    return null;
  }

  function highlightNativeCommentRow(author, snippet) {
    const cleanAuthor = (author || '').toLowerCase().replace(/^@/, '');
    const cleanSnippet = (snippet || '').toLowerCase().slice(0, 35);
    let attempts = 0;

    const timer = setInterval(() => {
      attempts++;
      const rows = Array.from(document.querySelectorAll('ul li, div[role="button"]')).filter(el =>
        el.closest('main, article, section')
      );

      const match = rows.find(el => {
        const txt = (el.textContent || '').toLowerCase();
        if (cleanAuthor && cleanSnippet) {
          return txt.includes(cleanAuthor) && txt.includes(cleanSnippet);
        }
        return (cleanAuthor && txt.includes(cleanAuthor)) || (cleanSnippet && txt.includes(cleanSnippet));
      });

      if (match) {
        clearInterval(timer);
        const targetRow = match.closest('li') || match.parentElement;
        if (targetRow) {
          targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
          targetRow.style.transition = 'background-color 0.35s ease, box-shadow 0.35s ease';
          targetRow.style.backgroundColor = 'rgba(142, 142, 147, 0.22)';
          targetRow.style.boxShadow = 'inset 3px 0 0 #0095f6';
          targetRow.style.borderRadius = '8px';
          targetRow.style.padding = '6px 8px';
        }
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } else if (attempts >= 25) {
        clearInterval(timer);
      }
    }, 400);
  }

  async function handlePostPageNavigation() {
    const hash = window.location.hash || '';

    if (hash.includes('ig_dm_highlight=')) {
      try {
        const raw = decodeURIComponent(hash.split('ig_dm_highlight=')[1].split('&')[0]);
        const target = JSON.parse(raw);
        highlightNativeCommentRow(target.a, target.s);
      } catch {}
      return;
    }

    if (!hash.includes('ig_dm_find=')) return;

    let target = null;
    try {
      const raw = decodeURIComponent(hash.split('ig_dm_find=')[1].split('&')[0]);
      target = JSON.parse(raw);
    } catch {
      return;
    }
    if (!target || !target.m) return;

    const pill = document.createElement('div');
    pill.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:999999;background:#262626;color:#f5f5f5;padding:8px 14px;border-radius:999px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:12px;font-weight:500;box-shadow:0 4px 16px rgba(0,0,0,.35);border:1px solid #363636;';
    pill.textContent = `Opening comment${target.a ? ` by @${target.a}` : ''}...`;
    document.body.appendChild(pill);

    try {
      const found = await findCommentPkViaApi(target.m, target.a, target.s);
      if (found && found.pk) {
        const basePath = window.location.pathname.replace(/\/$/, '');
        const highlightPayload = encodeURIComponent(JSON.stringify({
          a: found.username,
          s: found.text
        }));
        window.location.replace(`${basePath}/c/${found.pk}/#ig_dm_highlight=${highlightPayload}`);
      } else {
        pill.textContent = 'Comment not found in top thread';
        setTimeout(() => pill.remove(), 3500);
      }
    } catch {
      pill.remove();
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
      handlePostPageNavigation();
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
