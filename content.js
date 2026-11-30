(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';

  let isEnabled = true;
  let observer = null;
  let lastOpenTimestamp = 0;
  const interceptedComments = new Map();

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

  /**
   * يبحث عن فقاعة نص التعليق الرمادية المرتبطة بنفس صف الرسالة (تحت الصورة)
   */
  function findCommentBubbleForImage(img) {
    const row = img.closest('[role="row"]') || img.closest('[role="gridcell"]');
    if (!row) return null;

    // البحث عن أقرب حاوية نصية داخل نفس صف الرسالة تحتوي اسم المعلّق ونص التعليق
    const imgRect = img.getBoundingClientRect();
    const candidates = Array.from(row.querySelectorAll('div, span')).filter(el => {
      if (el.contains(img) || img.contains(el)) return false;
      const text = (el.innerText || '').trim();
      if (text.length < 4 || text.length > 500) return false;
      const rect = el.getBoundingClientRect();
      // الفقاعة تكون أسفل الصورة مباشرة وعرضها مناسب
      return rect.top >= imgRect.bottom - 10 && rect.width > 60 && rect.width < 480 && rect.height >= 24 && rect.height < 220;
    });

    // نختار الحاوية الخارجية لفقاعة التعليق (اللي تضم الاسم + النص معاً)
    return candidates.find(el => {
      const parent = el.parentElement;
      return parent && !parent.contains(img) && (parent.innerText || '').trim() === (el.innerText || '').trim();
    }) || candidates[0] || null;
  }

  function scanEmbeddedScriptsForCommentId(mediaId, author) {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    const cleanAuthor = (author || '').toLowerCase();

    for (const s of scripts) {
      const txt = s.textContent || '';
      if (!txt.includes(mediaId) && (!cleanAuthor || !txt.toLowerCase().includes(cleanAuthor))) continue;

      const m1 = txt.match(new RegExp(`"${mediaId}"[^}]{0,400}?"comment_id"\\s*:\\s*"(\\d{15,22})"`));
      if (m1) return m1[1];

      const m2 = txt.match(new RegExp(`"comment_id"\\s*:\\s*"(\\d{15,22})"[^}]{0,400}?"${mediaId}"`));
      if (m2) return m2[1];

      if (cleanAuthor) {
        const m3 = txt.match(new RegExp(`"${cleanAuthor}"[^}]{0,400}?"(?:pk|id|comment_id)"\\s*:\\s*"(\\d{15,22})"`, 'i'));
        if (m3) return m3[1];
      }
    }
    return null;
  }

  function extractCommentMetadata(bubble, mediaId) {
    let author = '';
    let snippet = '';

    if (bubble) {
      const lines = (bubble.innerText || '')
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);

      author = lines.find(t => /^[a-zA-Z0-9._]{2,30}$/.test(t)) || '';
      const rest = lines.filter(t => t !== author).join(' ');
      snippet = rest.replace(/\.{3}|…/g, '').trim().slice(0, 70);
    }

    const cleanAuthor = author.toLowerCase();
    const cleanSnippet = snippet.slice(0, 20).toLowerCase();
    const commentId =
      interceptedComments.get(`ma:${mediaId}:${cleanAuthor}`) ||
      interceptedComments.get(`at:${cleanAuthor}:${cleanSnippet}`) ||
      interceptedComments.get(`m:${mediaId}`) ||
      scanEmbeddedScriptsForCommentId(mediaId, author) ||
      null;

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

  function bindClickableElement(el, getUrlFn) {
    if (!el || el.hasAttribute('data-ig-dm-el-bound')) return;
    el.setAttribute('data-ig-dm-el-bound', 'true');
    el.classList.add('ig-dm-opener-clickable');

    const onClick = (event) => {
      if (!isEnabled) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const now = Date.now();
      if (now - lastOpenTimestamp < 800) return;
      lastOpenTimestamp = now;

      window.open(getUrlFn(), '_blank', 'noopener,noreferrer');
    };

    el._igDmClickHandler = onClick;
    el.addEventListener('click', onClick, true);
  }

  function enhanceThumbnail(img) {
    if (!isEnabled) return;
    if (!isEligibleDmThumbnail(img)) return;

    const mediaInfo = extractMediaInfoFromImg(img);
    img.setAttribute(PROCESSED_ATTR, 'true');
    if (!mediaInfo) return;

    const basePostUrl = `https://www.instagram.com/p/${mediaInfo.shortcode}/`;
    const bubble = findCommentBubbleForImage(img);

    const buildTargetUrl = () => {
      const currentBubble = bubble || findCommentBubbleForImage(img);
      const meta = extractCommentMetadata(currentBubble, mediaInfo.mediaId);
      const payload = encodeURIComponent(JSON.stringify({
        a: meta.author,
        s: meta.snippet
      }));

      if (meta.commentId) {
        return `${basePostUrl}c/${meta.commentId}/#ig_dm_hl=${payload}`;
      }
      if (meta.author || meta.snippet) {
        return `${basePostUrl}#ig_dm_hl=${payload}`;
      }
      return basePostUrl;
    };

    // نجعل الصورة نفسها + فقاعة التعليق اللي تحتها قابلين للنقر بدون أي صناديق إضافية
    bindClickableElement(img.parentElement || img, buildTargetUrl);
    if (bubble) {
      bindClickableElement(bubble, buildTargetUrl);
    }
  }

  /**
   * تظليل التعليق بصمت في صفحة البوست إذا كان ظاهرًا بدون أي إشعارات أو نوافذ منبثقة
   */
  function highlightCommentSilently() {
    const hash = window.location.hash || '';
    if (!hash.includes('ig_dm_hl=')) return;

    let target = null;
    try {
      const raw = decodeURIComponent(hash.split('ig_dm_hl=')[1].split('&')[0]);
      target = JSON.parse(raw);
    } catch {
      return;
    }
    if (!target || (!target.a && !target.s)) return;

    const cleanAuthor = (target.a || '').toLowerCase().replace(/^@/, '');
    const cleanSnippet = (target.s || '').toLowerCase().slice(0, 35);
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
          targetRow.style.transition = 'background-color 0.35s ease';
          targetRow.style.backgroundColor = 'rgba(142, 142, 147, 0.22)';
          targetRow.style.borderRadius = '8px';
        }
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } else if (attempts >= 20) {
        clearInterval(timer);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }, 450);
  }

  function cleanupAll() {
    document.querySelectorAll('.ig-dm-opener-clickable').forEach((el) => {
      el.classList.remove('ig-dm-opener-clickable');
      el.removeAttribute('data-ig-dm-el-bound');
      if (el._igDmClickHandler) {
        el.removeEventListener('click', el._igDmClickHandler, true);
        delete el._igDmClickHandler;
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
      highlightCommentSilently();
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
