/**
 * Hàm Rồng English Hub — Hybrid Pronunciation Engine (US / UK / Slow 0.72x)
 * Prioritizes natural Web Speech API voices (en-US / en-GB) with Free Dictionary
 * API real-human MP3 fallback for headwords when native voices are unavailable.
 */

const dictAudioCache = new Map();
let voicesReady = [];
let activeAudioEl = null;

const state = {
  accent: 'en-US', // 'en-US' | 'en-GB'
  speed: 'normal', // 'normal' (0.95) | 'slow' (0.72)
};

function refreshVoices() {
  if (!('speechSynthesis' in window)) return [];
  const list = window.speechSynthesis.getVoices();
  if (list && list.length) {
    voicesReady = list;
  }
  return voicesReady;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoices();
  window.speechSynthesis.onvoiceschanged = refreshVoices;
}

function pickBestVoice(accent) {
  const list = refreshVoices();
  if (!list.length) return null;

  const target = accent.toLowerCase();
  const preferredNames =
    target === 'en-gb'
      ? [
          'google uk english female',
          'google uk english male',
          'microsoft libby',
          'microsoft sonia',
          'microsoft ryan',
          'microsoft hazel',
          'microsoft george',
          'daniel',
          'serena',
          'kate',
        ]
      : [
          'google us english',
          'microsoft aria',
          'microsoft jenny',
          'microsoft guy',
          'microsoft zira',
          'microsoft david',
          'samantha',
          'alex',
        ];

  const exactLang = list.filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-') === target);
  const scored = (exactLang.length ? exactLang : list.filter((v) => v.lang && v.lang.toLowerCase().startsWith('en'))).map(
    (v) => {
      const lower = (v.name || '').toLowerCase();
      let score = 0;
      const idx = preferredNames.findIndex((p) => lower.includes(p));
      if (idx !== -1) score += 100 - idx * 5;
      if (lower.includes('natural') || lower.includes('online')) score += 25;
      if (v.lang && v.lang.toLowerCase().replace('_', '-') === target) score += 40;
      return { voice: v, score };
    }
  );

  scored.sort((a, b) => b.score - a.score);
  return scored.length ? scored[0].voice : null;
}

async function fetchDictionaryAudioUrl(word, accent) {
  const clean = word.trim().toLowerCase().replace(/[^a-z\-']/g, '');
  if (!clean || clean.includes(' ')) return null;

  const cacheKey = `${clean}::${accent}`;
  if (dictAudioCache.has(cacheKey)) return dictAudioCache.get(cacheKey);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      dictAudioCache.set(cacheKey, null);
      return null;
    }
    const data = await res.json();
    const phonetics = [];
    for (const entry of Array.isArray(data) ? data : []) {
      if (Array.isArray(entry.phonetics)) {
        for (const p of entry.phonetics) {
          if (p.audio) phonetics.push(p.audio);
        }
      }
    }
    const wantUk = accent === 'en-GB';
    const preferred =
      phonetics.find((url) => (wantUk ? url.includes('-uk') : url.includes('-us'))) || phonetics[0] || null;
    dictAudioCache.set(cacheKey, preferred);
    return preferred;
  } catch {
    return null;
  }
}

export function stopSpeaking() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
}

export function setSpeechPreferences({ accent, speed } = {}) {
  if (accent === 'en-US' || accent === 'en-GB') state.accent = accent;
  if (speed === 'normal' || speed === 'slow') state.speed = speed;
}

export function getSpeechPreferences() {
  return { ...state };
}

/**
 * Speak English word, phrase, or sentence with chosen accent and speed.
 * @param {string} text
 * @param {{ accent?: 'en-US'|'en-GB', rate?: number, slow?: boolean, preferDictionary?: boolean }} options
 */
export async function speakText(text, options = {}) {
  const cleanText = String(text || '')
    .replace(/\/[^/]+\//g, '')
    .replace(/\((?:n|v|adj|adv|prep|conj|n\/v|v\/n|phr|sb|sth|sb\/sth|doing sth|do sth)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanText) return;

  stopSpeaking();

  const accent = options.accent || state.accent;
  const isSlow = typeof options.slow === 'boolean' ? options.slow : state.speed === 'slow';
  const rate = typeof options.rate === 'number' ? options.rate : isSlow ? 0.72 : 0.95;

  const hasSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const voice = hasSpeech ? pickBestVoice(accent) : null;

  // If no Web Speech voice available, try Dictionary API MP3 fallback for single words
  if (!hasSpeech || (!voice && !cleanText.includes(' '))) {
    const mp3Url = await fetchDictionaryAudioUrl(cleanText, accent);
    if (mp3Url) {
      return new Promise((resolve) => {
        const audio = new Audio(mp3Url);
        audio.playbackRate = isSlow ? 0.75 : 1.0;
        activeAudioEl = audio;
        audio.onended = () => resolve(true);
        audio.onerror = () => resolve(false);
        audio.play().catch(() => resolve(false));
      });
    }
  }

  if (!hasSpeech) return false;

  return new Promise((resolve) => {
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = accent;
    utter.rate = rate;
    utter.pitch = 1.0;
    if (voice) utter.voice = voice;
    utter.onend = () => resolve(true);
    utter.onerror = () => resolve(false);
    window.speechSynthesis.speak(utter);
  });
}
