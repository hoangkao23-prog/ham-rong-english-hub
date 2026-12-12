/**
 * Hàm Rồng English Hub — Account, Progress Persistence & Smart Answer Grader
 * Separates Student (free registration) vs Teacher (internal school code).
 */

const STORAGE_KEYS = {
  USER: 'hr_eng_user_v1',
  PROGRESS: 'hr_eng_progress_v1',
  LAST_UNIT: 'hr_eng_last_unit_v1',
};

// Internal teacher access code for Tổ Tiếng Anh — THPT Hàm Rồng
const TEACHER_ACCESS_CODES = ['GVHR2026', 'HAMRONG2026', 'TOTIENGANH'];

const SPELLING_EQUIV = [
  ['organize', 'organise'],
  ['organizing', 'organising'],
  ['organized', 'organised'],
  ['organization', 'organisation'],
  ['counsellor', 'counselor'],
  ['programme', 'program'],
  ['programmes', 'programs'],
  ['favour', 'favor'],
  ['honour', 'honor'],
  ['centre', 'center'],
  ['colour', 'color'],
  ['colourful', 'colorful'],
  ['neighbour', 'neighbor'],
  ['neighbouring', 'neighboring'],
  ['practise', 'practice'],
  ['practising', 'practicing'],
  ['travelling', 'traveling'],
  ['tyre', 'tire'],
  ['enquire', 'inquire'],
];

export function getCurrentUser() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.USER);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveStudentUser({ name, className, studentId }) {
  const user = {
    role: 'student',
    name: name.trim(),
    className: className.trim().toUpperCase(),
    studentId: studentId.trim(),
    loggedAt: new Date().toISOString(),
  };
  localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
  return user;
}

export function verifyAndSaveTeacher({ name, code }) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!TEACHER_ACCESS_CODES.includes(normalized)) {
    return { ok: false, error: 'Mã truy cập nội bộ không chính xác. Vui lòng liên hệ Tổ Tiếng Anh / BGH.' };
  }
  const user = {
    role: 'teacher',
    name: name.trim(),
    className: 'Tổ Tiếng Anh',
    loggedAt: new Date().toISOString(),
  };
  localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
  return { ok: true, user };
}

export function logoutUser() {
  localStorage.removeItem(STORAGE_KEYS.USER);
}

export function isTeacherMode() {
  const u = getCurrentUser();
  return Boolean(u && u.role === 'teacher');
}

export function getAllProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PROGRESS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveAllProgress(data) {
  localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(data));
}

export function resetAllProgress() {
  localStorage.removeItem(STORAGE_KEYS.PROGRESS);
  localStorage.removeItem(STORAGE_KEYS.LAST_UNIT);
}

export function getUnitProgress(unitId) {
  const all = getAllProgress();
  if (!all[unitId]) {
    all[unitId] = {
      masteredVocab: [],
      scores: {}, // e.g. { vocab: {correct, total}, grammar: {correct, total}, listening: {correct, total}, reading: {correct, total} }
      writingDrafts: {}, // { task1: "...", task2: "..." }
      speakingDone: [],
    };
  }
  return all[unitId];
}

export function toggleVocabMastered(unitId, wordKey) {
  const all = getAllProgress();
  const up = all[unitId] || { masteredVocab: [], scores: {}, writingDrafts: {}, speakingDone: [] };
  const set = new Set(up.masteredVocab || []);
  if (set.has(wordKey)) {
    set.delete(wordKey);
  } else {
    set.add(wordKey);
  }
  up.masteredVocab = Array.from(set);
  all[unitId] = up;
  saveAllProgress(all);
  return set.has(wordKey);
}

export function saveSkillScore(unitId, skillKey, correct, total) {
  const all = getAllProgress();
  const up = all[unitId] || { masteredVocab: [], scores: {}, writingDrafts: {}, speakingDone: [] };
  up.scores = up.scores || {};
  up.scores[skillKey] = {
    correct,
    total,
    percent: total > 0 ? Math.round((correct / total) * 100) : 0,
    updatedAt: new Date().toISOString(),
  };
  all[unitId] = up;
  saveAllProgress(all);
  return up.scores[skillKey];
}

export function saveWritingDraft(unitId, taskId, text) {
  const all = getAllProgress();
  const up = all[unitId] || { masteredVocab: [], scores: {}, writingDrafts: {}, speakingDone: [] };
  up.writingDrafts = up.writingDrafts || {};
  up.writingDrafts[taskId] = text;
  all[unitId] = up;
  saveAllProgress(all);
}

export function markSpeakingPracticed(unitId, topicNum) {
  const all = getAllProgress();
  const up = all[unitId] || { masteredVocab: [], scores: {}, writingDrafts: {}, speakingDone: [] };
  const set = new Set(up.speakingDone || []);
  set.add(topicNum);
  up.speakingDone = Array.from(set);
  all[unitId] = up;
  saveAllProgress(all);
}

