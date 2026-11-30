(() => {
  'use strict';

  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const PROCESSED_ATTR = 'data-ig-dm-opener-bound';
  const STORAGE_KEY = 'igDmOpenerEnabled';

  let isEnabled = true;
  let observer = null;

  function cacheKeyToShortcode(rawCacheKey) {
    if (!rawCacheKey) return null;
    try {
      const decodedParam = decodeURIComponent(rawCacheKey);
      const base64Part = decodedParam.split('.')[0].trim();
      if (!base64Part) return null;

      const mediaIdStr = atob(base64Part).trim();
      const numericIdMatch = mediaIdStr.match(/^(\d+)/);
      if (!numericIdMatch) return null;

      let id = BigInt(numericIdMatch[1]);
      if (id <= 0n) return null;

      let shortcode = '';
      while (id > 0n) {
        const remainder = Number(id % 64n);
        shortcode = ALPHABET[remainder] + shortcode;
        id = id / 64n;
      }
      return shortcode || null;
    } catch {
      return null;
    }
  }

  function extractPostUrlFromImg(img) {
    const src = img.currentSrc || img.getAttribute('src');
    if (!src || !src.includes('ig_cache_key=')) return null;
    try {
      const url = new URL(src, window.location.origin);
      const cacheKey = url.searchParams.get('ig_cache_key');
      const shortcode = cacheKeyToShortcode(cacheKey);
      return shortcode ? `https://www.instagram.com/p/${shortcode}/` : null;
    } catch {
      return null;
    }
  }

  /**
   * يحاول استخراج رقم التعليق أو نصه واسم صاحبه من بطاقة الرسالة
   */
  function extractCommentMetadata(img) {
    const card = img.closest('[role="gridcell"], [role="row"], div[class]');
    if (!card) return null;

    // 1. البحث عن رابط يحتوي /c/ أو رقم تعليق مخفي في HTML البطاقة
    const html = card.innerHTML || '';
    const cidMatch = html.match(/\/c\/(\d{15,22})/) || html.match(/"comment_id"\s*:\s*"(\d{15,22})"/);
    const commentId = cidMatch ? cidMatch[1] : null;

    // 2. استخراج النصوص الظاهرة في البطاقة (اسم المعلق + مقتطف التعليق)
    const rawTexts = Array.from(card.querySelectorAll('span, div'))
      .filter(el => el.children.length === 0 && el.textContent.trim().length > 1)
      .map(el => el.textContent.trim())
      .filter(t => t !== 'Open Post ↗' && !/^\d+[smhdw]$/.test(t));

    const uniqueTexts = [...new Set(rawTexts)];
    const author = uniqueTexts[0] || '';
    const snippet = (uniqueTexts.slice(1).join(' ') || uniqueTexts[0] || '')
      .replace(/\.{3}|…/g, '')
      .trim()
      .slice(0, 60);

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

    const basePostUrl = extractPostUrlFromImg(img);
    img.setAttribute(PROCESSED_ATTR, 'true');
    if (!basePostUrl) return;

    const wrapper = img.parentElement;
    if (!wrapper) return;

    const computedPosition = window.getComputedStyle(wrapper).position;
    if (computedPosition === 'static') {
      wrapper.classList.add('ig-dm-opener-relative');
    }

    wrapper.classList.add('ig-dm-opener-target');
    wrapper.setAttribute('title', 'Open post & locate comment');
    wrapper.setAttribute('role', 'link');
    wrapper.setAttribute('tabindex', '0');

    if (!wrapper.querySelector('.ig-dm-opener-badge')) {
      const badge = document.createElement('span');
      badge.className = 'ig-dm-opener-badge';
      badge.textContent = 'Open Comment ↗';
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
      } else if (meta && (meta.author || meta.snippet)) {
        const payload = encodeURIComponent(JSON.stringify({ a: meta.author, s: meta.snippet }));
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

  /**
   * عند فتح صفحة البوست: يبحث عن التعليق تلقائيًا، يمرر إليه، ويبرزه لقراءته كاملًا
   */
  function handlePostPageCommentHighlight() {
    const hash = window.location.hash || '';
    if (!hash.includes('ig_dm_find=')) return;

    let target = null;
    try {
      const raw = decodeURIComponent(hash.split('ig_dm_find=')[1].split('&')[0]);
      target = JSON.parse(raw);
    } catch {
      return;
    }
    if (!target || (!target.a && !target.s)) return;

    // إظهار شريط علوي يوضح التعليق الجاري البحث عنه
    const banner = document.createElement('div');
    banner.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;background:#18181b;color:#fff;padding:10px 16px;border-radius:10px;font-family:sans-serif;font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;align-items:center;gap:10px;border:1px solid #333;';
    banner.innerHTML = `<span>🔍 Locating comment from <strong>${target.a || 'DM'}</strong>...</span><button style="background:none;border:none;color:#aaa;cursor:pointer;font-size:16px;">✕</button>`;
    banner.querySelector('button').onclick = () => banner.remove();
    document.body.appendChild(banner);

    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      const needle = (target.s || target.a).toLowerCase();
      const candidates = Array.from(document.querySelectorAll('ul li, div[role="button"], span'));

      const match = candidates.find(el => {
        const txt = (el.textContent || '').toLowerCase();
        return needle.length >= 4 && txt.includes(needle) && el.closest('main, article, section');
      });

      if (match) {
        clearInterval(timer);
        const commentRow = match.closest('li') || match.parentElement;
        commentRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        commentRow.style.transition = 'background-color 0.4s ease';
        commentRow.style.backgroundColor = 'rgba(0, 149, 246, 0.22)';
        commentRow.style.borderRadius = '8px';
        banner.querySelector('span').innerHTML = `✅ Found comment by <strong>${target.a || 'user'}</strong>`;
        setTimeout(() => banner.remove(), 5000);
      } else if (attempts >= 20) {
        clearInterval(timer);
        banner.querySelector('span').textContent = '⚠️ Comment not loaded yet — scroll down comments to load more.';
        setTimeout(() => banner.remove(), 5000);
      }
    }, 600);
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
      handlePostPageCommentHighlight();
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
