(() => {
  'use strict';

  // خريطة تربط Media ID أو اسم المعلّق برقم التعليق الحقيقي (comment_id) من بيانات الـ DM
  const commentMap = new Map();

  function saveMapping(key, commentId) {
    if (!key || !commentId) return;
    const cleanId = String(commentId).match(/^\d{15,22}$/)?.[0];
    if (!cleanId) return;
    commentMap.set(String(key), cleanId);
    window.dispatchEvent(new CustomEvent('IG_DM_COMMENT_MAP_UPDATED', {
      detail: { key: String(key), commentId: cleanId }
    }));
  }

  function scanPayload(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 14) return;

    if (Array.isArray(obj)) {
      for (const item of obj) scanPayload(item, depth + 1);
      return;
    }

    // البحث عن أنماط بيانات مشاركة التعليق في استجابات Instagram Direct API / GraphQL
    const commentObj = obj.comment || obj.comment_share || obj.shared_comment;
    const mediaObj = obj.media || obj.target_media || (commentObj && commentObj.media);

    if (commentObj && (commentObj.pk || commentObj.id)) {
      const cid = String(commentObj.pk || commentObj.id);
      const mid = mediaObj ? String(mediaObj.pk || mediaObj.id || '').split('_')[0] : '';
      const author = commentObj.user?.username || '';
      const text = (commentObj.text || '').trim().slice(0, 40).toLowerCase();

      if (mid) saveMapping(`m:${mid}`, cid);
      if (mid && author) saveMapping(`ma:${mid}:${author.toLowerCase()}`, cid);
      if (author && text) saveMapping(`at:${author.toLowerCase()}:${text.slice(0, 20)}`, cid);
    }

    // حالة وجود comment_id مباشر بجانب media_id في كائن الرسالة
    if (obj.comment_id) {
      const cid = String(obj.comment_id);
      const rawMediaId = String(obj.media_id || obj.target_id || obj.item_id || '').split('_')[0];
      if (rawMediaId && /^\d+$/.test(rawMediaId)) {
        saveMapping(`m:${rawMediaId}`, cid);
      }
    }

    for (const k of Object.keys(obj)) {
      const val = obj[k];
      if (val && typeof val === 'object') {
        scanPayload(val, depth + 1);
      }
    }
  }

  // 1. اعتراض استجابات fetch (مثل /api/v1/direct_v2/threads/ و /api/graphql)
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
      if (url.includes('direct') || url.includes('graphql') || url.includes('inbox') || url.includes('threads')) {
        const clone = response.clone();
        clone.text().then(txt => {
          const clean = txt.replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, '');
          const json = JSON.parse(clean);
          scanPayload(json);
        }).catch(() => {});
      }
    } catch {}
    return response;
  };

  // 2. اعتراض استجابات XMLHttpRequest الاحتياطية
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._igUrl = String(url || '');
    return origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (this._igUrl && (this._igUrl.includes('direct') || this._igUrl.includes('graphql') || this._igUrl.includes('threads'))) {
          const clean = (this.responseText || '').replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, '');
          const json = JSON.parse(clean);
          scanPayload(json);
        }
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();