export function computeUnitCompletionPercent(unitId, totalVocab = 30) {
  const up = getUnitProgress(unitId);
  let points = 0;
  const maxPoints = 6; // 6 skills equal weight

  // 1. Vocab (mastered or exercise score)
  const vocabScore = up.scores?.vocab?.percent || 0;
  const vocabMasteredPct = Math.min(100, Math.round(((up.masteredVocab?.length || 0) / Math.max(1, totalVocab)) * 100));
  points += Math.max(vocabScore, vocabMasteredPct) / 100;

  // 2. Grammar
  points += (up.scores?.grammar?.percent || 0) / 100;

  // 3. Listening
  points += (up.scores?.listening?.percent || 0) / 100;

  // 4. Reading
  points += (up.scores?.reading?.percent || 0) / 100;

  // 5. Writing (draft >= 40 words counts as progress)
  const w1 = countWords(up.writingDrafts?.task1 || '');
  const w2 = countWords(up.writingDrafts?.task2 || '');
  const wPts = (w1 >= 40 ? 0.5 : w1 > 0 ? 0.25 : 0) + (w2 >= 40 ? 0.5 : w2 > 0 ? 0.25 : 0);
  points += wPts;

  // 6. Speaking
  points += Math.min(1, (up.speakingDone?.length || 0) / 3);

  return Math.round((points / maxPoints) * 100);
}

export function setLastUnit(grade, unitId) {
  localStorage.setItem(STORAGE_KEYS.LAST_UNIT, JSON.stringify({ grade, unitId }));
}

export function getLastUnit() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LAST_UNIT);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function countWords(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

// ---------------------------------------------------------------------------
// Smart Answer Comparison (tolerates casing, punctuation, US/UK spelling, '/' options)
// ---------------------------------------------------------------------------

function normalizeAnswerToken(str) {
  let s = String(str || '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\.{2,}/g, ' ')
    .replace(/^[.,;!?:\s]+|[.,;!?:\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [uk, us] of SPELLING_EQUIV) {
    s = s.replace(new RegExp(`\\b${uk}\\b`, 'g'), us);
  }
  return s;
}

function expandKeyVariants(rawKey, exType = 'fill', starter = '') {
  const variants = new Set();
  const base = String(rawKey || '').trim();
  if (!base) return variants;

  // Split explicit alternatives separated by ' / '
  const slashParts = base.split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
  for (const part of slashParts) {
    variants.add(normalizeAnswerToken(part));

    // Handle inline 'who/that', 'who(m)/that'
    if (part.includes('who(m)/that')) {
      variants.add(normalizeAnswerToken(part.replace('who(m)/that', 'who')));
      variants.add(normalizeAnswerToken(part.replace('who(m)/that', 'whom')));
      variants.add(normalizeAnswerToken(part.replace('who(m)/that', 'that')));
    }
    if (part.includes('who/that')) {
      variants.add(normalizeAnswerToken(part.replace('who/that', 'who')));
      variants.add(normalizeAnswerToken(part.replace('who/that', 'that')));
    }

    // For mistake correction like "Take -> Taking", accept either full pair or corrected side
    if (exType === 'mistake' && (part.includes('->') || part.includes('→'))) {
      const sides = part.split(/->|→/).map((x) => x.trim());
      if (sides.length === 2) {
        variants.add(normalizeAnswerToken(`${sides[0]} -> ${sides[1]}`));
        variants.add(normalizeAnswerToken(`${sides[0]} ${sides[1]}`));
        for (const rhs of sides[1].split('/').map((x) => x.trim())) {
          variants.add(normalizeAnswerToken(rhs));
        }
      }
    }

    // For rewrite with starter like "...setting up an ASEAN Culture Corner", accept both continuation and full sentence
    if (exType === 'rewrite') {
      const cleaned = part.replace(/^\.{2,}\s*/, '').trim();
      variants.add(normalizeAnswerToken(cleaned));
      if (starter) {
        variants.add(normalizeAnswerToken(`${starter} ${cleaned}`));
      }
    }
  }

  return variants;
}

export function isAnswerCorrect(userInput, rawKey, exType = 'fill', starter = '') {
  const normUser = normalizeAnswerToken(userInput);
  if (!normUser) return false;
  const accepted = expandKeyVariants(rawKey, exType, starter);
  if (accepted.has(normUser)) return true;

  // Also allow user typing with starter prepended/stripped for rewrite
  if (exType === 'rewrite' && starter) {
    const normStarter = normalizeAnswerToken(starter);
    if (normUser.startsWith(normStarter + ' ')) {
      const stripped = normUser.slice(normStarter.length).trim();
      if (accepted.has(stripped)) return true;
    } else if (accepted.has(`${normStarter} ${normUser}`)) {
      return true;
    }
  }

  // Handle numeric commas (e.g. 50000 vs 50,000 or 1000 vs 1,000)
  const noCommaUser = normUser.replace(/,/g, '');
  for (const acc of accepted) {
    if (acc.replace(/,/g, '') === noCommaUser) return true;
  }

  return false;
}
