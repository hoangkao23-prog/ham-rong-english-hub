/**
 * Hàm Rồng English Hub — Main Application Controller
 * Implements Personal Web DNA (14 rules) + Full 6-Skill Learning Studio.
 */

import { loadGradesRegistry, loadUnitData } from './registry.js';
import { speakText, stopSpeaking, setSpeechPreferences, getSpeechPreferences } from './speech-engine.js';
import {
  getCurrentUser,
  saveStudentUser,
  verifyAndSaveTeacher,
  logoutUser,
  isTeacherMode,
  getUnitProgress,
  toggleVocabMastered,
  saveSkillScore,
  saveWritingDraft,
  markSpeakingPracticed,
  computeUnitCompletionPercent,
  resetAllProgress,
  setLastUnit,
  getLastUnit,
  countWords,
  isAnswerCorrect,
} from './progress.js';

// ---------------------------------------------------------------------------
// Global App State
// ---------------------------------------------------------------------------

const appState = {
  registry: null,
  activeGrade: 11,
  searchQuery: '',
  currentView: 'stage', // 'stage' | 'studio'
  currentUnitMeta: null,
  currentUnitData: null,
  activeSkill: 'vocabulary', // vocabulary | grammar | listening | reading | writing | speaking
  vocabSubTab: 'reference', // reference | flashcards | exercises
  vocabSearch: '',
  flashcardIndex: 0,
  flashcardFlipped: false,
  readingPassageIdx: 0,
  readingFontScale: 1,
  listeningExamMode: false,
  listeningAudio: null,
  speakingTimerInterval: null,
  speakingTimeLeft: 120,
  mediaRecorder: null,
  recordedChunks: [],
  recordedAudioUrl: null,
  lastFocusedInput: null,
};

const ICON_PLAY = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/></svg>`;
const ICON_PAUSE = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
const ICON_SPEAKER = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;

// ---------------------------------------------------------------------------
// Utilities: Escaping, Toast, GSAP Glide Scroll, 3D Tilt, 3D Modal
// ---------------------------------------------------------------------------

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  const host = document.getElementById('toastHost');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

function glideScrollTo(targetOrY) {
  const offsetY = 72; // Compensate for 64px fixed header + breathing room (Luật 13)
  let destY = 0;
  if (typeof targetOrY === 'number') {
    destY = targetOrY;
  } else if (typeof targetOrY === 'string') {
    const el = document.querySelector(targetOrY);
    if (!el) return;
    destY = Math.max(0, el.getBoundingClientRect().top + window.scrollY - offsetY);
  } else if (targetOrY instanceof Element) {
    destY = Math.max(0, targetOrY.getBoundingClientRect().top + window.scrollY - offsetY);
  }

  if (window.gsap && window.ScrollToPlugin) {
    window.gsap.registerPlugin(window.ScrollToPlugin);
    window.gsap.to(window, {
      duration: 0.75,
      scrollTo: { y: destY, autoKill: true },
      ease: 'power3.out',
    });
  } else {
    window.scrollTo({ top: destY, behavior: 'smooth' });
  }
}

function attach3DTilt(cards) {
  cards.forEach((card) => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      const rotY = (x - 0.5) * 7;
      const rotX = (0.5 - y) * 6;
      card.style.setProperty('--glare-x', `${Math.round(x * 100)}%`);
      card.style.setProperty('--glare-y', `${Math.round(y * 100)}%`);
      card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-3px)`;
    });
    card.addEventListener('mouseleave', () => {
      card.style.transform = '';
    });
  });
}

function openModal(modalId) {
  const el = document.getElementById(modalId);
  if (!el) return;
  el.classList.remove('hidden', 'is-closing');
  void el.offsetWidth; // trigger CSS transition
  el.classList.add('is-open');
  document.body.style.overflow = 'hidden';
}

function closeModal(modalId) {
  const el = document.getElementById(modalId);
  if (!el || el.classList.contains('hidden')) return;
  el.classList.remove('is-open');
  el.classList.add('is-closing');
  setTimeout(() => {
    el.classList.add('hidden');
    el.classList.remove('is-closing');
    document.body.style.overflow = '';
  }, 240);
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function cleanupAudioAndTimers() {
  stopSpeaking();
  if (appState.listeningAudio) {
    appState.listeningAudio.pause();
    appState.listeningAudio = null;
  }
  if (appState.speakingTimerInterval) {
    clearInterval(appState.speakingTimerInterval);
    appState.speakingTimerInterval = null;
  }
  if (appState.mediaRecorder && appState.mediaRecorder.state !== 'inactive') {
    try {
      appState.mediaRecorder.stop();
    } catch {
      // ignore
    }
  }
}

// ---------------------------------------------------------------------------
// Header & Auth Management (Luật 10 & Luật 11)
// ---------------------------------------------------------------------------

function syncAuthUI() {
  const user = getCurrentUser();
  const btn = document.getElementById('btnOpenAuth');
  const label = document.getElementById('headerAccountLabel');
  const teacherBadge = document.getElementById('studioTeacherBadge');

  if (!user) {
    label.textContent = 'Đăng nhập';
    btn.classList.remove('is-teacher');
    teacherBadge?.classList.add('hidden');
    document.getElementById('btnLogoutStudent')?.classList.add('hidden');
    document.getElementById('btnLogoutTeacher')?.classList.add('hidden');
    return;
  }

  if (user.role === 'teacher') {
    label.textContent = `GV: ${user.name}`;
    btn.classList.add('is-teacher');
    teacherBadge?.classList.remove('hidden');
    document.getElementById('tcName').value = user.name;
    document.getElementById('btnLogoutTeacher')?.classList.remove('hidden');
    document.getElementById('btnLogoutStudent')?.classList.add('hidden');
  } else {
    label.textContent = `${user.name} (${user.className})`;
    btn.classList.remove('is-teacher');
    teacherBadge?.classList.add('hidden');
    document.getElementById('stName').value = user.name;
    document.getElementById('stClass').value = user.className;
    document.getElementById('stId').value = user.studentId || '';
    document.getElementById('btnLogoutStudent')?.classList.remove('hidden');
    document.getElementById('btnLogoutTeacher')?.classList.add('hidden');
  }
}

function initAuthModal() {
  const roleTabs = document.querySelectorAll('.role-tab');
  const stForm = document.getElementById('studentAuthForm');
  const tcForm = document.getElementById('teacherAuthForm');

  roleTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      roleTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const role = tab.dataset.role;
      stForm.classList.toggle('hidden', role !== 'student');
      tcForm.classList.toggle('hidden', role !== 'teacher');
    });
  });

  stForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = document.getElementById('studentAuthError');
    const name = document.getElementById('stName').value.trim();
    const className = document.getElementById('stClass').value.trim();
    const studentId = document.getElementById('stId').value.trim();
    if (!name || !className || !studentId) {
      err.textContent = 'Vui lòng điền đầy đủ Họ tên, Lớp và SBD/Số điện thoại.';
      err.classList.remove('hidden');
      return;
    }
    err.classList.add('hidden');
    saveStudentUser({ name, className, studentId });
    syncAuthUI();
    closeModal('authModal');
    showToast(`Chào mừng ${name} (${className.toUpperCase()})!`);
    if (appState.currentView === 'studio') renderActiveSkill();
  });

  tcForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = document.getElementById('teacherAuthError');
    const name = document.getElementById('tcName').value.trim();
    const code = document.getElementById('tcCode').value.trim();
    if (!name || !code) {
      err.textContent = 'Vui lòng nhập Họ tên giáo viên và Mã truy cập nội bộ.';
      err.classList.remove('hidden');
      return;
    }
    const res = verifyAndSaveTeacher({ name, code });
    if (!res.ok) {
      err.textContent = res.error;
      err.classList.remove('hidden');
      return;
    }
    err.classList.add('hidden');
    document.getElementById('tcCode').value = '';
    syncAuthUI();
    closeModal('authModal');
    showToast(`Đã bật Chế độ Giáo viên — ${name}`);
    if (appState.currentView === 'studio') renderActiveSkill();
  });

  const handleLogout = () => {
    logoutUser();
    syncAuthUI();
    closeModal('authModal');
    showToast('Đã đăng xuất tài khoản.');
    if (appState.currentView === 'studio') renderActiveSkill();
  };
  document.getElementById('btnLogoutStudent').addEventListener('click', handleLogout);
  document.getElementById('btnLogoutTeacher').addEventListener('click', handleLogout);
}

// ---------------------------------------------------------------------------
// Progress Modal
// ---------------------------------------------------------------------------

function openProgressModal() {
  const body = document.getElementById('progressModalBody');
  const user = getCurrentUser();
  const grade11 = appState.registry?.grades.find((g) => g.grade === 11);
  const units = grade11 ? grade11.units : [];

  const userBanner = user
    ? `<p style="margin:0 0 14px;font-size:0.88rem;color:var(--text-secondary);">Hồ sơ hiện tại: <strong>${esc(user.name)}</strong> (${esc(user.className)})</p>`
    : `<p style="margin:0 0 14px;font-size:0.88rem;color:var(--text-muted);">Đang lưu tiến độ cục bộ trên trình duyệt này. Bạn có thể đăng nhập hồ sơ học sinh bất cứ lúc nào.</p>`;

  const rows = units
    .map((u) => {
      const up = getUnitProgress(u.id);
      const pct = computeUnitCompletionPercent(u.id, u.stats?.vocabWords || 30);
      const sc = up.scores || {};
      const pills = [
        `Từ vựng: ${up.masteredVocab?.length || 0}/${u.stats?.vocabWords || 30}`,
        sc.grammar ? `Ngữ pháp: ${sc.grammar.correct}/${sc.grammar.total}` : null,
        sc.listening ? `Nghe: ${sc.listening.correct}/${sc.listening.total}` : null,
        sc.reading ? `Đọc: ${sc.reading.correct}/${sc.reading.total}` : null,
      ]
        .filter(Boolean)
        .join(' • ');

      return `
        <div class="progress-row-item">
          <div>
            <div style="font-weight:800;color:var(--navy-950);font-size:0.9rem;">Unit ${u.unitNumber}: ${esc(u.title)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);">${esc(pills || 'Chưa bắt đầu luyện tập')}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="font-weight:800;color:var(--cobalt-700);font-size:0.92rem;">${pct}%</div>
            <button type="button" class="footer-link-btn" data-jump-unit="${esc(u.id)}" style="font-size:0.76rem;">Vào học →</button>
          </div>
        </div>
      `;
    })
    .join('');

  body.innerHTML = userBanner + rows;
  body.querySelectorAll('[data-jump-unit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal('progressModal');
      openUnitStudio(11, btn.dataset.jumpUnit);
    });
  });
  openModal('progressModal');
}

