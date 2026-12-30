(() => {
  'use strict';

  const STORAGE_KEY = 'cats_explorer_stamp_card_v1';
  const STUDENT_COUNT = 15;
  const MISSIONS = [
    {
      id: 0,
      emoji: '👋',
      title: 'Say Hello!',
      desc: '勇敢跟老師打招呼',
      theme: 'orange',
    },
    {
      id: 1,
      emoji: '🗣️',
      title: 'Speak Out!',
      desc: '大聲說出英文單字',
      theme: 'blue',
    },
    {
      id: 2,
      emoji: '🎵',
      title: 'Sing & Dance!',
      desc: '開心唱跳英文歌',
      theme: 'yellow',
    },
    {
      id: 3,
      emoji: '🎨',
      title: 'Fun Craft!',
      desc: '完成英語手作任務',
      theme: 'coral',
    },
    {
      id: 4,
      emoji: '⭐',
      title: 'Good Listener!',
      desc: '專心聽講好棒棒',
      theme: 'teal',
    },
  ];

  // ---------- State Management ----------
  function createDefaultStudents() {
    return Array.from({ length: STUDENT_COUNT }, (_, idx) => ({
      id: idx + 1,
      name: '',
      stamps: [false, false, false, false, false],
    }));
  }

  function loadState() {
    const fallback = {
      activeId: 1,
      soundEnabled: true,
      students: createDefaultStudents(),
    };
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.students) || parsed.students.length !== STUDENT_COUNT) {
        return fallback;
      }
      const students = parsed.students.map((s, idx) => ({
        id: idx + 1,
        name: typeof s.name === 'string' ? s.name.trim().slice(0, 16) : '',
        stamps: Array.isArray(s.stamps) && s.stamps.length === MISSIONS.length
          ? s.stamps.map(Boolean)
          : [false, false, false, false, false],
      }));
      const activeId = Number.isInteger(parsed.activeId) && parsed.activeId >= 1 && parsed.activeId <= STUDENT_COUNT
        ? parsed.activeId
        : 1;
      return {
        activeId,
        soundEnabled: parsed.soundEnabled !== false,
        students,
      };
    } catch (_err) {
      return fallback;
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_err) {
      // Ignore storage quota or private-mode errors gracefully
    }
  }

  const state = loadState();
  let certTimerId = null;
  let toastTimerId = null;
  let confirmCallback = null;

  function getActiveStudent() {
    return state.students[state.activeId - 1];
  }

  function countStars(student) {
    return student.stamps.reduce((sum, done) => sum + (done ? 1 : 0), 0);
  }

  function getDisplayName(student) {
    return student.name ? student.name : `No.${student.id} 小小探險家`;
  }

  function formatToday() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}/${m}/${d}`;
  }

  // ---------- Web Audio API Sound Engine ----------
  const SoundEngine = (() => {
    let ctx = null;

    function getContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) {
        ctx = new AudioCtx();
      }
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
      const base1 = 523.25 * factor; // C5
      const base2 = 659.25 * factor; // E5
      const base3 = 783.99 * factor; // G5

      playTone({ freq: base1, duration: 0.12, type: 'triangle', gain: 0.18, startOffset: 0 });
      playTone({ freq: base2, duration: 0.14, type: 'triangle', gain: 0.18, startOffset: 0.065 });
      playTone({ freq: base3, duration: 0.24, type: 'sine', gain: 0.16, startOffset: 0.13 });
    }

    function playUnstamp() {
      playTone({ freq: 440, endFreq: 310, duration: 0.12, type: 'sine', gain: 0.1, startOffset: 0 });
      playTone({ freq: 310, endFreq: 245, duration: 0.13, type: 'sine', gain: 0.08, startOffset: 0.08 });
    }

    function playFanfare() {
      const notes = [
        { freq: 523.25, t: 0.00, d: 0.13 }, // C5
        { freq: 659.25, t: 0.12, d: 0.13 }, // E5
        { freq: 783.99, t: 0.24, d: 0.13 }, // G5
        { freq: 1046.5, t: 0.36, d: 0.42 }, // C6
        { freq: 783.99, t: 0.36, d: 0.36 }, // G5 harmony
      ];
      notes.forEach((n) => {
        playTone({ freq: n.freq, duration: n.d, type: 'triangle', gain: 0.15, startOffset: n.t });
      });
    }

    return { unlock, playPop, playStamp, playUnstamp, playFanfare };
  })();

  // Unlock iOS / iPad Safari AudioContext on first touch/click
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
      // Left cannon
      spawnBurst({
        x: 16,
        y: h * 0.72,
        count: 75,
        speedMin: 9,
        speedMax: 19,
        angleMin: -Math.PI * 0.45,
        angleMax: -Math.PI * 0.14,
        gravity: 0.25,
      });
      // Right cannon
      spawnBurst({
        x: w - 16,
        y: h * 0.72,
        count: 75,
        speedMin: 9,
        speedMax: 19,
        angleMin: -Math.PI * 0.86,
        angleMax: -Math.PI * 0.55,
        gravity: 0.25,
      });
      // Second celebratory volley
      window.setTimeout(() => {
        spawnBurst({
          x: w * 0.5,
          y: h * 0.22,
          count: 85,
          speedMin: 5,
          speedMax: 15,
          angleMin: 0,
          angleMax: Math.PI * 2,
          gravity: 0.22,
        });
      }, 260);
    }

    return { fireSmall, fireGrand };
  })();

  // ---------- DOM References ----------
  const soundToggleBtn = document.getElementById('sound-toggle-btn');
  const studentGrid = document.getElementById('student-grid');
  const currentStudentLabel = document.getElementById('current-student-label');
  const editNameBtn = document.getElementById('edit-name-btn');
  const missionsGrid = document.getElementById('missions-grid');
  const starSlotsEl = document.getElementById('star-slots');
  const progressTextEl = document.getElementById('progress-text');
  const viewCertBtn = document.getElementById('view-cert-btn');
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

  // Toast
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
    }, 2400);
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
    currentStudentLabel.textContent = `目前：${activeStudent.name ? `No.${activeStudent.id} ${activeStudent.name}` : `No.${activeStudent.id} 小小探險家`}`;

    studentGrid.innerHTML = '';
    state.students.forEach((student) => {
      const stars = countStars(student);
      const isDone = stars === MISSIONS.length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'student-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(student.id === state.activeId));
      if (student.id === state.activeId) btn.classList.add('active');
      if (isDone) btn.classList.add('completed');

      const topLine = document.createElement('span');
      topLine.className = 'student-top-line';
      topLine.textContent = student.name ? `No.${student.id} ${student.name}` : `No.${student.id}`;

      const starsLine = document.createElement('span');
      starsLine.className = 'student-stars-line';
      starsLine.textContent = isDone ? '👑 通關' : `${stars}/5 ⭐`;

      btn.appendChild(topLine);
      btn.appendChild(starsLine);

      btn.addEventListener('click', () => {
        if (state.activeId === student.id) return;
        window.clearTimeout(certTimerId);
        state.activeId = student.id;
        saveState();
        SoundEngine.playPop();
        renderAll();
      });

      studentGrid.appendChild(btn);
    });
  }

  function renderMissions(animateMissionId = null) {
    const student = getActiveStudent();
    missionsGrid.innerHTML = '';

    MISSIONS.forEach((mission) => {
      const isStamped = student.stamps[mission.id];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'mission-card';
      card.dataset.theme = mission.theme;
      card.setAttribute('aria-pressed', String(isStamped));
      if (isStamped) card.classList.add('stamped');
      if (animateMissionId === mission.id && isStamped) {
        card.classList.add('stamp-animate');
      }

      card.innerHTML = `
        <span class="mission-num">${mission.id + 1}</span>
        <div class="mission-emoji-wrap">
          <span class="mission-emoji" aria-hidden="true">${mission.emoji}</span>
        </div>
        <h3 class="mission-title">${mission.title}</h3>
        <p class="mission-desc">${mission.desc}</p>
        <span class="mission-cta">${isStamped ? '已完成 ✓（點此取消）' : '點我蓋章！'}</span>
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

  function renderProgress(popIndex = null) {
    const student = getActiveStudent();
    const stars = countStars(student);

    if (stars === 0) {
      progressTextEl.textContent = '準備出發！完成 5 關就能領取通關證書喔！';
    } else if (stars < MISSIONS.length) {
      progressTextEl.textContent = `太棒了！已收集 ${stars} / 5 顆星星！`;
    } else {
      progressTextEl.textContent = '🎉 恭喜集滿 5 / 5 顆星星！超級小小探險家！';
    }

    viewCertBtn.classList.toggle('hidden', stars < MISSIONS.length);

    starSlotsEl.innerHTML = '';
    for (let i = 0; i < MISSIONS.length; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'star-slot';
      if (i < stars) slot.classList.add('filled');
      if (popIndex === i && i < stars) slot.classList.add('pop');
      slot.innerHTML = starSvgMarkup();
      starSlotsEl.appendChild(slot);
    }
  }

  function renderAll() {
    renderSoundButton();
    renderStudents();
    renderMissions();
    renderProgress();
  }

  // ---------- Interactions ----------
  function handleMissionToggle(missionId, cardEl, _event) {
    const student = getActiveStudent();
    const wasStamped = student.stamps[missionId];
    window.clearTimeout(certTimerId);

    if (!wasStamped) {
      student.stamps[missionId] = true;
      saveState();
      const stars = countStars(student);

      renderStudents();
      renderMissions(missionId);
      renderProgress(stars - 1);

      const rect = cardEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.45;

      if (stars === MISSIONS.length) {
        SoundEngine.playFanfare();
        Confetti.fireGrand();
        const completedStudentId = student.id;
        certTimerId = window.setTimeout(() => {
          if (state.activeId === completedStudentId && countStars(getActiveStudent()) === MISSIONS.length) {
            openCertificate();
          }
        }, 500);
      } else {
        SoundEngine.playStamp(stars);
        Confetti.fireSmall(cx, cy);
      }
    } else {
      student.stamps[missionId] = false;
      saveState();
      SoundEngine.playUnstamp();
      renderStudents();
      renderMissions();
      renderProgress();
    }
  }

  function openNameModal() {
    const student = getActiveStudent();
    SoundEngine.playPop();
    nameModalNumber.textContent = `No.${student.id}`;
    nameInput.value = student.name;
    openModal(nameModal);
    window.setTimeout(() => {
      nameInput.focus();
      nameInput.select();
    }, 80);
  }

  function saveStudentName(event) {
    event.preventDefault();
    const student = getActiveStudent();
    student.name = nameInput.value.trim().slice(0, 16);
    saveState();
    SoundEngine.playPop();
    closeModal(nameModal);
    renderStudents();
    showToast(student.name ? `已更新 No.${student.id} 為「${student.name}」` : `已重設 No.${student.id} 為預設名稱`);
  }

  function openCertificate() {
    const student = getActiveStudent();
    certStudentName.textContent = getDisplayName(student);
    certDate.textContent = formatToday();
    openModal(certModal);
  }

  // ---------- Event Listeners ----------
  soundToggleBtn.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    saveState();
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
    const displayName = getDisplayName(student);
    SoundEngine.playPop();
    openConfirm({
      icon: '🎁',
      title: '確認核銷兌換小禮物？',
      message: `將會把「${displayName}」的 5 個關卡進度歸零（姓名會保留），方便下一輪體驗或核銷確認。`,
      okText: '確認核銷',
      onConfirm: () => {
        student.stamps = [false, false, false, false, false];
        saveState();
        closeModal(certModal);
        renderAll();
        SoundEngine.playPop();
        showToast('✅ 已核銷完成！');
      },
    });
  });

  resetAllBtn.addEventListener('click', () => {
    SoundEngine.playPop();
    openConfirm({
      icon: '⚠️',
      title: '確定清空所有紀錄嗎？',
      message: '此動作會將 No.1 ～ No.15 所有小朋友的「英文姓名」與「集點進度」全部清空且無法復原！',
      okText: '確定清空',
      onConfirm: () => {
        window.clearTimeout(certTimerId);
        state.activeId = 1;
        state.students = createDefaultStudents();
        saveState();
        closeModal(certModal);
        renderAll();
        SoundEngine.playPop();
        showToast('已清空所有體驗生紀錄！');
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

  // Close name modal on backdrop click; close cert modal on backdrop click
  nameModal.addEventListener('click', (e) => {
    if (e.target === nameModal) closeModal(nameModal);
  });
  certModal.addEventListener('click', (e) => {
    if (e.target === certModal) closeModal(certModal);
  });
  confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) {
      confirmCallback = null;
      closeModal(confirmModal);
    }
  });

  // Keyboard Escape support
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (confirmModal.classList.contains('open')) {
      confirmCallback = null;
      closeModal(confirmModal);
    } else if (nameModal.classList.contains('open')) {
      closeModal(nameModal);
    } else if (certModal.classList.contains('open')) {
      closeModal(certModal);
    }
  });

  // ---------- Initial Render ----------
  renderAll();
})();
