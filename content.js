(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';

  let isEnabled = true;
  let observer = null;
  let lastOpenTimestamp = 0;
  let enhancedCount = 0;
  const interceptedComments = new Map();

  function syncToolbarBadge() {
    try {
      chrome.runtime.sendMessage({
        type: 'UPDATE_BADGE',
        enabled: isEnabled,
        count: enhancedCount
      });
    } catch {}
  }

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
   * يبحث عن فقاعة التعليق الرمادية سواء كانت داخل نفس الصف أو في الصف المجاور أسفل الصورة مباشرة
   */
  function findAdjacentCommentBubble(img) {
    const imgRect = img.getBoundingClientRect();
    if (!imgRect.width || !imgRect.height) return null;

    const currentRow = img.closest('[role="row"]') || img.closest('[role="gridcell"]');
    const searchScopes = [];
    if (currentRow) {
      searchScopes.push(currentRow);
      if (currentRow.nextElementSibling) searchScopes.push(currentRow.nextElementSibling);
      if (currentRow.parentElement?.nextElementSibling) searchScopes.push(currentRow.parentElement.nextElementSibling);
    }

    for (const scope of searchScopes) {
      const candidates = Array.from(scope.querySelectorAll('div, span')).filter(el => {
        if (el.contains(img) || img.contains(el)) return false;
        const text = (el.innerText || '').trim();
        if (text.length < 3 || text.length > 500) return false;
        if (/^(Seen|Sent|Delivered|Reply|React|You sent)$/i.test(text)) return false;

        const r = el.getBoundingClientRect();
        // الفقاعة تقع أسفل الصورة بمسافة قريبة (أقل من 160px) وعلى نفس المحاذاة الأفقية تقريباً
        const verticalGap = r.top - imgRect.bottom;
        const horizontalOverlap = Math.abs(r.left - imgRect.left) < 120;
        return verticalGap >= -12 && verticalGap <= 160 && horizontalOverlap && r.width >= 50 && r.width <= 480 && r.height >= 22 && r.height <= 220;
      });

      if (candidates.length > 0) {
        // نختار الحاوية التي تمثل الفقاعة المرئية ذات الخلفية المميزة
        const styledBubble = candidates.find(el => {
          const bg = window.getComputedStyle(el).backgroundColor;
          return bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
        });
        return styledBubble || candidates[0];
      }
    }
    return null;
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
      const rawText = (bubble.innerText || '').replace(/↗/g, '').trim();
      const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);

      if (lines.length >= 2) {
        author = lines[0];
        snippet = lines.slice(1).join(' ');
      } else if (lines.length === 1) {
        // في حال كان الاسم والنص في سطر واحد مثل: "kenney3454 Double it and give it..."
        const spaceIdx = lines[0].indexOf(' ');
        if (spaceIdx > 1 && spaceIdx <= 30 && /^[a-zA-Z0-9._]+$/.test(lines[0].slice(0, spaceIdx))) {
          author = lines[0].slice(0, spaceIdx);
          snippet = lines[0].slice(spaceIdx + 1);
        } else {
          snippet = lines[0];
        }
      }
      snippet = snippet.replace(/\.{3}|…/g, '').trim().slice(0, 70);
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

  function bindClickableTarget(el, styleClass, getUrlFn, addInlineArrow = false) {
    if (!el || el.hasAttribute('data-ig-dm-el-bound')) return;
    el.setAttribute('data-ig-dm-el-bound', 'true');
    el.classList.add(styleClass);

    if (addInlineArrow && !el.querySelector('.ig-dm-opener-inline-icon')) {
      const arrow = document.createElement('span');
      arrow.className = 'ig-dm-opener-inline-icon';
      arrow.textContent = '↗';
      arrow.title = 'Open post & locate comment';
      el.appendChild(arrow);
    }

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

    enhancedCount++;
    syncToolbarBadge();

    const basePostUrl = `https://www.instagram.com/p/${mediaInfo.shortcode}/`;

    const buildTargetUrl = () => {
      const bubble = findAdjacentCommentBubble(img);
      const meta = extractCommentMetadata(bubble, mediaInfo.mediaId);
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

    // 1. تفعيل النقر على صورة البوست المصغرة
    bindClickableTarget(img.parentElement || img, 'ig-dm-opener-thumb', buildTargetUrl, false);

    // 2. البحث عن فقاعة التعليق الرمادية (سواء ظهرت الآن أو بعد لحظة) وتفعيل النقر عليها مع سهم صغير ↗
    const attachBubble = () => {
      const bubble = findAdjacentCommentBubble(img);
      if (bubble) {
        bindClickableTarget(bubble, 'ig-dm-opener-bubble', buildTargetUrl, true);
      }
    };
    attachBubble();
    setTimeout(attachBubble, 500);
  }

  /**
   * إظهار شريط تغذية راجعة سفلي أنيق يوضح حالة البحث عن التعليق في صفحة البوست
   */
  function showStatusToast(text, dotColor = '#0095f6', autoHideMs = 0) {
    let toast = document.querySelector('.ig-dm-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'ig-dm-toast';
      toast.innerHTML = `<span class="ig-dm-toast-dot"></span><span class="ig-dm-toast-msg"></span><button class="ig-dm-toast-close" title="Close">✕</button>`;
      toast.querySelector('.ig-dm-toast-close').onclick = () => toast.remove();
      document.body.appendChild(toast);
    }
    toast.querySelector('.ig-dm-toast-dot').style.backgroundColor = dotColor;
    toast.querySelector('.ig-dm-toast-msg').textContent = text;

    if (autoHideMs > 0) {
      setTimeout(() => toast && toast.remove(), autoHideMs);
    }
    return toast;
  }

  function highlightCommentWithFeedback() {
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

    const label = target.a ? `@${target.a}` : `"${target.s.slice(0, 22)}..."`;
    showStatusToast(`جاري تحديد تعليق ${label}...`, '#0095f6');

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
          targetRow.style.transition = 'background-color 0.35s ease, box-shadow 0.35s ease';
          targetRow.style.backgroundColor = 'rgba(142, 142, 147, 0.24)';
          targetRow.style.boxShadow = 'inset 3px 0 0 #0095f6';
          targetRow.style.borderRadius = '8px';
        }
        showStatusToast(`تم تحديد تعليق ${label}`, '#00ba7c', 4000);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } else if (attempts >= 18) {
        clearInterval(timer);
        showStatusToast(`فتح البوست بنجاح — تعليق ${label} غير ظاهر في أول القائمة لكثرة التعليقات`, '#f59e0b', 5500);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }, 450);
  }

  function cleanupAll() {
    enhancedCount = 0;
    syncToolbarBadge();
    document.querySelectorAll('.ig-dm-opener-inline-icon, .ig-dm-toast').forEach((el) => el.remove());
    document.querySelectorAll('[data-ig-dm-el-bound]').forEach((el) => {
      el.classList.remove('ig-dm-opener-thumb', 'ig-dm-opener-bubble');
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
    syncToolbarBadge();
    if (isEnabled) {
      highlightCommentWithFeedback();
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