// ---------------------------------------------------------------------------
// VIEW 1: MASTER COMMAND STAGE
// ---------------------------------------------------------------------------

function renderGradeTabs() {
  const container = document.getElementById('gradeTabs');
  if (!appState.registry) return;

  container.innerHTML = appState.registry.grades
    .map((g) => {
      const active = g.grade === appState.activeGrade ? 'active' : '';
      const countText = g.units.length > 0 ? `${g.units.length} Unit` : 'Mở rộng';
      return `
        <button type="button" class="grade-tab ${active}" data-grade="${g.grade}" role="tab" aria-selected="${g.grade === appState.activeGrade}">
          <span>Khối ${g.grade}</span>
          <span class="grade-count">${countText}</span>
        </button>
      `;
    })
    .join('');

  container.querySelectorAll('.grade-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.activeGrade = Number(btn.dataset.grade);
      renderGradeTabs();
      renderUnitGrid();
    });
  });
}

function renderUnitGrid() {
  const grid = document.getElementById('unitGrid');
  const gradeObj = appState.registry?.grades.find((g) => g.grade === appState.activeGrade);
  if (!gradeObj) return;

  const q = appState.searchQuery.trim().toLowerCase();
  const filtered = gradeObj.units.filter((u) => {
    if (!q) return true;
    return (
      `unit ${u.unitNumber}`.includes(q) ||
      u.title.toLowerCase().includes(q) ||
      (u.grammarTopic || '').toLowerCase().includes(q)
    );
  });

  if (gradeObj.units.length === 0) {
    grid.innerHTML = `
      <div class="grade-empty-card">
        <h3>${esc(gradeObj.label)} — Sẵn sàng mở rộng tức thì</h3>
        <p>Hệ thống đã chuẩn bị sẵn thư mục <code>data/grade${gradeObj.grade}/</code> và <code>audio/grade${gradeObj.grade}/</code>. Thầy cô chỉ cần nạp file Word (.docx) bằng 1 câu lệnh duy nhất để tự động lên web đầy đủ 6 kỹ năng:</p>
        <div class="cmd-snippet">python scripts/import_docx.py --docx "Unit_1_Grade_${gradeObj.grade}.docx" --grade ${gradeObj.grade} --unit 1 --audio "audio/grade${gradeObj.grade}/Unit_1.mp3"</div>
      </div>
    `;
    return;
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="grade-empty-card">
        <h3>Không tìm thấy chuyên đề phù hợp</h3>
        <p>Thử tìm theo số Unit (ví dụ: Unit 4, Unit 8) hoặc tên chủ đề (ASEAN, Global Warming, Cleft Sentences...).</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((u) => {
      const pct = computeUnitCompletionPercent(u.id, u.stats?.vocabWords || 30);
      const numStr = String(u.unitNumber).padStart(2, '0');
      return `
        <article class="unit-card" data-unit-id="${esc(u.id)}" tabindex="0" role="button" aria-label="Mở Unit ${u.unitNumber}: ${esc(u.title)}">
          <div>
            <div class="unit-card-top">
              <div class="unit-number-display">
                <span>GLOBAL SUCCESS ${gradeObj.grade}</span>
                UNIT ${numStr}
              </div>
              <span class="unit-status-pill">6 kỹ năng • MP3</span>
            </div>
            <h3 class="unit-card-title">${esc(u.title)}</h3>
            <p class="unit-card-grammar">Ngữ pháp: ${esc(u.grammarTopic || 'Chuyên đề tổng hợp')}</p>
            <div class="unit-card-meta">
              <span class="meta-chip">${u.stats?.vocabWords || 30} từ IPA</span>
              <span class="meta-chip">${u.stats?.listeningQuestions || 15} câu Nghe</span>
              <span class="meta-chip">${u.stats?.readingQuestions || 18} câu Đọc</span>
            </div>
          </div>
          <div class="unit-card-footer">
            <div class="unit-progress-row">
              <span>Tiến độ hoàn thành</span>
              <span>${pct}%</span>
            </div>
            <div class="unit-progress-bar">
              <div class="unit-progress-fill" style="width:${pct}%"></div>
            </div>
            <div class="unit-enter-link">
              <span>Vào học ngay</span>
              <span aria-hidden="true">→</span>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  const cards = grid.querySelectorAll('.unit-card');
  attach3DTilt(cards);
  cards.forEach((card) => {
    const enter = () => openUnitStudio(appState.activeGrade, card.dataset.unitId);
    card.addEventListener('click', enter);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        enter();
      }
    });
  });
}

function updateHeroStatsAndResume() {
  if (!appState.registry) return;
  let totalUnits = 0;
  let totalVocab = 0;
  let totalListening = 0;
  let totalReading = 0;

  for (const g of appState.registry.grades) {
    totalUnits += g.units.length;
    for (const u of g.units) {
      totalVocab += u.stats?.vocabWords || 0;
      totalListening += u.stats?.listeningQuestions || 0;
      totalReading += u.stats?.readingQuestions || 0;
    }
  }

  document.getElementById('statUnits').textContent = String(totalUnits).padStart(2, '0');
  document.getElementById('statVocab').textContent = String(totalVocab);
  document.getElementById('statListening').textContent = String(totalListening);
  document.getElementById('statReading').textContent = String(totalReading);

  const last = getLastUnit();
  const resumeBtn = document.getElementById('btnResumeUnit');
  if (last && resumeBtn) {
    const g = appState.registry.grades.find((x) => x.grade === last.grade);
    const u = g?.units.find((x) => x.id === last.unitId);
    if (u) {
      resumeBtn.textContent = `Tiếp tục Unit ${u.unitNumber} →`;
      resumeBtn.classList.remove('hidden');
      resumeBtn.onclick = () => openUnitStudio(last.grade, last.unitId);
    }
  }
}

function showStageView() {
  cleanupAudioAndTimers();
  appState.currentView = 'stage';
  document.getElementById('viewStudio').classList.add('hidden');
  document.getElementById('viewStage').classList.remove('hidden');
  renderUnitGrid();
  updateHeroStatsAndResume();
  glideScrollTo(0);
}

// ---------------------------------------------------------------------------
// VIEW 2: 6-SKILL LEARNING STUDIO
// ---------------------------------------------------------------------------

async function openUnitStudio(grade, unitId, skill = 'vocabulary') {
  const gradeObj = appState.registry?.grades.find((g) => g.grade === grade);
  const unitMeta = gradeObj?.units.find((u) => u.id === unitId);
  if (!unitMeta) return;

  cleanupAudioAndTimers();
  appState.activeGrade = grade;
  appState.currentUnitMeta = unitMeta;
  appState.activeSkill = skill;
  appState.vocabSubTab = 'reference';
  appState.flashcardIndex = 0;
  appState.flashcardFlipped = false;
  appState.readingPassageIdx = 0;

  try {
    const unitData = await loadUnitData(unitMeta.dataFile);
    appState.currentUnitData = unitData;
    setLastUnit(grade, unitId);

    appState.currentView = 'studio';
    document.getElementById('viewStage').classList.add('hidden');
    document.getElementById('viewStudio').classList.remove('hidden');

    // Populate studio subbar
    document.getElementById('studioGradeTag').textContent = `TIẾNG ANH ${grade}`;
    const sel = document.getElementById('studioUnitSelect');
    sel.innerHTML = gradeObj.units
      .map(
        (u) =>
          `<option value="${esc(u.id)}" ${u.id === unitId ? 'selected' : ''}>Unit ${u.unitNumber}: ${esc(u.title)}</option>`
      )
      .join('');

    syncStudioProgressPill();
    syncSkillTabsUI();
    renderStudioBanner();
    renderActiveSkill();
    glideScrollTo(0);
  } catch (err) {
    console.error(err);
    showToast(`Lỗi tải chuyên đề: ${err.message}`);
  }
}

function syncStudioProgressPill() {
  if (!appState.currentUnitMeta) return;
  const pct = computeUnitCompletionPercent(
    appState.currentUnitMeta.id,
    appState.currentUnitMeta.stats?.vocabWords || 30
  );
  document.getElementById('studioUnitProgress').textContent = `Tiến độ: ${pct}%`;
}

function syncSkillTabsUI() {
  document.querySelectorAll('#skillTabs .skill-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.skill === appState.activeSkill);
  });
}

function renderStudioBanner() {
  const u = appState.currentUnitData;
  const prefs = getSpeechPreferences();
  const banner = document.getElementById('studioUnitBanner');
  banner.innerHTML = `
    <div>
      <div class="banner-kicker">${esc(u.schoolInfo)} • ${esc(u.academicYear)}</div>
      <h2 class="banner-title">Unit ${u.unitNumber}: ${esc(u.title)}</h2>
      <p class="banner-grammar">Trọng tâm Ngữ pháp: <strong>${esc(u.grammarTopic || u.grammar?.topic || '')}</strong></p>
    </div>
    <div class="banner-speech-bar" aria-label="Cài đặt giọng đọc mẫu">
      <span class="speech-bar-label">Giọng đọc mẫu:</span>
      <button type="button" class="seg-btn ${prefs.accent === 'en-US' ? 'active' : ''}" data-set-accent="en-US">US (Mỹ)</button>
      <button type="button" class="seg-btn ${prefs.accent === 'en-GB' ? 'active' : ''}" data-set-accent="en-GB">UK (Anh)</button>
      <button type="button" class="seg-btn ${prefs.speed === 'normal' ? 'active' : ''}" data-set-speed="normal">Chuẩn 0.95x</button>
      <button type="button" class="seg-btn ${prefs.speed === 'slow' ? 'active' : ''}" data-set-speed="slow">Chậm 0.72x</button>
    </div>
  `;

  banner.querySelectorAll('[data-set-accent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSpeechPreferences({ accent: btn.dataset.setAccent });
      renderStudioBanner();
      showToast(`Đã chọn giọng đọc ${btn.dataset.setAccent === 'en-US' ? 'Anh - Mỹ (US)' : 'Anh - Anh (UK)'}`);
    });
  });

  banner.querySelectorAll('[data-set-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSpeechPreferences({ speed: btn.dataset.setSpeed });
      renderStudioBanner();
      showToast(`Tốc độ đọc mẫu: ${btn.dataset.setSpeed === 'slow' ? 'Chậm (0.72x)' : 'Chuẩn (0.95x)'}`);
    });
  });
}

function renderActiveSkill() {
  cleanupAudioAndTimers();
  const stage = document.getElementById('skillStage');
  stage.innerHTML = '';

  switch (appState.activeSkill) {
    case 'vocabulary':
      renderVocabularySkill(stage);
      break;
    case 'grammar':
      renderGrammarSkill(stage);
      break;
    case 'listening':
      renderListeningSkill(stage);
      break;
    case 'reading':
      renderReadingSkill(stage);
      break;
    case 'writing':
      renderWritingSkill(stage);
      break;
    case 'speaking':
      renderSpeakingSkill(stage);
      break;
  }
}

// ---------------------------------------------------------------------------
// SKILL 1: VOCABULARY + IPA + US / UK / SLOW + FLASHCARDS + 5 EXERCISES
// ---------------------------------------------------------------------------

function getAllVocabDeck(unitData) {
  const v = unitData.vocabulary;
  return [
    ...v.topicVocabulary.map((x) => ({ ...x, category: 'Topic Vocabulary' })),
    ...v.phrasalVerbs.map((x) => ({ ...x, category: 'Phrasal Verb' })),
    ...v.prepositionalPhrases.map((x) => ({ ...x, category: 'Prepositional Phrase' })),
  ];
}

function renderVocabularySkill(container) {
  const u = appState.currentUnitData;
  const deck = getAllVocabDeck(u);
  const up = getUnitProgress(u.id);
  const masteredSet = new Set(up.masteredVocab || []);

  const subBar = document.createElement('div');
  subBar.className = 'sub-tabs';
  subBar.innerHTML = `
    <button type="button" class="sub-tab-btn ${appState.vocabSubTab === 'reference' ? 'active' : ''}" data-vtab="reference">Bảng từ &amp; Phiên âm IPA (${deck.length})</button>
    <button type="button" class="sub-tab-btn ${appState.vocabSubTab === 'flashcards' ? 'active' : ''}" data-vtab="flashcards">Thẻ lật 3D Flashcards</button>
    <button type="button" class="sub-tab-btn ${appState.vocabSubTab === 'exercises' ? 'active' : ''}" data-vtab="exercises">5 Bài tập Thực hành (A–E)</button>
  `;
  container.appendChild(subBar);

  subBar.querySelectorAll('[data-vtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.vocabSubTab = btn.dataset.vtab;
      container.innerHTML = '';
      renderVocabularySkill(container);
    });
  });

  if (appState.vocabSubTab === 'reference') {
    renderVocabReference(container, u, masteredSet);
  } else if (appState.vocabSubTab === 'flashcards') {
    renderVocabFlashcards(container, u, deck, masteredSet);
  } else {
    renderExerciseSuite(container, u.id, 'vocab', u.vocabulary.exercises, 'PART I • VOCABULARY PRACTICE (EXERCISES A–E)');
  }
}

function renderVocabCardItem(item, unitId, masteredSet) {
  const isM = masteredSet.has(item.word);
  return `
    <div class="vocab-item ${isM ? 'is-mastered' : ''}" data-vword="${esc(item.word)}">
      <div>
        <div class="vocab-head-row">
          <div>
            <span class="vocab-word">${esc(item.word)}</span>
            ${item.pos ? `<span class="vocab-pos">${esc(item.pos)}</span>` : ''}
          </div>
          <button type="button" class="btn-master ${isM ? 'active' : ''}" data-toggle-master="${esc(item.word)}">
            ${isM ? 'Đã thuộc ✓' : 'Đánh dấu thuộc'}
          </button>
        </div>
        ${item.ipa ? `<div class="vocab-ipa">${esc(item.ipa)}</div>` : ''}
        <div class="vocab-meaning">${esc(item.meaning)}</div>
      </div>
      <div class="vocab-controls">
        <div class="audio-btn-group">
          <button type="button" class="btn-speak" data-speak-text="${esc(item.word)}" data-speak-accent="en-US" data-speak-slow="false" title="Đọc giọng Mỹ (US)">${ICON_SPEAKER} US</button>
          <button type="button" class="btn-speak" data-speak-text="${esc(item.word)}" data-speak-accent="en-GB" data-speak-slow="false" title="Đọc giọng Anh (UK)">${ICON_SPEAKER} UK</button>
          <button type="button" class="btn-speak btn-speak-slow" data-speak-text="${esc(item.word)}" data-speak-slow="true" title="Đọc chậm 0.72x">Chậm 0.72x</button>
        </div>
      </div>
    </div>
  `;
}

function bindSpeakAndMasterButtons(scopeEl, unitId) {
  scopeEl.querySelectorAll('[data-speak-text]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      scopeEl.querySelectorAll('.btn-speak.speaking').forEach((x) => x.classList.remove('speaking'));
      btn.classList.add('speaking');
      const text = btn.dataset.speakText;
      const accent = btn.dataset.speakAccent || getSpeechPreferences().accent;
      const slow = btn.dataset.speakSlow === 'true';
      await speakText(text, { accent, slow });
      btn.classList.remove('speaking');
    });
  });

  scopeEl.querySelectorAll('[data-toggle-master]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const word = btn.dataset.toggleMaster;
      const nowMastered = toggleVocabMastered(unitId, word);
      btn.classList.toggle('active', nowMastered);
      btn.textContent = nowMastered ? 'Đã thuộc ✓' : 'Đánh dấu thuộc';
      btn.closest('.vocab-item')?.classList.toggle('is-mastered', nowMastered);
      syncStudioProgressPill();
    });
  });
}

function renderVocabReference(container, u, masteredSet) {
  const v = u.vocabulary;
  const filterQ = appState.vocabSearch.trim().toLowerCase();
  const match = (item) =>
    !filterQ || item.word.toLowerCase().includes(filterQ) || item.meaning.toLowerCase().includes(filterQ);

  const panel1 = document.createElement('div');
  panel1.className = 'panel-card';
  const filteredTopic = v.topicVocabulary.filter(match);
  panel1.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">1. Topic Vocabulary (${filteredTopic.length}/${v.topicVocabulary.length} từ)</h3>
        <p class="panel-sub">Bấm US, UK hoặc Chậm 0.72x trên từng thẻ để nghe phát âm chuẩn kết hợp phiên âm IPA.</p>
      </div>
      <div class="search-box" style="max-width:260px;">
        <svg class="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="6" stroke="currentColor" stroke-width="1.8"/><path d="M13.5 13.5L17 17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <input type="search" id="vocabFilterInput" value="${esc(appState.vocabSearch)}" placeholder="Lọc từ vựng hoặc nghĩa..." />
      </div>
    </div>
    <div class="vocab-grid">
      ${filteredTopic.map((item) => renderVocabCardItem(item, u.id, masteredSet)).join('')}
    </div>
  `;
  container.appendChild(panel1);

  const panel2 = document.createElement('div');
  panel2.className = 'panel-card';
  const filteredPhrV = v.phrasalVerbs.filter(match);
  const filteredPrep = v.prepositionalPhrases.filter(match);
  panel2.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">2. Phrasal Verbs &amp; Prepositional Phrases</h3>
        <p class="panel-sub">${filteredPhrV.length} Cụm động từ • ${filteredPrep.length} Cụm giới từ trọng tâm</p>
      </div>
    </div>
    <div class="vocab-grid">
      ${[...filteredPhrV, ...filteredPrep].map((item) => renderVocabCardItem(item, u.id, masteredSet)).join('')}
    </div>
  `;
  container.appendChild(panel2);

  const panel3 = document.createElement('div');
  panel3.className = 'panel-card';
  panel3.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">3. Word Formation &amp; Word Patterns (${v.wordFormation.length} họ từ)</h3>
        <p class="panel-sub">Nhấn vào từng từ phái sinh để nghe phát âm tức thì.</p>
      </div>
    </div>
    <div class="academic-table-wrap">
      <table class="academic-table">
        <thead>
          <tr>
            <th>Từ gốc (Root)</th>
            <th>Từ phái sinh &amp; Phiên âm IPA</th>
            <th>Cấu trúc đi kèm (Word Patterns)</th>
          </tr>
        </thead>
        <tbody>
          ${v.wordFormation
            .map(
              (wf) => `
            <tr>
              <td>
                <strong>${esc(wf.root)}</strong>
                ${wf.rootPos ? `<span class="vocab-pos">${esc(wf.rootPos)}</span>` : ''}
                <div style="margin-top:5px;">
                  <button type="button" class="btn-speak" data-speak-text="${esc(wf.root)}" data-speak-slow="false">${ICON_SPEAKER} Nghe</button>
                </div>
              </td>
              <td>
                ${wf.derivatives
                  .map(
                    (d) => `
                  <span class="deriv-pill">
                    <span><strong>${esc(d.word)}</strong> ${d.pos ? `(${esc(d.pos)})` : ''} <span style="font-family:var(--font-mono);color:var(--gold-700);font-size:0.78rem;">${esc(d.ipa)}</span></span>
                    <button type="button" data-speak-text="${esc(d.word)}" data-speak-slow="false" title="Nghe phát âm ${esc(d.word)}">${ICON_SPEAKER}</button>
                  </span>
                `
                  )
                  .join('')}
              </td>
              <td>${esc(wf.pattern)}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
  container.appendChild(panel3);

  bindSpeakAndMasterButtons(container, u.id);

  const filterInput = document.getElementById('vocabFilterInput');
  filterInput?.addEventListener('input', (e) => {
    appState.vocabSearch = e.target.value;
    const caret = e.target.selectionStart;
    container.innerHTML = '';
    renderVocabularySkill(container);
    const nextInput = document.getElementById('vocabFilterInput');
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(caret, caret);
    }
  });
}

function renderVocabFlashcards(container, u, deck, masteredSet) {
  if (!deck.length) return;
  const idx = ((appState.flashcardIndex % deck.length) + deck.length) % deck.length;
  appState.flashcardIndex = idx;
  const item = deck[idx];
  const isM = masteredSet.has(item.word);

  const cardPanel = document.createElement('div');
  cardPanel.className = 'panel-card';
  cardPanel.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">Thẻ lật 3D Flashcards — Unit ${u.unitNumber}</h3>
        <p class="panel-sub">Nhấn vào thẻ để lật xem nghĩa tiếng Việt • Đã thuộc ${masteredSet.size}/${deck.length} từ.</p>
      </div>
      <span class="meta-chip">${esc(item.category)}</span>
    </div>
    <div class="flashcard-stage">
      <div class="flashcard-3d ${appState.flashcardFlipped ? 'is-flipped' : ''}" id="activeFlashcard" tabindex="0">
        <div class="flashcard-face flashcard-front">
          <div class="fc-counter">${idx + 1} / ${deck.length}</div>
          <div class="fc-word">${esc(item.word)} ${item.pos ? `<span class="vocab-pos">${esc(item.pos)}</span>` : ''}</div>
          <div class="fc-ipa">${esc(item.ipa || '')}</div>
          <div class="audio-btn-group">
            <button type="button" class="btn-speak" data-speak-text="${esc(item.word)}" data-speak-accent="en-US" data-speak-slow="false">${ICON_SPEAKER} US</button>
            <button type="button" class="btn-speak" data-speak-text="${esc(item.word)}" data-speak-accent="en-GB" data-speak-slow="false">${ICON_SPEAKER} UK</button>
            <button type="button" class="btn-speak btn-speak-slow" data-speak-text="${esc(item.word)}" data-speak-slow="true">Chậm 0.72x</button>
          </div>
          <div style="margin-top:16px;font-size:0.78rem;color:var(--text-muted);">Nhấn vào mặt thẻ để lật xem nghĩa</div>
        </div>
        <div class="flashcard-face flashcard-back">
          <div class="fc-counter">${idx + 1} / ${deck.length} • NGHĨA TIẾNG VIỆT</div>
          <div class="fc-word" style="font-size:1.3rem;">${esc(item.word)}</div>
          <div class="fc-meaning">${esc(item.meaning)}</div>
          <div style="margin-top:16px;font-size:0.78rem;color:var(--text-muted);">Nhấn lại để quay về mặt trước</div>
        </div>
      </div>

      <div class="fc-nav">
        <button type="button" class="btn-outline" id="fcPrev">← Thẻ trước</button>
        <button type="button" class="btn-secondary" id="fcToggleMaster">${isM ? 'Đã thuộc ✓' : 'Đánh dấu đã thuộc'}</button>
        <button type="button" class="btn-primary" id="fcNext">Thẻ tiếp theo →</button>
      </div>
    </div>
  `;
  container.appendChild(cardPanel);
  bindSpeakAndMasterButtons(cardPanel, u.id);

  const fcEl = document.getElementById('activeFlashcard');
  fcEl.addEventListener('click', () => {
    appState.flashcardFlipped = !appState.flashcardFlipped;
    fcEl.classList.toggle('is-flipped', appState.flashcardFlipped);
  });

  document.getElementById('fcPrev').addEventListener('click', () => {
    appState.flashcardIndex = idx - 1;
    appState.flashcardFlipped = false;
    container.innerHTML = '';
    renderVocabularySkill(container);
  });

  document.getElementById('fcNext').addEventListener('click', () => {
    appState.flashcardIndex = idx + 1;
    appState.flashcardFlipped = false;
    container.innerHTML = '';
    renderVocabularySkill(container);
  });

  document.getElementById('fcToggleMaster').addEventListener('click', () => {
    toggleVocabMastered(u.id, item.word);
    syncStudioProgressPill();
    container.innerHTML = '';
    renderVocabularySkill(container);
  });
}

// ---------------------------------------------------------------------------
// SHARED INTERACTIVE EXERCISE SUITE RENDERER (VOCAB A–E & GRAMMAR A–D)
// ---------------------------------------------------------------------------

function renderExerciseSuite(container, unitId, skillKey, exercises, suiteHeading) {
  const teacher = isTeacherMode();
  const wrapper = document.createElement('div');

  const topSummary = document.createElement('div');
  topSummary.className = 'panel-card';
  const totalQ = exercises.reduce((acc, ex) => acc + ex.items.length, 0);
  const saved = getUnitProgress(unitId).scores?.[skillKey];

  topSummary.innerHTML = `
    <div class="panel-head" style="margin-bottom:0;padding-bottom:0;border-bottom:none;">
      <div>
        <h3 class="panel-title">${esc(suiteHeading)}</h3>
        <p class="panel-sub">Tổng cộng ${exercises.length} bài tập (${totalQ} câu). Chấm tự động thông minh, hỗ trợ đối chiếu đáp án chi tiết.</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="score-pill" id="suiteScorePill">${saved ? `Điểm gần nhất: ${saved.correct}/${saved.total} (${saved.percent}%)` : `Chưa chấm • ${totalQ} câu`}</span>
        <button type="button" class="btn-primary" id="btnGradeAllSuite">Chấm điểm tất cả (${totalQ} câu)</button>
        <button type="button" class="btn-outline" id="btnRevealAllSuite">${teacher ? 'Hiện toàn bộ đáp án (GV)' : 'Xem đáp án'}</button>
        <button type="button" class="btn-outline" id="btnResetAllSuite">Làm lại</button>
      </div>
    </div>
  `;
  wrapper.appendChild(topSummary);

  exercises.forEach((ex) => {
    const card = document.createElement('div');
    card.className = 'exercise-card';
    card.dataset.exId = ex.id;

    const bankHtml =
      ex.wordBank && ex.wordBank.length
        ? `<div class="word-bank" aria-label="Ngân hàng từ gợi ý">
            <span style="font-size:0.76rem;font-weight:700;color:var(--text-muted);align-self:center;margin-right:4px;">Word Bank (nhấn để điền):</span>
            ${ex.wordBank.map((w) => `<button type="button" class="bank-chip" data-bank-word="${esc(w)}">${esc(w)}</button>`).join('')}
          </div>`
        : '';

    const itemsHtml = ex.items
      .map((item) => {
        const keyAttr = esc(item.answer || '');
        const starterAttr = esc(item.starter || '');
        if (ex.type === 'inline-choice') {
          return `
            <div class="q-row" data-q-type="inline-choice" data-answer="${keyAttr}">
              <div class="q-prompt"><span class="q-num-badge">${item.number}.</span> ${item.promptHtml}</div>
              <div class="choice-pills">
                ${(item.choices || [])
                  .map((ch) => `<button type="button" class="choice-pill" data-choice-val="${esc(ch)}">${esc(ch)}</button>`)
                  .join('')}
              </div>
              <div class="q-feedback hidden"></div>
            </div>
          `;
        }

        if (ex.type === 'mcq') {
          return `
            <div class="q-row" data-q-type="mcq" data-answer="${keyAttr}">
              <div class="q-prompt"><span class="q-num-badge">Q${item.number}.</span> ${item.promptHtml}</div>
              <div class="mcq-grid">
                ${Object.entries(item.options || {})
                  .map(
                    ([letter, text]) => `
                  <button type="button" class="mcq-opt" data-opt-letter="${esc(letter)}">
                    <span class="mcq-letter">${esc(letter)}.</span>
                    <span>${esc(text)}</span>
                  </button>
                `
                  )
                  .join('')}
              </div>
              <div class="q-feedback hidden"></div>
            </div>
          `;
        }

        const placeholder =
          ex.type === 'mistake'
            ? 'Nhập dạng sửa (VD: Take -> Taking hoặc Taking)'
            : ex.type === 'rewrite'
              ? 'Viết tiếp / viết lại câu hoàn chỉnh...'
              : 'Nhập đáp án của bạn...';

        return `
          <div class="q-row" data-q-type="${esc(ex.type)}" data-answer="${keyAttr}" data-starter="${starterAttr}">
            <div class="q-prompt"><span class="q-num-badge">${item.number}.</span> ${item.promptHtml}</div>
            <div class="q-input-row">
              ${item.starter ? `<span class="q-starter">→ ${esc(item.starter)}</span>` : ''}
              <input type="text" class="q-text-input" placeholder="${placeholder}" autocomplete="off" spellcheck="false" />
            </div>
            <div class="q-feedback hidden"></div>
          </div>
        `;
      })
      .join('');

    card.innerHTML = `
      <div class="exercise-head">
        <h4 class="exercise-title"><span class="exercise-badge">Exercise ${esc(ex.letter)}</span>${esc(ex.title)}</h4>
        <span style="font-size:0.78rem;color:var(--text-muted);font-weight:600;">${ex.items.length} câu</span>
      </div>
      ${bankHtml}
      <div class="q-list">${itemsHtml}</div>
    `;
    wrapper.appendChild(card);
  });

  container.appendChild(wrapper);

  // Track last focused input for 1-click Word Bank fill
  wrapper.querySelectorAll('.q-text-input').forEach((inp) => {
    inp.addEventListener('focus', () => {
      appState.lastFocusedInput = inp;
    });
  });

  wrapper.querySelectorAll('.bank-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const exCard = chip.closest('.exercise-card');
      let target = appState.lastFocusedInput;
      if (!target || !exCard.contains(target)) {
        target = Array.from(exCard.querySelectorAll('.q-text-input')).find((i) => !i.value.trim()) || exCard.querySelector('.q-text-input');
      }
      if (target) {
        target.value = chip.dataset.bankWord;
        target.focus();
      }
    });
  });

  // Inline choice & MCQ selection
  wrapper.querySelectorAll('.choice-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const row = pill.closest('.q-row');
      row.querySelectorAll('.choice-pill').forEach((p) => p.classList.remove('selected'));
      pill.classList.add('selected');
    });
  });

  wrapper.querySelectorAll('.mcq-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      const row = opt.closest('.q-row');
      row.querySelectorAll('.mcq-opt').forEach((o) => o.classList.remove('selected'));
      opt.classList.add('selected');
    });
  });

  const gradeSuite = () => {
    let correct = 0;
    const rows = wrapper.querySelectorAll('.q-row');
    rows.forEach((row) => {
      const qType = row.dataset.qType;
      const ans = row.dataset.answer || '';
      const starter = row.dataset.starter || '';
      const fb = row.querySelector('.q-feedback');
      let userVal = '';

      if (qType === 'inline-choice') {
        userVal = row.querySelector('.choice-pill.selected')?.dataset.choiceVal || '';
      } else if (qType === 'mcq') {
        userVal = row.querySelector('.mcq-opt.selected')?.dataset.optLetter || '';
      } else {
        userVal = row.querySelector('.q-text-input')?.value || '';
      }

      const ok = isAnswerCorrect(userVal, ans, qType, starter);
      row.classList.remove('state-correct', 'state-wrong');
      row.classList.add(ok ? 'state-correct' : 'state-wrong');

      if (qType === 'mcq') {
        row.querySelectorAll('.mcq-opt').forEach((o) => {
          o.classList.remove('opt-correct', 'opt-wrong');
          if (o.dataset.optLetter.toUpperCase() === ans.trim().toUpperCase()) {
            o.classList.add('opt-correct');
          } else if (o.classList.contains('selected') && !ok) {
            o.classList.add('opt-wrong');
          }
        });
      }

      fb.classList.remove('hidden', 'ok', 'err', 'hint');
      if (ok) {
        correct += 1;
        fb.classList.add('ok');
        fb.textContent = `Chính xác! Đáp án: ${ans}`;
      } else {
        fb.classList.add('err');
        fb.textContent = userVal ? `Chưa đúng. Đáp án chuẩn: ${ans}` : `Chưa điền. Đáp án chuẩn: ${ans}`;
      }
    });

    const total = rows.length;
    const savedScore = saveSkillScore(unitId, skillKey, correct, total);
    document.getElementById('suiteScorePill').textContent = `Kết quả: ${correct}/${total} (${savedScore.percent}%)`;
    syncStudioProgressPill();
    showToast(`Đã chấm xong: ${correct}/${total} câu đúng (${savedScore.percent}%)`);
  };

  document.getElementById('btnGradeAllSuite').addEventListener('click', gradeSuite);

  document.getElementById('btnRevealAllSuite').addEventListener('click', () => {
    wrapper.querySelectorAll('.q-row').forEach((row) => {
      const fb = row.querySelector('.q-feedback');
      const ans = row.dataset.answer || '';
      fb.classList.remove('hidden', 'ok', 'err');
      fb.classList.add('hint');
      fb.textContent = `Đáp án chuẩn: ${ans}`;
      if (row.dataset.qType === 'mcq') {
        row.querySelectorAll('.mcq-opt').forEach((o) => {
          o.classList.toggle('opt-correct', o.dataset.optLetter.toUpperCase() === ans.trim().toUpperCase());
        });
      }
    });
    showToast('Đã hiển thị toàn bộ đáp án đối chiếu.');
  });

  document.getElementById('btnResetAllSuite').addEventListener('click', () => {
    wrapper.querySelectorAll('.q-row').forEach((row) => {
      row.classList.remove('state-correct', 'state-wrong');
      row.querySelectorAll('.selected, .opt-correct, .opt-wrong').forEach((el) =>
        el.classList.remove('selected', 'opt-correct', 'opt-wrong')
      );
      const inp = row.querySelector('.q-text-input');
      if (inp) inp.value = '';
      const fb = row.querySelector('.q-feedback');
      if (fb) {
        fb.textContent = '';
        fb.classList.add('hidden');
      }
    });
    showToast('Đã đặt lại bài tập.');
  });
}

// ---------------------------------------------------------------------------
// SKILL 2: GRAMMAR REFERENCE + 4 EXERCISES (A–D)
// ---------------------------------------------------------------------------

function renderGrammarSkill(container) {
  const u = appState.currentUnitData;
  const g = u.grammar;

  const refPanel = document.createElement('div');
  refPanel.className = 'panel-card';

  let refContent = '';
  if (g.referenceNotes && g.referenceNotes.length) {
    refContent += g.referenceNotes.map((htmlStr) => `<p style="margin:0 0 10px;line-height:1.72;">${htmlStr}</p>`).join('');
  }
  if (g.referenceTable && g.referenceTable.headers?.length) {
    refContent += `
      <div class="academic-table-wrap">
        <table class="academic-table">
          <thead>
            <tr>${g.referenceTable.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${g.referenceTable.rows
              .map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`)
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  refPanel.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">A. Grammar Reference — ${esc(g.topic || u.grammarTopic)}</h3>
        <p class="panel-sub">Tóm tắt cấu trúc trọng tâm và ví dụ minh họa chuẩn Global Success.</p>
      </div>
    </div>
    ${refContent}
  `;
  container.appendChild(refPanel);

  renderExerciseSuite(container, u.id, 'grammar', g.exercises, 'B. GRAMMAR PRACTICE (EXERCISES A–D)');
}

// ---------------------------------------------------------------------------
// SKILL 3: LISTENING MP3 PLAYER + 3 SECTIONS (Q1–15) + TAPESCRIPTS
// ---------------------------------------------------------------------------

function renderListeningSkill(container) {
  const u = appState.currentUnitData;
  const L = u.listening;
  const teacher = isTeacherMode();
  const saved = getUnitProgress(u.id).scores?.listening;

  // 1. Custom Academic MP3 Player
  const playerCard = document.createElement('div');
  playerCard.className = 'audio-studio-card';
  playerCard.innerHTML = `
    <div class="audio-studio-top">
      <div>
        <h3 class="audio-title">Audio Luyện Nghe Chuẩn — Unit ${u.unitNumber}: ${esc(u.title)}</h3>
        <p class="audio-sub">File MP3 tích hợp sẵn hướng dẫn thí sinh &amp; khoảng chờ 30 giây trước mỗi Section.</p>
      </div>
      <div class="audio-mode-toggle" role="group" aria-label="Chế độ nghe">
        <button type="button" class="audio-mode-btn ${!appState.listeningExamMode ? 'active' : ''}" data-lmode="practice">Luyện tập (Tua tự do)</button>
        <button type="button" class="audio-mode-btn ${appState.listeningExamMode ? 'active' : ''}" data-lmode="exam">Thi thật (1 lượt nghe)</button>
      </div>
    </div>
    <div class="audio-controls-row">
      <button type="button" class="btn-play-main" id="btnAudioPlay" aria-label="Phát hoặc tạm dừng">${ICON_PLAY}</button>
      <button type="button" class="btn-skip" id="btnAudioBack" ${appState.listeningExamMode ? 'disabled' : ''}>-10s</button>
      <button type="button" class="btn-skip" id="btnAudioFwd" ${appState.listeningExamMode ? 'disabled' : ''}>+10s</button>
      <div class="audio-seek-wrap">
        <input type="range" class="audio-range" id="audioSeekBar" min="0" max="100" value="0" step="0.1" ${appState.listeningExamMode ? 'disabled' : ''} aria-label="Thanh tiến trình âm thanh" />
        <span class="audio-time" id="audioTimeDisplay">00:00 / 00:00</span>
      </div>
      <div class="speed-pills" id="audioSpeedPills">
        <button type="button" class="speed-pill" data-rate="0.75">0.75x</button>
        <button type="button" class="speed-pill" data-rate="0.9">0.9x</button>
        <button type="button" class="speed-pill active" data-rate="1">1.0x</button>
        <button type="button" class="speed-pill" data-rate="1.15">1.15x</button>
      </div>
    </div>
  `;
  container.appendChild(playerCard);

  // Wire HTML5 Audio element
  const audio = new Audio(L.audioFile);
  audio.preload = 'metadata';
  appState.listeningAudio = audio;
  let examFinishedOnce = false;

  const btnPlay = playerCard.querySelector('#btnAudioPlay');
  const btnBack = playerCard.querySelector('#btnAudioBack');
  const btnFwd = playerCard.querySelector('#btnAudioFwd');
  const seekBar = playerCard.querySelector('#audioSeekBar');
  const timeDisp = playerCard.querySelector('#audioTimeDisplay');

  const syncPlayIcon = () => {
    btnPlay.innerHTML = audio.paused ? ICON_PLAY : ICON_PAUSE;
  };

  audio.addEventListener('loadedmetadata', () => {
    timeDisp.textContent = `00:00 / ${formatTime(audio.duration)}`;
  });

  audio.addEventListener('timeupdate', () => {
    if (audio.duration) {
      seekBar.value = String((audio.currentTime / audio.duration) * 100);
      timeDisp.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
    }
  });

  audio.addEventListener('ended', () => {
    syncPlayIcon();
    if (appState.listeningExamMode) {
      examFinishedOnce = true;
      showToast('Đã kết thúc 1 lượt nghe chuẩn phòng thi.');
    }
  });

  btnPlay.addEventListener('click', () => {
    if (appState.listeningExamMode && examFinishedOnce) {
      showToast('Chế độ Thi thật chỉ cho phép nghe 1 lượt. Chuyển sang Luyện tập để nghe lại.');
      return;
    }
    if (audio.paused) {
      audio.play().then(syncPlayIcon).catch(() => showToast('Không thể phát file MP3. Hãy kiểm tra đường dẫn âm thanh.'));
    } else {
      audio.pause();
      syncPlayIcon();
    }
  });

  btnBack.addEventListener('click', () => {
    if (!appState.listeningExamMode) audio.currentTime = Math.max(0, audio.currentTime - 10);
  });
  btnFwd.addEventListener('click', () => {
    if (!appState.listeningExamMode && audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
  });
  seekBar.addEventListener('input', () => {
    if (!appState.listeningExamMode && audio.duration) {
      audio.currentTime = (Number(seekBar.value) / 100) * audio.duration;
    }
  });

  playerCard.querySelectorAll('[data-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playerCard.querySelectorAll('[data-rate]').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      audio.playbackRate = Number(btn.dataset.rate);
    });
  });

  playerCard.querySelectorAll('[data-lmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.listeningExamMode = btn.dataset.lmode === 'exam';
      examFinishedOnce = false;
      playerCard.querySelectorAll('[data-lmode]').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      btnBack.disabled = appState.listeningExamMode;
      btnFwd.disabled = appState.listeningExamMode;
      seekBar.disabled = appState.listeningExamMode;
      if (appState.listeningExamMode) {
        audio.pause();
        audio.currentTime = 0;
        syncPlayIcon();
        showToast('Chế độ Thi thật: Khóa thanh tua, nghe 1 lượt duy nhất.');
      } else {
        showToast('Chế độ Luyện tập: Tự do tua lại và chỉnh tốc độ nghe.');
      }
    });
  });

  // 2. Candidate Instructions
  if (L.instructions?.length) {
    const instPanel = document.createElement('div');
    instPanel.className = 'panel-card';
    instPanel.innerHTML = `
      <details>
        <summary style="cursor:pointer;font-weight:800;color:var(--navy-950);font-size:0.94rem;">Hướng dẫn thí sinh (Candidate Instructions)</summary>
        <ul style="margin:10px 0 0;padding-left:20px;font-size:0.86rem;color:var(--text-secondary);">
          ${L.instructions.map((line) => `<li style="margin-bottom:4px;">${esc(line)}</li>`).join('')}
        </ul>
      </details>
    `;
    container.appendChild(instPanel);
  }

  // 3. Section 1 (Notes Completion Q1–5)
  const s1Panel = document.createElement('div');
  s1Panel.className = 'panel-card';
  s1Panel.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">${esc(L.section1.title)}</h3>
        <p class="panel-sub">${esc(L.section1.prompt)}</p>
      </div>
    </div>
    <div class="q-list">
      ${L.section1.items
        .map((it) => {
          if (!it.questionNumber) {
            return `<div style="padding:8px 12px;font-weight:700;color:var(--navy-900);background:var(--surface-soft);border-radius:9px;">${esc(it.text)}</div>`;
          }
          const formatted = esc(it.text).replace(
            /(?:\(\d+\)\s*)?_{3,}/,
            `<input type="text" class="inline-blank-input l-s1-input" data-qnum="${it.questionNumber}" data-answer="${esc(it.answer)}" placeholder="(${it.questionNumber})" autocomplete="off" spellcheck="false" />`
          );
          return `
            <div class="q-row l-q-row" data-qnum="${it.questionNumber}" data-answer="${esc(it.answer)}">
              <div class="q-prompt" style="margin-bottom:0;line-height:2;">${formatted}</div>
              <div class="q-feedback hidden"></div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
  container.appendChild(s1Panel);

  // 4. Section 2 (MCQ Q6–10)
  const s2Panel = document.createElement('div');
  s2Panel.className = 'panel-card';
  s2Panel.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">${esc(L.section2.title)}</h3>
        <p class="panel-sub">${esc(L.section2.prompt)}</p>
      </div>
    </div>
    <div class="q-list">
      ${L.section2.questions
        .map(
          (q) => `
        <div class="q-row l-q-row" data-q-type="mcq" data-qnum="${q.number}" data-answer="${esc(q.answer)}">
          <div class="q-prompt"><span class="q-num-badge">${q.number}.</span> ${esc(q.question)}</div>
          <div class="mcq-grid">
            ${Object.entries(q.options || {})
              .map(
                ([letter, txt]) => `
              <button type="button" class="mcq-opt" data-opt-letter="${esc(letter)}">
                <span class="mcq-letter">${esc(letter)}.</span>
                <span>${esc(txt)}</span>
              </button>
            `
              )
              .join('')}
          </div>
          <div class="q-feedback hidden"></div>
        </div>
      `
        )
        .join('')}
    </div>
  `;
  container.appendChild(s2Panel);

  s2Panel.querySelectorAll('.mcq-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      const row = opt.closest('.q-row');
      row.querySelectorAll('.mcq-opt').forEach((o) => o.classList.remove('selected'));
      opt.classList.add('selected');
    });
  });

  // 5. Section 3 (Summary Completion Q11–15)
  const s3Panel = document.createElement('div');
  s3Panel.className = 'panel-card';
  const summaryHtml = esc(L.section3.summary).replace(/\((\d+)\)\s*_{3,}/g, (_, numStr) => {
    const ans = L.section3.answers?.[numStr] || '';
    return `<strong>(${numStr})</strong><input type="text" class="inline-blank-input l-s3-input" data-qnum="${numStr}" data-answer="${esc(ans)}" placeholder="Câu ${numStr}" autocomplete="off" spellcheck="false" />`;
  });

  s3Panel.innerHTML = `
    <div class="panel-head">
      <div>
        <h3 class="panel-title">${esc(L.section3.title)}</h3>
        <p class="panel-sub">${esc(L.section3.prompt)}</p>
      </div>
    </div>
    <div class="summary-cloze-box">${summaryHtml}</div>
    <div id="s3AnswerSummary" class="q-feedback hint hidden" style="margin-top:12px;"></div>
  `;
  container.appendChild(s3Panel);

  // 6. Grading & Tapescript Footer Panel
  const actionPanel = document.createElement('div');
  actionPanel.className = 'panel-card';
  actionPanel.innerHTML = `
    <div class="exercise-actions" style="margin-top:0;padding-top:0;border-top:none;">
      <span class="score-pill" id="listenScorePill">${saved ? `Điểm Nghe gần nhất: ${saved.correct}/${saved.total} (${saved.percent}%)` : 'Tổng 15 câu Nghe (Section 1–3)'}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn-primary" id="btnGradeListening">Chấm điểm Nghe (15 câu)</button>
        <button type="button" class="btn-secondary" id="btnToggleTapescript">${teacher ? 'Ẩn/Hiện Tapescript (GV)' : 'Xem Tapescript đối chiếu'}</button>
        <button type="button" class="btn-outline" id="btnResetListening">Làm lại</button>
      </div>
    </div>
    <div class="tapescript-box ${teacher ? '' : 'hidden'}" id="tapescriptBox">
      ${['section1', 'section2', 'section3']
        .map((key, idx) => {
          const ts = L.tapescripts?.[key];
          if (!ts) return '';
          return `
            <div class="ts-section">
              <div style="font-weight:800;color:var(--navy-950);margin-bottom:4px;">Tapescript • Section ${idx + 1}</div>
              <div class="ts-narrator">${esc(ts.narrator)}</div>
              ${(ts.dialogue || [])
                .map((turn) => `<div class="ts-turn"><span class="ts-speaker">${esc(turn.speaker)}:</span>${esc(turn.text)}</div>`)
                .join('')}
            </div>
          `;
        })
        .join('')}
    </div>
  `;
  container.appendChild(actionPanel);

  actionPanel.querySelector('#btnToggleTapescript').addEventListener('click', () => {
    actionPanel.querySelector('#tapescriptBox').classList.toggle('hidden');
  });

  actionPanel.querySelector('#btnGradeListening').addEventListener('click', () => {
    let correct = 0;
    let total = 0;

    // Grade Section 1
    s1Panel.querySelectorAll('.l-s1-input').forEach((inp) => {
      total += 1;
      const ans = inp.dataset.answer || '';
      const ok = isAnswerCorrect(inp.value, ans, 'fill');
      inp.classList.remove('ok', 'err');
      inp.classList.add(ok ? 'ok' : 'err');
      const row = inp.closest('.q-row');
      row.classList.remove('state-correct', 'state-wrong');
      row.classList.add(ok ? 'state-correct' : 'state-wrong');
      const fb = row.querySelector('.q-feedback');
      fb.classList.remove('hidden', 'ok', 'err');
      fb.classList.add(ok ? 'ok' : 'err');
      fb.textContent = ok ? `Chính xác! (${ans})` : `Đáp án đúng: ${ans}`;
      if (ok) correct += 1;
    });

    // Grade Section 2
    s2Panel.querySelectorAll('.l-q-row').forEach((row) => {
      total += 1;
      const ans = row.dataset.answer || '';
      const selected = row.querySelector('.mcq-opt.selected')?.dataset.optLetter || '';
      const ok = selected.toUpperCase() === ans.trim().toUpperCase();
      row.classList.remove('state-correct', 'state-wrong');
      row.classList.add(ok ? 'state-correct' : 'state-wrong');
      row.querySelectorAll('.mcq-opt').forEach((o) => {
        o.classList.remove('opt-correct', 'opt-wrong');
        if (o.dataset.optLetter.toUpperCase() === ans.trim().toUpperCase()) o.classList.add('opt-correct');
        else if (o.classList.contains('selected') && !ok) o.classList.add('opt-wrong');
      });
      const fb = row.querySelector('.q-feedback');
      fb.classList.remove('hidden', 'ok', 'err');
      fb.classList.add(ok ? 'ok' : 'err');
      fb.textContent = ok ? `Chính xác! (${ans})` : `Đáp án đúng: ${ans}`;
      if (ok) correct += 1;
    });

    // Grade Section 3
    const s3Report = [];
    s3Panel.querySelectorAll('.l-s3-input').forEach((inp) => {
      total += 1;
      const ans = inp.dataset.answer || '';
      const ok = isAnswerCorrect(inp.value, ans, 'fill');
      inp.classList.remove('ok', 'err');
      inp.classList.add(ok ? 'ok' : 'err');
      if (ok) correct += 1;
      s3Report.push(`(${inp.dataset.qnum}) ${ans}`);
    });
    const s3Sum = s3Panel.querySelector('#s3AnswerSummary');
    s3Sum.classList.remove('hidden');
    s3Sum.textContent = `Đáp án Section 3: ${s3Report.join('  •  ')}`;

    const sc = saveSkillScore(u.id, 'listening', correct, total);
    document.getElementById('listenScorePill').textContent = `Kết quả Nghe: ${correct}/${total} (${sc.percent}%)`;
    syncStudioProgressPill();
    showToast(`Hoàn thành bài Nghe: ${correct}/${total} câu đúng (${sc.percent}%)`);
  });

  actionPanel.querySelector('#btnResetListening').addEventListener('click', () => {
    container.innerHTML = '';
    renderListeningSkill(container);
    showToast('Đã đặt lại bài Nghe.');
  });
}

