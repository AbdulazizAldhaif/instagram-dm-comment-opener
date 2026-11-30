(() => {
  'use strict';

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;

    if (msg.type === 'UPDATE_BADGE' && sender.tab && sender.tab.id) {
      const count = Number(msg.count || 0);
      const text = msg.enabled ? (count > 0 ? String(count) : 'ON') : 'OFF';
      const color = msg.enabled ? (count > 0 ? '#0095f6' : '#00ba7c') : '#71717a';

      chrome.action.setBadgeText({ tabId: sender.tab.id, text });
      chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color });
      return;
    }

    if (msg.type === 'TRANSLATE_COMMENT_CONTEXT') {
      handleContextualTranslation(msg.payload)
        .then(result => sendResponse({ ok: true, data: result }))
        .catch(err => sendResponse({ ok: false, error: err.message || 'Translation failed' }));
      return true; // إبقاء قناة الرسالة مفتوحة للرد غير المتزامن
    }
  });

  async function handleContextualTranslation({ commentText, postCaption, imageAlt }) {
    const stored = await chrome.storage.local.get({ igDmGeminiApiKey: '' });
    const apiKey = (stored.igDmGeminiApiKey || '').trim();

    if (!apiKey) {
      throw new Error('NO_API_KEY');
    }

    const prompt = `أنت خبير ثقافي ومترجم محترف متخصص في ثقافة الإنترنت، الميمز (Memes)، والـ Slang على منصات التواصل الاجتماعي.
مهمتك ترجمة تعليق إنستقرام التالي إلى العربية الفصحى البسيطة أو اللهجة البيضاء المفهومة، مع شرح النكتة أو المرجع الثقافي المرتبط بالمنشور إذا وُجد.

سياق المنشور (Caption):
${postCaption || 'غير متوفر'}

وصف محتوى الصورة/الفيديو (Image Alt):
${imageAlt || 'غير متوفر'}

التعليق المطلوب ترجمته:
"${commentText}"

أجب بصيغة JSON فقط بهذا الشكل الدقيق بدون أي نص إضافي:
{
  "translation": "الترجمة الطبيعية الدقيقة للتعليق ضمن السياق",
  "context": "شرح مختصر ومباشر للنكتة أو الميم أو المرجع الثقافي في جملة أو جملتين (أو اكتب 'لا يوجد مرجع ثقافي خاص' إذا كان التعليق عادياً)"
}`;

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`API Error (${res.status}): ${errBody.slice(0, 120)}`);
    }

    const json = await res.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return JSON.parse(rawText);
  }
})();
