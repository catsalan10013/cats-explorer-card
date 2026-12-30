import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getDatabase,
  ref,
  onValue,
  set,
  update,
  runTransaction,
  onDisconnect,
  remove,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';

(() => {
  'use strict';

  const DEVICE_ID_KEY = 'cats_device_id_v1';
  const SOUND_KEY = 'cats_sound_enabled_v1';
  const STUDENT_COUNT = 15;
  const MISSIONS = [
    { id: 0, emoji: '👋', title: 'Say Hello!', desc: '勇敢跟老師打招呼', theme: 'orange' },
    { id: 1, emoji: '🗣️', title: 'Speak Out!', desc: '大聲說出英文單字', theme: 'blue' },
    { id: 2, emoji: '🎵', title: 'Sing & Dance!', desc: '開心唱跳英文歌', theme: 'yellow' },
    { id: 3, emoji: '🎨', title: 'Fun Craft!', desc: '完成英語手作任務', theme: 'coral' },
    { id: 4, emoji: '⭐', title: 'Good Listener!', desc: '專心聽講好棒棒', theme: 'teal' },
  ];

  // ---------- Device Identity (Unique per tab / iPad session) ----------
  function getOrCreateDeviceId() {
    try {
      let existing = window.sessionStorage.getItem(DEVICE_ID_KEY);
      if (existing) return existing;
      existing = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      window.sessionStorage.setItem(DEVICE_ID_KEY, existing);
      return existing;
    } catch (_err) {
      return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
  }

  function loadSoundPreference() {
    try {
      return window.localStorage.getItem(SOUND_KEY) !== 'false';
    } catch (_err) {
      return true;
    }
  }

  function saveSoundPreference(enabled) {
    try {
      window.localStorage.setItem(SOUND_KEY, String(enabled));
    } catch (_err) {
      // Ignore storage errors
    }
  }

  const deviceId = getOrCreateDeviceId();

  // ---------- Default Data Factories ----------
  function createRoundId() {
    return `round_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function createEmptyStudent(id) {
    return {
      id,
      name: '',
      stamps: [false, false, false, false, false],
      lockedBy: null,
      lockedAt: null,
      sessionSeq: 1,
    };
  }

  function createFreshRound(roundId = createRoundId()) {
    const students = {};
    for (let i = 1; i <= STUDENT_COUNT; i += 1) {
      students[String(i)] = createEmptyStudent(i);
    }
    return { roundId, createdAt: Date.now(), students };
  }

  function normalizeStudent(raw, id) {
    if (!raw || typeof raw !== 'object') return createEmptyStudent(id);
    const stampsRaw = raw.stamps;
    const stamps = Array.from({ length: MISSIONS.length }, (_, idx) => Boolean(stampsRaw && stampsRaw[idx]));
    return {
      id,
      name: typeof raw.name === 'string' ? raw.name.trim().slice(0, 16) : '',
      stamps,
      lockedBy: typeof raw.lockedBy === 'string' && raw.lockedBy ? raw.lockedBy : null,
      lockedAt: typeof raw.lockedAt === 'number' ? raw.lockedAt : null,
      sessionSeq: Number.isInteger(raw.sessionSeq) && raw.sessionSeq >= 1 ? raw.sessionSeq : 1,
    };
  }

  function normalizeStudentsArray(rawStudents) {
    return Array.from({ length: STUDENT_COUNT }, (_, idx) => {
      const id = idx + 1;
      const entry = rawStudents ? (rawStudents[String(id)] ?? rawStudents[id]) : null;
      return normalizeStudent(entry, id);
    });
  }

  // ---------- Local Reactive State ----------
  const state = {
    roundId: createRoundId(),
    activeId: null,
    soundEnabled: loadSoundPreference(),
    students: Array.from({ length: STUDENT_COUNT }, (_, idx) => createEmptyStudent(idx + 1)),
    historyMap: {},
    dbConnected: false,
    roundLoaded: false,
    disconnectHandles: {}, // slotId -> { lockedByRef, lockedAtRef }
  };

  let certTimerId = null;
  let toastTimerId = null;
  let confirmCallback = null;
  let lastStampAnim = null; // { missionId, starIndex, studentId }
  let isClaimingSlot = false;

  function getActiveStudent() {
    if (!state.activeId) return null;
    return state.students[state.activeId - 1] || null;
  }

  function countStars(student) {
    if (!student) return 0;
    return student.stamps.reduce((sum, done) => sum + (done ? 1 : 0), 0);
  }

  function getDisplayName(student) {
    if (!student) return '小小探險家';
    return student.name ? student.name : `No.${student.id} 小小探險家`;
  }

  function formatToday() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}/${m}/${d}`;
  }

  function formatDateCompact() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  function formatTimeShort(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${mo}/${da} ${hh}:${mm}`;
  }

  function formatTimeFull(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${y}/${mo}/${da} ${hh}:${mm}:${ss}`;
  }

  function historyKeyFor(roundId, student) {
    return `${roundId}_no${student.id}_s${student.sessionSeq}`;
  }

  // ---------- Firebase Setup ----------
  const fbApp = initializeApp(firebaseConfig);
  const db = getDatabase(fbApp);
  const currentRoundRef = ref(db, 'currentRound');
  const historyRef = ref(db, 'history/participants');
  const connectedRef = ref(db, '.info/connected');

  function setSyncBadge(mode, text) {
    syncStatusEl.classList.remove('online', 'offline', 'connecting');
    syncStatusEl.classList.add(mode);
    syncStatusEl.textContent = text;
  }

  function handleFirebaseError(err, actionLabel = '同步') {
    console.error(`[CATS Firebase ${actionLabel}]`, err);
    if (err && (err.code === 'PERMISSION_DENIED' || String(err.message).includes('permission_denied'))) {
      setSyncBadge('offline', '🔴 權限不足');
      showToast('⚠️ Firebase 讀寫權限被拒絕，請檢查 Realtime Database 規則');
    } else {
      showToast(`⚠️ ${actionLabel}失敗，請確認網路連線`);
    }
  }

  // ---------- Disconnect Lock Helpers ----------
  function registerDisconnectLock(slotId) {
    clearLocalDisconnectHandle(slotId);
    const lockedByRef = ref(db, `currentRound/students/${slotId}/lockedBy`);
    const lockedAtRef = ref(db, `currentRound/students/${slotId}/lockedAt`);
    const d1 = onDisconnect(lockedByRef);
    const d2 = onDisconnect(lockedAtRef);
    d1.set(null).catch(() => {});
    d2.set(null).catch(() => {});
    state.disconnectHandles[slotId] = { d1, d2 };
  }

  function clearLocalDisconnectHandle(slotId) {
    const handle = state.disconnectHandles[slotId];
    if (!handle) return;
    handle.d1.cancel().catch(() => {});
    handle.d2.cancel().catch(() => {});
    delete state.disconnectHandles[slotId];
  }

  async function releaseSlotLock(slotId) {
    if (!slotId) return;
    clearLocalDisconnectHandle(slotId);
    const slotRef = ref(db, `currentRound/students/${slotId}`);
    try {
      await runTransaction(slotRef, (cur) => {
        if (!cur) return cur;
        if (cur.lockedBy === deviceId) {
          return { ...cur, lockedBy: null, lockedAt: null };
        }
        return cur;
      });
    } catch (_err) {
      // Best-effort release
    }
  }

  // ---------- History Accumulation ----------
  async function syncParticipantHistory(student, opts = {}) {
    if (!student) return;
    const stars = countStars(student);
    const hasCustomName = Boolean(student.name && student.name.trim() !== '');
    const key = historyKeyFor(state.roundId, student);
    const existing = state.historyMap[key];

    // Record once student has either a custom name or at least 1 star (or already recorded / explicitly redeeming)
    if (!hasCustomName && stars === 0 && !existing && !opts.redeemed) return;

    const now = Date.now();
    const record = {
      key,
      roundId: state.roundId,
      slotNumber: student.id,
      name: hasCustomName ? student.name.trim() : `No.${student.id} 小小探險家`,
      hasCustomName,
      stars: opts.preserveStars && existing ? Math.max(existing.stars || 0, stars) : stars,
      completed: Boolean((existing && existing.completed) || stars === MISSIONS.length),
      redeemed: Boolean((existing && existing.redeemed) || opts.redeemed),
      firstSeenAt: existing && existing.firstSeenAt ? existing.firstSeenAt : now,
      updatedAt: now,
      date: existing && existing.date ? existing.date : formatToday(),
    };

    try {
      await set(ref(db, `history/participants/${key}`), record);
    } catch (err) {
      handleFirebaseError(err, '後台紀錄寫入');
    }
  }

  async function initializeRoundIfNeeded() {
    try {
      await runTransaction(currentRoundRef, (cur) => {
        if (cur && cur.students && cur.roundId) return cur;
        return createFreshRound();
      });
    } catch (err) {
      handleFirebaseError(err, '初始化');
    }
  }

  // ---------- Web Audio API Sound Engine ----------
  const SoundEngine = (() => {
    let ctx = null;

    function getContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) ctx = new AudioCtx();
      return ctx;
    }

    function unlock() {
      const audioCtx = getContext();
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    }

    function playTone({ freq, endFreq, duration = 0.14, type = 'sine', gain = 0.16, startOffset = 0 }) {
      if (!state.soundEnabled) return;
      const audioCtx = getContext();
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      const now = audioCtx.currentTime + startOffset;
      const osc = audioCtx.createOscillator();
      const vol = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
      }
      vol.gain.setValueAtTime(0.0001, now);
      vol.gain.exponentialRampToValueAtTime(gain, now + 0.015);
      vol.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(vol);
      vol.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    function playPop() {
      playTone({ freq: 420, endFreq: 690, duration: 0.085, type: 'sine', gain: 0.12 });
    }

    function playStamp(starCount) {
      const semitoneBoost = Math.max(0, Math.min(starCount - 1, 4)) * 2;
      const factor = Math.pow(2, semitoneBoost / 12);
      playTone({ freq: 523.25 * factor, duration: 0.12, type: 'triangle', gain: 0.18, startOffset: 0 });
      playTone({ freq: 659.25 * factor, duration: 0.14, type: 'triangle', gain: 0.18, startOffset: 0.065 });
      playTone({ freq: 783.99 * factor, duration: 0.24, type: 'sine', gain: 0.16, startOffset: 0.13 });
    }

    function playUnstamp() {
      playTone({ freq: 440, endFreq: 310, duration: 0.12, type: 'sine', gain: 0.1, startOffset: 0 });
      playTone({ freq: 310, endFreq: 245, duration: 0.13, type: 'sine', gain: 0.08, startOffset: 0.08 });
    }

    function playFanfare() {
      const notes = [
        { freq: 523.25, t: 0.00, d: 0.13 },
        { freq: 659.25, t: 0.12, d: 0.13 },
        { freq: 783.99, t: 0.24, d: 0.13 },
        { freq: 1046.5, t: 0.36, d: 0.42 },
        { freq: 783.99, t: 0.36, d: 0.36 },
      ];
      notes.forEach((n) => {
        playTone({ freq: n.freq, duration: n.d, type: 'triangle', gain: 0.15, startOffset: n.t });
      });
    }

    return { unlock, playPop, playStamp, playUnstamp, playFanfare };
  })();

  ['touchstart', 'pointerdown', 'click'].forEach((evtName) => {
    window.addEventListener(evtName, () => SoundEngine.unlock(), { once: true, passive: true });
  });

  // ---------- Built-in Canvas Confetti Engine ----------
  const Confetti = (() => {
    const canvas = document.getElementById('confetti-canvas');
    const ctx = canvas.getContext('2d');
    const colors = ['#FFD23F', '#38A3F1', '#FF7A2F', '#FF6B6B', '#27B89B', '#FFE97D'];
    let particles = [];
    let rafId = null;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    window.addEventListener('resize', resize);
    resize();

    function spawnBurst({ x, y, count, speedMin, speedMax, angleMin, angleMax, gravity = 0.28 }) {
      for (let i = 0; i < count; i += 1) {
        const angle = angleMin + Math.random() * (angleMax - angleMin);
        const speed = speedMin + Math.random() * (speedMax - speedMin);
        const size = 7 + Math.random() * 7;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size,
          color: colors[Math.floor(Math.random() * colors.length)],
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.25,
          gravity,
          drag: 0.986,
          life: 1,
          decay: 0.008 + Math.random() * 0.007,
          shape: Math.random() > 0.35 ? 'rect' : 'circle',
        });
      }
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    }

    function tick() {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      particles = particles.filter((p) => {
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vRot;
        p.life -= p.decay;

        if (p.life <= 0 || p.y > window.innerHeight + 40) return false;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
        ctx.fillStyle = p.color;

        if (p.shape === 'rect') {
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        return true;
      });

      if (particles.length > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        rafId = null;
      }
    }

    function fireSmall(x, y) {
      spawnBurst({
        x: x ?? window.innerWidth / 2,
        y: y ?? window.innerHeight / 2,
        count: 34,
        speedMin: 5,
        speedMax: 12,
        angleMin: -Math.PI * 0.92,
        angleMax: -Math.PI * 0.08,
        gravity: 0.3,
      });
    }

    function fireGrand() {
      const h = window.innerHeight;
      const w = window.innerWidth;
      spawnBurst({ x: 16, y: h * 0.72, count: 75, speedMin: 9, speedMax: 19, angleMin: -Math.PI * 0.45, angleMax: -Math.PI * 0.14, gravity: 0.25 });
      spawnBurst({ x: w - 16, y: h * 0.72, count: 75, speedMin: 9, speedMax: 19, angleMin: -Math.PI * 0.86, angleMax: -Math.PI * 0.55, gravity: 0.25 });
      window.setTimeout(() => {
        spawnBurst({ x: w * 0.5, y: h * 0.22, count: 85, speedMin: 5, speedMax: 15, angleMin: 0, angleMax: Math.PI * 2, gravity: 0.22 });
      }, 260);
    }

    return { fireSmall, fireGrand };
  })();

  // ---------- DOM References ----------
  const syncStatusEl = document.getElementById('sync-status');
  const soundToggleBtn = document.getElementById('sound-toggle-btn');
  const studentGrid = document.getElementById('student-grid');
  const currentStudentLabel = document.getElementById('current-student-label');
  const editNameBtn = document.getElementById('edit-name-btn');
  const selectPromptBanner = document.getElementById('select-prompt-banner');
  const missionsGrid = document.getElementById('missions-grid');
  const starSlotsEl = document.getElementById('star-slots');
  const progressTextEl = document.getElementById('progress-text');
  const viewCertBtn = document.getElementById('view-cert-btn');
  const openAdminBtn = document.getElementById('open-admin-btn');
  const historyCountBadge = document.getElementById('history-count-badge');
  const resetAllBtn = document.getElementById('reset-all-btn');

  // Name modal
  const nameModal = document.getElementById('name-modal');
  const nameModalNumber = document.getElementById('name-modal-number');
  const nameForm = document.getElementById('name-form');
  const nameInput = document.getElementById('student-name-input');
  const clearNameInputBtn = document.getElementById('clear-name-input-btn');
  const nameCancelBtn = document.getElementById('name-cancel-btn');

  // Certificate modal
  const certModal = document.getElementById('cert-modal');
  const certStudentName = document.getElementById('cert-student-name');
  const certDate = document.getElementById('cert-date');
  const certCloseBtn = document.getElementById('cert-close-btn');
  const certRedeemBtn = document.getElementById('cert-redeem-btn');

  // Confirm modal
  const confirmModal = document.getElementById('confirm-modal');
  const confirmIcon = document.getElementById('confirm-icon');
  const confirmTitle = document.getElementById('confirm-modal-title');
  const confirmMessage = document.getElementById('confirm-modal-message');
  const confirmCancelBtn = document.getElementById('confirm-cancel-btn');
  const confirmOkBtn = document.getElementById('confirm-ok-btn');

  // Admin modal
  const adminModal = document.getElementById('admin-modal');
  const adminCloseXBtn = document.getElementById('admin-close-x-btn');
  const adminCloseBtn = document.getElementById('admin-close-btn');
  const statTotalEl = document.getElementById('stat-total');
  const statCompletedEl = document.getElementById('stat-completed');
  const statRedeemedEl = document.getElementById('stat-redeemed');
  const adminTableBody = document.getElementById('admin-table-body');
  const exportCsvBtn = document.getElementById('export-csv-btn');
  const unlockAllBtn = document.getElementById('unlock-all-btn');
  const clearHistoryBtn = document.getElementById('clear-history-btn');

  const toastEl = document.getElementById('toast');

  // ---------- Helper UI Functions ----------
  function showToast(message) {
    window.clearTimeout(toastTimerId);
    toastEl.textContent = message;
    toastEl.classList.add('show');
    toastEl.setAttribute('aria-hidden', 'false');
    toastTimerId = window.setTimeout(() => {
      toastEl.classList.remove('show');
      toastEl.setAttribute('aria-hidden', 'true');
    }, 2600);
  }

  function openModal(el) {
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
  }

  function closeModal(el) {
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
  }

  function openConfirm({ icon, title, message, okText = '確認', onConfirm }) {
    confirmIcon.textContent = icon;
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    confirmOkBtn.textContent = okText;
    confirmCallback = onConfirm;
    openModal(confirmModal);
  }

  function starSvgMarkup() {
    return `
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <path d="M32 6l7.8 16.5L58 25l-13.2 12.6L48 56 32 47.2 16 56l3.2-18.4L6 25l18.2-2.5z"/>
      </svg>
    `;
  }

  function escapeCsvCell(val) {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  // ---------- Rendering ----------
  function renderSoundButton() {
    const icon = soundToggleBtn.querySelector('.sound-icon');
    const label = soundToggleBtn.querySelector('.sound-label');
    soundToggleBtn.setAttribute('aria-pressed', String(state.soundEnabled));
    soundToggleBtn.classList.toggle('muted', !state.soundEnabled);
    icon.textContent = state.soundEnabled ? '🔊' : '🔇';
    label.textContent = state.soundEnabled ? '音效開' : '音效關';
  }

  function renderStudents() {
    const activeStudent = getActiveStudent();
    if (activeStudent) {
      currentStudentLabel.textContent = `目前：${activeStudent.name ? `No.${activeStudent.id} ${activeStudent.name}` : `No.${activeStudent.id} 小小探險家`}`;
      editNameBtn.disabled = false;
    } else {
      currentStudentLabel.textContent = '目前：尚未選擇號碼';
      editNameBtn.disabled = true;
    }

    studentGrid.innerHTML = '';
    state.students.forEach((student) => {
      const stars = countStars(student);
      const isDone = stars === MISSIONS.length;
      const isMine = student.id === state.activeId;
      const isLockedByOther = Boolean(student.lockedBy && student.lockedBy !== deviceId);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'student-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(isMine));
      btn.setAttribute('aria-disabled', String(isLockedByOther));
      if (isMine) btn.classList.add('active');
      if (isDone && !isLockedByOther) btn.classList.add('completed');
      if (isLockedByOther) {
        btn.classList.add('locked-other');
        btn.title = '此號碼正在由其他裝置使用中';
      }

      const topLine = document.createElement('span');
      topLine.className = 'student-top-line';
      topLine.textContent = student.name ? `No.${student.id} ${student.name}` : `No.${student.id}`;

      const starsLine = document.createElement('span');
      starsLine.className = 'student-stars-line';
      if (isLockedByOther) {
        starsLine.textContent = isDone ? '🔒 👑 通關' : '🔒 使用中';
      } else {
        starsLine.textContent = isDone ? '👑 通關' : `${stars}/5 ⭐`;
      }

      btn.appendChild(topLine);
      btn.appendChild(starsLine);

      btn.addEventListener('click', () => handleSelectStudent(student.id));
      studentGrid.appendChild(btn);
    });
  }

  function renderMissions() {
    const student = getActiveStudent();
    selectPromptBanner.classList.toggle('hidden', Boolean(student));
    missionsGrid.classList.toggle('locked-board', !student);
    missionsGrid.innerHTML = '';

    MISSIONS.forEach((mission) => {
      const isStamped = student ? student.stamps[mission.id] : false;
      const shouldAnimate = Boolean(
        student &&
        lastStampAnim &&
        lastStampAnim.studentId === student.id &&
        lastStampAnim.missionId === mission.id &&
        isStamped
      );

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'mission-card';
      card.dataset.theme = mission.theme;
      card.setAttribute('aria-pressed', String(isStamped));
      if (isStamped) card.classList.add('stamped');
      if (shouldAnimate) card.classList.add('stamp-animate');

      card.innerHTML = `
        <span class="mission-num">${mission.id + 1}</span>
        <div class="mission-emoji-wrap">
          <span class="mission-emoji" aria-hidden="true">${mission.emoji}</span>
        </div>
        <h3 class="mission-title">${mission.title}</h3>
        <p class="mission-desc">${mission.desc}</p>
        <span class="mission-cta">${!student ? '請先選擇號碼' : (isStamped ? '已完成 ✓（點此取消）' : '點我蓋章！')}</span>
        <div class="stamp-badge" aria-hidden="true">
          <span class="stamp-star">★</span>
          <span class="stamp-text">GREAT<br>JOB!</span>
          <span class="stamp-sub">CATS</span>
        </div>
      `;

      card.addEventListener('click', (event) => handleMissionToggle(mission.id, card, event));
      missionsGrid.appendChild(card);
    });
  }

  function renderProgress() {
    const student = getActiveStudent();
    const stars = countStars(student);

    if (!student) {
      progressTextEl.textContent = '請先在上方選取一個空位號碼牌，就能開始收集 5 顆星星！';
    } else if (stars === 0) {
      progressTextEl.textContent = '準備出發！完成 5 關就能領取通關證書喔！';
    } else if (stars < MISSIONS.length) {
      progressTextEl.textContent = `太棒了！已收集 ${stars} / 5 顆星星！`;
    } else {
      progressTextEl.textContent = '🎉 恭喜集滿 5 / 5 顆星星！超級小小探險家！';
    }

    viewCertBtn.classList.toggle('hidden', !student || stars < MISSIONS.length);

    starSlotsEl.innerHTML = '';
    for (let i = 0; i < MISSIONS.length; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'star-slot';
      if (i < stars) slot.classList.add('filled');
      if (
        student &&
        lastStampAnim &&
        lastStampAnim.studentId === student.id &&
        lastStampAnim.starIndex === i &&
        i < stars
      ) {
        slot.classList.add('pop');
      }
      slot.innerHTML = starSvgMarkup();
      starSlotsEl.appendChild(slot);
    }
  }

  function getSortedHistory() {
    return Object.values(state.historyMap)
      .filter((item) => item && typeof item === 'object')
      .sort((a, b) => (b.updatedAt || b.firstSeenAt || 0) - (a.updatedAt || a.firstSeenAt || 0));
  }

  function renderAdminDashboard() {
    const list = getSortedHistory();
    const total = list.length;
    const completed = list.filter((p) => p.completed).length;
    const redeemed = list.filter((p) => p.redeemed).length;

    historyCountBadge.textContent = `${total}人`;
    statTotalEl.textContent = String(total);
    statCompletedEl.textContent = String(completed);
    statRedeemedEl.textContent = String(redeemed);

    adminTableBody.innerHTML = '';
    if (list.length === 0) {
      const emptyTr = document.createElement('tr');
      const emptyTd = document.createElement('td');
      emptyTd.colSpan = 5;
      emptyTd.className = 'admin-empty';
      emptyTd.textContent = '目前還沒有體驗紀錄，開始蓋章或填寫名字後會自動記錄在這裡！';
      emptyTr.appendChild(emptyTd);
      adminTableBody.appendChild(emptyTr);
      return;
    }

    list.forEach((p, idx) => {
      const tr = document.createElement('tr');

      const tdIdx = document.createElement('td');
      tdIdx.textContent = String(total - idx);

      const tdName = document.createElement('td');
      tdName.textContent = p.name || `No.${p.slotNumber || '?'} 小小探險家`;

      const tdSlot = document.createElement('td');
      tdSlot.textContent = p.slotNumber ? `No.${p.slotNumber}` : '-';

      const tdStatus = document.createElement('td');
      const pill = document.createElement('span');
      pill.className = 'status-pill';
      if (p.redeemed) {
        pill.classList.add('status-redeemed');
        pill.textContent = '🎁 已兌換';
      } else if (p.completed) {
        pill.classList.add('status-done');
        pill.textContent = '🏆 5/5 通關';
      } else {
        pill.classList.add('status-playing');
        pill.textContent = `⭐ ${p.stars || 0}/5`;
      }
      tdStatus.appendChild(pill);

      const tdTime = document.createElement('td');
      tdTime.textContent = formatTimeShort(p.updatedAt || p.firstSeenAt);

      tr.appendChild(tdIdx);
      tr.appendChild(tdName);
      tr.appendChild(tdSlot);
      tr.appendChild(tdStatus);
      tr.appendChild(tdTime);
      adminTableBody.appendChild(tr);
    });
  }

  function renderAll() {
    renderSoundButton();
    renderStudents();
    renderMissions();
    renderProgress();
    renderAdminDashboard();
    // Consume one-shot animation marker after rendering
    if (lastStampAnim) {
      lastStampAnim = null;
    }
  }

  // ---------- Interactions ----------
  async function handleSelectStudent(targetId) {
    if (isClaimingSlot) return;
    const target = state.students[targetId - 1];
    if (!target) return;

    if (target.lockedBy && target.lockedBy !== deviceId) {
      showToast(`🔒 No.${targetId} 正在使用中，請選擇其他號碼！`);
      return;
    }

    if (state.activeId === targetId) return;

    isClaimingSlot = true;
    window.clearTimeout(certTimerId);
    const prevId = state.activeId;

    try {
      const slotRef = ref(db, `currentRound/students/${targetId}`);
      const txResult = await runTransaction(slotRef, (cur) => {
        const base = normalizeStudent(cur, targetId);
        if (base.lockedBy && base.lockedBy !== deviceId) {
          return; // Abort transaction: grabbed by another device
        }
        return {
          ...base,
          lockedBy: deviceId,
          lockedAt: Date.now(),
        };
      });

      if (!txResult.committed) {
        showToast(`🔒 No.${targetId} 已被其他裝置選取！`);
        return;
      }

      if (prevId && prevId !== targetId) {
        await releaseSlotLock(prevId);
      }

      state.activeId = targetId;
      registerDisconnectLock(targetId);
      SoundEngine.playPop();
      renderAll();
    } catch (err) {
      handleFirebaseError(err, '選擇號碼');
    } finally {
      isClaimingSlot = false;
    }
  }

  async function handleMissionToggle(missionId, cardEl) {
    const student = getActiveStudent();
    if (!student) {
      showToast('👆 請先在上方點選一個空位號碼牌！');
      return;
    }

    const wasStamped = student.stamps[missionId];
    const nextStamps = student.stamps.slice();
    nextStamps[missionId] = !wasStamped;
    const nextStars = nextStamps.reduce((sum, done) => sum + (done ? 1 : 0), 0);
    window.clearTimeout(certTimerId);

    // Optimistic local feedback for snappy iPad touch response
    student.stamps = nextStamps;
    if (!wasStamped) {
      lastStampAnim = { missionId, starIndex: nextStars - 1, studentId: student.id };
      renderAll();

      const rect = cardEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.45;

      if (nextStars === MISSIONS.length) {
        SoundEngine.playFanfare();
        Confetti.fireGrand();
        const completedStudentId = student.id;
        certTimerId = window.setTimeout(() => {
          const cur = getActiveStudent();
          if (cur && cur.id === completedStudentId && countStars(cur) === MISSIONS.length) {
            openCertificate();
          }
        }, 500);
      } else {
        SoundEngine.playStamp(nextStars);
        Confetti.fireSmall(cx, cy);
      }
    } else {
      SoundEngine.playUnstamp();
      renderAll();
    }

    try {
      await update(ref(db, `currentRound/students/${student.id}`), {
        stamps: nextStamps,
        lockedBy: deviceId,
        lockedAt: Date.now(),
      });
      await syncParticipantHistory({ ...student, stamps: nextStamps });
    } catch (err) {
      handleFirebaseError(err, '蓋章同步');
    }
  }

  function openNameModal() {
    const student = getActiveStudent();
    if (!student) {
      showToast('👆 請先在上方點選一個空位號碼牌！');
      return;
    }
    SoundEngine.playPop();
    nameModalNumber.textContent = `No.${student.id}`;
    nameInput.value = student.name;
    openModal(nameModal);
    window.setTimeout(() => {
      nameInput.focus();
      nameInput.select();
    }, 80);
  }

  async function saveStudentName(event) {
    event.preventDefault();
    const student = getActiveStudent();
    if (!student) {
      closeModal(nameModal);
      return;
    }
    const cleanName = nameInput.value.trim().slice(0, 16);
    student.name = cleanName;
    SoundEngine.playPop();
    closeModal(nameModal);
    renderAll();

    try {
      await update(ref(db, `currentRound/students/${student.id}`), {
        name: cleanName,
        lockedBy: deviceId,
        lockedAt: Date.now(),
      });
      await syncParticipantHistory({ ...student, name: cleanName });
      showToast(cleanName ? `已更新 No.${student.id} 為「${cleanName}」` : `已重設 No.${student.id} 為預設名稱`);
    } catch (err) {
      handleFirebaseError(err, '儲存名字');
    }
  }

  function openCertificate() {
    const student = getActiveStudent();
    if (!student) return;
    certStudentName.textContent = getDisplayName(student);
    certDate.textContent = formatToday();
    openModal(certModal);
  }

  function exportHistoryCsv() {
    const list = getSortedHistory().slice().reverse();
    if (list.length === 0) {
      showToast('目前沒有可匯出的名單資料');
      return;
    }
    const header = ['序號', '名字', '號碼', '集星數', '已通關', '已兌換', '日期', '最後更新時間'];
    const rows = list.map((p, idx) => [
      idx + 1,
      p.name || `No.${p.slotNumber || '?'} 小小探險家`,
      p.slotNumber ? `No.${p.slotNumber}` : '',
      `${p.stars || 0}/5`,
      p.completed ? '是' : '否',
      p.redeemed ? '是' : '否',
      p.date || '',
      formatTimeFull(p.updatedAt || p.firstSeenAt),
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `CATS體驗營名單_${formatDateCompact()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('📥 已匯出 CSV 名單！');
  }

  // ---------- Firebase Real-time Listeners ----------
  onValue(connectedRef, (snap) => {
    const isConnected = snap.val() === true;
    state.dbConnected = isConnected;
    if (isConnected) {
      setSyncBadge('online', '🟢 即時同步中');
      if (state.activeId) {
        registerDisconnectLock(state.activeId);
      }
      if (!state.roundLoaded) {
        initializeRoundIfNeeded();
      }
    } else {
      setSyncBadge('offline', '🔴 連線中斷');
    }
  });

  onValue(
    currentRoundRef,
    (snap) => {
      state.roundLoaded = true;
      const val = snap.val();
      if (!val || !val.students) {
        initializeRoundIfNeeded();
        return;
      }

      const prevActiveId = state.activeId;
      const prevRoundId = state.roundId;
      state.roundId = val.roundId || state.roundId;
      state.students = normalizeStudentsArray(val.students);

      // Re-attach own slot lock (e.g. after refresh) or detect remote reset/unlock
      const myLockedSlot = state.students.find((s) => s.lockedBy === deviceId);
      if (myLockedSlot) {
        if (state.activeId !== myLockedSlot.id) {
          state.activeId = myLockedSlot.id;
          registerDisconnectLock(myLockedSlot.id);
        }
      } else if (prevActiveId !== null) {
        clearLocalDisconnectHandle(prevActiveId);
        state.activeId = null;
        window.clearTimeout(certTimerId);
        closeModal(nameModal);
        closeModal(certModal);
        if (prevRoundId !== state.roundId) {
          showToast('🔄 工作人員已開始新一輪，請重新選擇號碼！');
        } else {
          showToast('🔓 目前號碼已被解除鎖定，請重新選擇號碼。');
        }
      }

      renderAll();
    },
    (err) => {
      handleFirebaseError(err, '即時讀取');
    }
  );

  onValue(
    historyRef,
    (snap) => {
      state.historyMap = snap.val() || {};
      renderAdminDashboard();
    },
    (err) => {
      handleFirebaseError(err, '後台名單讀取');
    }
  );

  // ---------- Event Listeners ----------
  soundToggleBtn.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    saveSoundPreference(state.soundEnabled);
    renderSoundButton();
    if (state.soundEnabled) {
      SoundEngine.unlock();
      SoundEngine.playPop();
    }
  });

  editNameBtn.addEventListener('click', openNameModal);
  nameForm.addEventListener('submit', saveStudentName);
  nameCancelBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    closeModal(nameModal);
  });
  clearNameInputBtn.addEventListener('click', () => {
    nameInput.value = '';
    nameInput.focus();
  });

  viewCertBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    openCertificate();
  });

  certCloseBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    closeModal(certModal);
  });

  certRedeemBtn.addEventListener('click', () => {
    const student = getActiveStudent();
    if (!student) return;
    const displayName = getDisplayName(student);
    SoundEngine.playPop();
    openConfirm({
      icon: '🎁',
      title: '確認核銷兌換小禮物？',
      message: `將會標記「${displayName}」為已兌換（保留在後台統計中），並重置這張號碼牌的 5 個關卡進度（姓名保留）。`,
      okText: '確認核銷',
      onConfirm: async () => {
        try {
          await syncParticipantHistory({ ...student }, { redeemed: true, preserveStars: true });
          await update(ref(db, `currentRound/students/${student.id}`), {
            stamps: [false, false, false, false, false],
            lockedBy: deviceId,
            lockedAt: Date.now(),
          });
          closeModal(certModal);
          SoundEngine.playPop();
          showToast('✅ 已核銷完成！');
        } catch (err) {
          handleFirebaseError(err, '核銷');
        }
      },
    });
  });

  resetAllBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    openConfirm({
      icon: '🔄',
      title: '確定清空本輪紀錄嗎？',
      message: '此動作會清空並解除所有 No.1～No.15 號碼牌以開始下一輪；「後台累積名單與參加人數」會完整保留不會清除！',
      okText: '開始下一輪',
      onConfirm: async () => {
        try {
          window.clearTimeout(certTimerId);
          // Safety sweep: save any active participants into history before clearing round
          await Promise.all(
            state.students.map((s) => syncParticipantHistory(s))
          );
          if (state.activeId) {
            clearLocalDisconnectHandle(state.activeId);
          }
          const newRound = createFreshRound();
          state.activeId = null;
          closeModal(certModal);
          closeModal(nameModal);
          await set(currentRoundRef, newRound);
          SoundEngine.playPop();
          showToast('🔄 已清空本輪紀錄（後台歷史名單已保留）！');
        } catch (err) {
          handleFirebaseError(err, '清空本輪');
        }
      },
    });
  });

  openAdminBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    renderAdminDashboard();
    openModal(adminModal);
  });

  adminCloseXBtn.addEventListener('click', () => closeModal(adminModal));
  adminCloseBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    closeModal(adminModal);
  });

  exportCsvBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    exportHistoryCsv();
  });

  unlockAllBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    openConfirm({
      icon: '🔓',
      title: '確定解除所有號碼牌鎖定？',
      message: '若有裝置當機或誤關閉導致號碼卡在「使用中」，此動作會一次解除全部鎖定（姓名與集星進度會保留）。',
      okText: '解除鎖定',
      onConfirm: async () => {
        try {
          const updates = {};
          for (let i = 1; i <= STUDENT_COUNT; i += 1) {
            updates[`students/${i}/lockedBy`] = null;
            updates[`students/${i}/lockedAt`] = null;
          }
          if (state.activeId) {
            clearLocalDisconnectHandle(state.activeId);
          }
          await update(currentRoundRef, updates);
          SoundEngine.playPop();
          showToast('🔓 已解除所有號碼牌鎖定！');
        } catch (err) {
          handleFirebaseError(err, '解除鎖定');
        }
      },
    });
  });

  clearHistoryBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    openConfirm({
      icon: '🗑️',
      title: '確定清空全部歷史名單？',
      message: '此動作會永久刪除後台累積的所有體驗生名單與統計人數（通常只在正式活動前清除測試資料使用），無法復原！',
      okText: '永久清空',
      onConfirm: async () => {
        try {
          await remove(historyRef);
          SoundEngine.playPop();
          showToast('🗑️ 已清空所有歷史紀錄！');
        } catch (err) {
          handleFirebaseError(err, '清空歷史');
        }
      },
    });
  });

  confirmCancelBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    confirmCallback = null;
    closeModal(confirmModal);
  });

  confirmOkBtn.addEventListener('click', () => {
    const cb = confirmCallback;
    confirmCallback = null;
    closeModal(confirmModal);
    if (typeof cb === 'function') cb();
  });

  [nameModal, certModal, adminModal].forEach((modalEl) => {
    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) closeModal(modalEl);
    });
  });
  confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) {
      confirmCallback = null;
      closeModal(confirmModal);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (confirmModal.classList.contains('open')) {
      confirmCallback = null;
      closeModal(confirmModal);
    } else if (nameModal.classList.contains('open')) {
      closeModal(nameModal);
    } else if (adminModal.classList.contains('open')) {
      closeModal(adminModal);
    } else if (certModal.classList.contains('open')) {
      closeModal(certModal);
    }
  });

  // Initial paint before Firebase snapshot arrives
  renderAll();
})();