// ---------------------------------------------------------------------------
// SKILL 4: READING COMPREHENSION (2 PASSAGES, 18 MCQs, SPLIT-PANE)
// ---------------------------------------------------------------------------

function formatPassageParagraph(rawHtml) {
  return rawHtml.replace(/\[(I|II|III|IV)\]/g, '<span class="insert-marker">[$1]</span>');
}

function renderReadingSkill(container) {
  const u = appState.currentUnitData;
  const passages = u.reading.passages || [];
  if (!passages.length) return;

  const teacher = isTeacherMode();
  const saved = getUnitProgress(u.id).scores?.reading;
  const activeIdx = Math.min(appState.readingPassageIdx, passages.length - 1);
  const ps = passages[activeIdx];

  // Store user selections in memory across passage switches
  if (!u._readingSelections) u._readingSelections = {};

  const toolbar = document.createElement('div');
  toolbar.className = 'panel-card';
  toolbar.style.padding = '14px 18px';
  toolbar.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
      <div class="sub-tabs" style="margin-bottom:0;">
        ${passages
          .map(
            (p, idx) =>
              `<button type="button" class="sub-tab-btn ${idx === activeIdx ? 'active' : ''}" data-pidx="${idx}">Bài đọc ${p.number} (${p.questions.length} câu)</button>`
          )
          .join('')}
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn-outline" id="btnFontMinus" style="padding:6px 11px;">A-</button>
        <button type="button" class="btn-outline" id="btnFontPlus" style="padding:6px 11px;">A+</button>
        <span class="score-pill" id="readScorePill">${saved ? `Điểm Đọc: ${saved.correct}/${saved.total} (${saved.percent}%)` : '18 câu đọc hiểu'}</span>
        <button type="button" class="btn-primary" id="btnGradeReading">Chấm điểm bài đọc</button>
        <button type="button" class="btn-outline" id="btnRevealReading">${teacher ? 'Hiện đáp án (GV)' : 'Xem đáp án'}</button>
      </div>
    </div>
  `;
  container.appendChild(toolbar);

  const split = document.createElement('div');
  split.className = 'reading-split';
  split.innerHTML = `
    <article class="passage-pane" id="readingPassagePane" style="font-size:${(0.95 * appState.readingFontScale).toFixed(2)}rem;">
      <div class="banner-kicker">PASSAGE ${ps.number} • ${ps.questions.length} QUESTIONS</div>
      <h3 class="passage-title">${esc(ps.title)}</h3>
      <p style="font-size:0.82rem;color:var(--text-muted);margin:0 0 14px;">${esc(ps.instruction)}</p>
      <div class="passage-body">
        ${ps.paragraphsHtml.map((pHtml) => `<p>${formatPassageParagraph(pHtml)}</p>`).join('')}
      </div>
      ${ps.source ? `<div class="passage-source">${esc(ps.source)}</div>` : ''}
    </article>

    <div class="panel-card" style="margin-bottom:0;" id="readingQuestionsPane">
      <div class="panel-head">
        <h3 class="panel-title">Câu hỏi Bài đọc ${ps.number} (Q${ps.questions[0]?.number}–Q${ps.questions[ps.questions.length - 1]?.number})</h3>
      </div>
      <div class="q-list">
        ${ps.questions
          .map((q) => {
            const chosen = u._readingSelections[q.number] || '';
            return `
              <div class="q-row r-q-row" data-qnum="${q.number}" data-answer="${esc(q.answer)}">
                <div class="q-prompt"><span class="q-num-badge">Question ${q.number}:</span> ${q.questionHtml}</div>
                <div class="mcq-grid" style="grid-template-columns:1fr;">
                  ${Object.entries(q.options || {})
                    .map(
                      ([letter, txt]) => `
                    <button type="button" class="mcq-opt ${chosen === letter ? 'selected' : ''}" data-opt-letter="${esc(letter)}">
                      <span class="mcq-letter">${esc(letter)}.</span>
                      <span>${esc(txt)}</span>
                    </button>
                  `
                    )
                    .join('')}
                </div>
                <div class="q-feedback hidden"></div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
  container.appendChild(split);

  toolbar.querySelectorAll('[data-pidx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.readingPassageIdx = Number(btn.dataset.pidx);
      container.innerHTML = '';
      renderReadingSkill(container);
    });
  });

  toolbar.querySelector('#btnFontMinus').addEventListener('click', () => {
    appState.readingFontScale = Math.max(0.85, appState.readingFontScale - 0.08);
    document.getElementById('readingPassagePane').style.fontSize = `${(0.95 * appState.readingFontScale).toFixed(2)}rem`;
  });
  toolbar.querySelector('#btnFontPlus').addEventListener('click', () => {
    appState.readingFontScale = Math.min(1.25, appState.readingFontScale + 0.08);
    document.getElementById('readingPassagePane').style.fontSize = `${(0.95 * appState.readingFontScale).toFixed(2)}rem`;
  });

  split.querySelectorAll('.mcq-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      const row = opt.closest('.r-q-row');
      const qnum = Number(row.dataset.qnum);
      row.querySelectorAll('.mcq-opt').forEach((o) => o.classList.remove('selected'));
      opt.classList.add('selected');
      u._readingSelections[qnum] = opt.dataset.optLetter;
    });
  });

  const applyVisualGrades = (revealOnly = false) => {
    split.querySelectorAll('.r-q-row').forEach((row) => {
      const ans = (row.dataset.answer || '').trim().toUpperCase();
      const selected = row.querySelector('.mcq-opt.selected')?.dataset.optLetter || '';
      const ok = selected.toUpperCase() === ans;
      const fb = row.querySelector('.q-feedback');

      row.querySelectorAll('.mcq-opt').forEach((o) => {
        o.classList.remove('opt-correct', 'opt-wrong');
        if (o.dataset.optLetter.toUpperCase() === ans) o.classList.add('opt-correct');
        else if (!revealOnly && o.classList.contains('selected') && !ok) o.classList.add('opt-wrong');
      });

      fb.classList.remove('hidden', 'ok', 'err', 'hint');
      if (revealOnly) {
        fb.classList.add('hint');
        fb.textContent = `Đáp án chuẩn: ${ans}`;
      } else {
        row.classList.remove('state-correct', 'state-wrong');
        row.classList.add(ok ? 'state-correct' : 'state-wrong');
        fb.classList.add(ok ? 'ok' : 'err');
        fb.textContent = ok ? `Chính xác! (${ans})` : `Đáp án đúng: ${ans}`;
      }
    });
  };

  toolbar.querySelector('#btnGradeReading').addEventListener('click', () => {
    applyVisualGrades(false);
    // Compute combined score across all 18 reading questions
    let total = 0;
    let correct = 0;
    passages.forEach((p) => {
      p.questions.forEach((q) => {
        total += 1;
        if ((u._readingSelections[q.number] || '').toUpperCase() === (q.answer || '').trim().toUpperCase()) {
          correct += 1;
        }
      });
    });
    const sc = saveSkillScore(u.id, 'reading', correct, total);
    document.getElementById('readScorePill').textContent = `Tổng Đọc (2 bài): ${correct}/${total} (${sc.percent}%)`;
    syncStudioProgressPill();
    showToast(`Đã chấm Đọc hiểu: ${correct}/${total} câu đúng (${sc.percent}%)`);
  });

  toolbar.querySelector('#btnRevealReading').addEventListener('click', () => {
    applyVisualGrades(true);
    showToast(`Đã hiển thị đáp án Bài đọc ${ps.number}.`);
  });
}

// ---------------------------------------------------------------------------
// SKILL 5: WRITING STUDIO (LIVE WORD COUNTER + AUTO-SAVE + SAMPLE + AUDIO)
// ---------------------------------------------------------------------------

function parseWordRange(metaStr) {
  const m = String(metaStr || '').match(/(\d+)\s*[–-]\s*(\d+)/);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  return { min: 120, max: 180 };
}

function renderWritingSkill(container) {
  const u = appState.currentUnitData;
  const tasks = u.writing.tasks || [];
  const up = getUnitProgress(u.id);
  const teacher = isTeacherMode();

  tasks.forEach((task) => {
    const range = parseWordRange(task.meta);
    const savedText = up.writingDrafts?.[task.id] || '';
    const wc = countWords(savedText);
    const inRange = wc >= range.min && wc <= range.max;

    const card = document.createElement('div');
    card.className = 'writing-task-card';
    card.innerHTML = `
      <div class="panel-head">
        <div>
          <span class="exercise-badge">TASK ${task.number}</span>
          <span style="font-size:0.84rem;font-weight:700;color:var(--cobalt-700);">${esc(task.meta)}</span>
          <h3 class="panel-title" style="margin-top:6px;">${esc(task.prompt)}</h3>
        </div>
      </div>
      ${task.outline ? `<div class="writing-outline">${esc(task.outline)}</div>` : ''}
      <textarea class="writing-textarea" data-task-id="${esc(task.id)}" placeholder="Nhập bài viết của bạn tại đây... Hệ thống tự động lưu nháp và đếm từ theo thời gian thực.">${esc(savedText)}</textarea>
      <div class="writing-meta-bar">
        <span class="wc-pill ${inRange ? 'in-range' : ''}" data-wc-pill="${esc(task.id)}">
          ${wc} từ • Mục tiêu ${range.min}–${range.max} từ ${inRange ? '• Đạt chuẩn ✓' : ''}
        </span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-secondary" data-toggle-sample="${esc(task.id)}">${teacher ? 'Ẩn/Hiện Bài mẫu (GV)' : 'Xem bài mẫu đối chiếu'}</button>
          <button type="button" class="btn-outline" data-speak-sample="${esc(task.id)}">${ICON_SPEAKER} Nghe đọc bài mẫu</button>
        </div>
      </div>
      <div class="sample-writing-box ${teacher ? '' : 'hidden'}" data-sample-box="${esc(task.id)}">
        <div style="font-size:0.78rem;font-weight:800;color:var(--cobalt-700);margin-bottom:6px;text-transform:uppercase;letter-spacing:0.05em;">
          Sample Writing — Task ${task.number} (${countWords(task.sample)} từ)
        </div>
        <div>${esc(task.sample)}</div>
      </div>
    `;
    container.appendChild(card);

    const ta = card.querySelector('.writing-textarea');
    const pill = card.querySelector(`[data-wc-pill="${task.id}"]`);
    ta.addEventListener('input', () => {
      const n = countWords(ta.value);
      const ok = n >= range.min && n <= range.max;
      pill.classList.toggle('in-range', ok);
      pill.textContent = `${n} từ • Mục tiêu ${range.min}–${range.max} từ ${ok ? '• Đạt chuẩn ✓' : ''}`;
      saveWritingDraft(u.id, task.id, ta.value);
      syncStudioProgressPill();
    });

    card.querySelector(`[data-toggle-sample="${task.id}"]`).addEventListener('click', () => {
      card.querySelector(`[data-sample-box="${task.id}"]`).classList.toggle('hidden');
    });

    card.querySelector(`[data-speak-sample="${task.id}"]`).addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (btn.classList.contains('speaking')) {
        stopSpeaking();
        btn.classList.remove('speaking');
        return;
      }
      btn.classList.add('speaking');
      speakText(task.sample).then(() => btn.classList.remove('speaking'));
    });
  });
}

// ---------------------------------------------------------------------------
// SKILL 6: SPEAKING STUDIO (5 TOPICS + SHADOWING AUDIO + TIMER + RECORDER)
// ---------------------------------------------------------------------------

function renderSpeakingSkill(container) {
  const u = appState.currentUnitData;
  const topics = u.speaking.topics || [];
  const up = getUnitProgress(u.id);
  const doneSet = new Set(up.speakingDone || []);

  // Practice Timer & Browser Voice Recorder Bar
  const bar = document.createElement('div');
  bar.className = 'speaking-practice-bar';
  bar.innerHTML = `
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
      <div>
        <div style="font-size:0.74rem;font-weight:800;color:var(--cobalt-600);text-transform:uppercase;">Đồng hồ luyện nói phòng thi</div>
        <div class="timer-display" id="spTimerDisplay">02:00</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn-outline" data-sp-preset="60">Chuẩn bị 1:00</button>
        <button type="button" class="btn-outline" data-sp-preset="120">Nói 2:00</button>
        <button type="button" class="btn-primary" id="btnSpTimerToggle">Bắt đầu đếm</button>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
      <button type="button" class="btn-secondary" id="btnRecordVoice">Ghi âm tự kiểm tra</button>
      <audio id="spPlaybackAudio" controls class="hidden" style="height:36px;"></audio>
    </div>
  `;
  container.appendChild(bar);

  appState.speakingTimeLeft = 120;
  const disp = bar.querySelector('#spTimerDisplay');
  const toggleBtn = bar.querySelector('#btnSpTimerToggle');

  const stopTimer = () => {
    if (appState.speakingTimerInterval) {
      clearInterval(appState.speakingTimerInterval);
      appState.speakingTimerInterval = null;
    }
    toggleBtn.textContent = 'Bắt đầu đếm';
  };

  bar.querySelectorAll('[data-sp-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopTimer();
      appState.speakingTimeLeft = Number(btn.dataset.spPreset);
      disp.textContent = formatTime(appState.speakingTimeLeft);
    });
  });

  toggleBtn.addEventListener('click', () => {
    if (appState.speakingTimerInterval) {
      stopTimer();
      return;
    }
    if (appState.speakingTimeLeft <= 0) appState.speakingTimeLeft = 120;
    toggleBtn.textContent = 'Tạm dừng';
    appState.speakingTimerInterval = setInterval(() => {
      appState.speakingTimeLeft -= 1;
      disp.textContent = formatTime(Math.max(0, appState.speakingTimeLeft));
      if (appState.speakingTimeLeft <= 0) {
        stopTimer();
        showToast('Hết thời gian luyện nói!');
      }
    }, 1000);
  });

  // Optional Browser Mic Recorder
  const recBtn = bar.querySelector('#btnRecordVoice');
  const playback = bar.querySelector('#spPlaybackAudio');
  recBtn.addEventListener('click', async () => {
    if (appState.mediaRecorder && appState.mediaRecorder.state === 'recording') {
      appState.mediaRecorder.stop();
      recBtn.textContent = 'Ghi âm lại';
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Trình duyệt không hỗ trợ ghi âm trực tiếp.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      appState.recordedChunks = [];
      const mr = new MediaRecorder(stream);
      appState.mediaRecorder = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) appState.recordedChunks.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(appState.recordedChunks, { type: 'audio/webm' });
        if (appState.recordedAudioUrl) URL.revokeObjectURL(appState.recordedAudioUrl);
        appState.recordedAudioUrl = URL.createObjectURL(blob);
        playback.src = appState.recordedAudioUrl;
        playback.classList.remove('hidden');
        showToast('Đã lưu bản ghi âm tạm thời — nhấn nút phát để tự nghe lại.');
      };
      mr.start();
      recBtn.textContent = 'Dừng ghi âm...';
      showToast('Đang ghi âm giọng nói của bạn...');
    } catch {
      showToast('Chưa cấp quyền micro. Bạn vẫn có thể dùng đồng hồ và nghe ý tưởng mẫu bình thường.');
    }
  });

  // 5 Topic Cards
  const grid = document.createElement('div');
  grid.className = 'speaking-grid';
  grid.innerHTML = topics
    .map((tp) => {
      const done = doneSet.has(tp.number);
      return `
        <article class="speaking-card">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
              <span class="exercise-badge">TOPIC ${tp.number}</span>
              <button type="button" class="btn-master ${done ? 'active' : ''}" data-sp-done="${tp.number}">
                ${done ? 'Đã luyện ✓' : 'Đánh dấu đã luyện'}
              </button>
            </div>
            <h3 class="panel-title" style="margin-bottom:12px;">${esc(tp.title)}</h3>
            <ul class="speaking-ideas">
              ${tp.ideas
                .map(
                  (idea) => `
                <li class="speaking-idea-item">
                  <span>${esc(idea)}</span>
                  <button type="button" class="btn-speak" data-speak-text="${esc(idea)}" data-speak-slow="false" title="Nghe phát âm ý tưởng mẫu" style="flex-shrink:0;">${ICON_SPEAKER}</button>
                </li>
              `
                )
                .join('')}
            </ul>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="button" class="btn-outline" data-speak-text="${esc(tp.title + '. ' + tp.ideas.join(' '))}" data-speak-slow="false" style="font-size:0.8rem;padding:6px 12px;">
              ${ICON_SPEAKER} Đọc toàn bộ dàn ý
            </button>
          </div>
        </article>
      `;
    })
    .join('');
  container.appendChild(grid);

  bindSpeakAndMasterButtons(grid, u.id);

  grid.querySelectorAll('[data-sp-done]').forEach((btn) => {
    btn.addEventListener('click', () => {
      markSpeakingPracticed(u.id, Number(btn.dataset.spDone));
      btn.classList.add('active');
      btn.textContent = 'Đã luyện ✓';
      syncStudioProgressPill();
      showToast(`Đã ghi nhận luyện nói Topic ${btn.dataset.spDone}!`);
    });
  });
}

// ---------------------------------------------------------------------------
// INITIALIZATION & EVENT WIRING
// ---------------------------------------------------------------------------

async function initApp() {
  syncAuthUI();
  initAuthModal();

  // Header & Footer navigation (GSAP glide scroll — Luật 13)
  document.getElementById('btnBrandHome').addEventListener('click', (e) => {
    e.preventDefault();
    showStageView();
  });

  document.getElementById('btnOpenAuth').addEventListener('click', () => openModal('authModal'));
  document.getElementById('btnFooterAuth').addEventListener('click', () => openModal('authModal'));
  document.getElementById('btnFooterProgress').addEventListener('click', () => openProgressModal());
  document.getElementById('btnBackTop').addEventListener('click', () => glideScrollTo(0));

  document.querySelectorAll('[data-scroll-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (appState.currentView !== 'stage') showStageView();
      setTimeout(() => glideScrollTo(btn.dataset.scrollTarget), 60);
    });
  });

  document.querySelectorAll('#headerNav .pill-nav-link').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#headerNav .pill-nav-link').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.nav;
      if (target === 'progress') {
        openProgressModal();
        return;
      }
      if (appState.currentView !== 'stage') showStageView();
      if (target === 'stage') glideScrollTo(0);
      if (target === 'grade11') {
        appState.activeGrade = 11;
        renderGradeTabs();
        renderUnitGrid();
        glideScrollTo('#curriculumSection');
      }
      if (target === 'overview') glideScrollTo('#overviewSection');
    });
  });

  // Modal close handlers
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('authModal');
      closeModal('progressModal');
    }
  });

  document.getElementById('btnResetProgress').addEventListener('click', () => {
    if (confirm('Đặt lại toàn bộ điểm số, từ đã thuộc và bản nháp trên trình duyệt này?')) {
      resetAllProgress();
      closeModal('progressModal');
      renderUnitGrid();
      syncStudioProgressPill();
      showToast('Đã đặt lại toàn bộ dữ liệu học tập.');
    }
  });

  // Search box
  document.getElementById('unitSearchInput').addEventListener('input', (e) => {
    appState.searchQuery = e.target.value;
    renderUnitGrid();
  });

  // Studio controls
  document.getElementById('btnBackToStage').addEventListener('click', showStageView);
  document.getElementById('studioUnitSelect').addEventListener('change', (e) => {
    openUnitStudio(appState.activeGrade, e.target.value, appState.activeSkill);
  });
  document.querySelectorAll('#skillTabs .skill-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      appState.activeSkill = tab.dataset.skill;
      syncSkillTabsUI();
      renderActiveSkill();
      glideScrollTo(0);
    });
  });

  // Load curriculum registry (`data/grades.json`)
  try {
    appState.registry = await loadGradesRegistry();
    renderGradeTabs();
    renderUnitGrid();
    updateHeroStatsAndResume();
  } catch (err) {
    console.error(err);
    document.getElementById('unitGrid').innerHTML = `
      <div class="grade-empty-card">
        <h3>Không thể nạp dữ liệu chương trình</h3>
        <p>${esc(err.message)}. Hãy mở trang web qua máy chủ cục bộ (VD: <code>python -m http.server 8080</code>) thay vì mở trực tiếp <code>file://</code>.</p>
      </div>
    `;
  }
}

document.addEventListener('DOMContentLoaded', initApp);
