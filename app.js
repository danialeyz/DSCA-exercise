// ============================================================
// DSCA Quiz Trainer - Enhanced App Logic
// ============================================================

// State
let currentQuiz = null;
let currentMode = 'home'; // home, quiz, results, analytics, flashcards, timed
let timerInterval = null;
let deferredPrompt = null;

// ============================================================
// LOCAL STORAGE HELPERS
// ============================================================
function loadStats() {
  const raw = localStorage.getItem('dsca_stats_v2');
  if (raw) {
    return JSON.parse(raw);
  }
  return {
    missed: {},           // { questionId: count }
    history: [],          // [{ when, title, mode, correct, total }]
    confidence: {},       // { questionId: level (1-5) }
    spacedRep: {},        // { questionId: { interval, nextReview, easeFactor } }
    streak: {
      current: 0,
      lastDate: null,
      longest: 0
    },
    totalAnswered: 0,
    totalCorrect: 0,
    sectionStats: {},     // { section: { correct, total } }
    studyTime: 0          // total seconds
  };
}

function saveStats(stats) {
  localStorage.setItem('dsca_stats_v2', JSON.stringify(stats));
}

// ============================================================
// UTILITY FUNCTIONS
// ============================================================
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function arraysEqual(a, b) {
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((v, i) => v === sortedB[i]);
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  document.getElementById(screenId).classList.remove('hidden');
  currentMode = screenId;
}

// ============================================================
// STREAK MANAGEMENT
// ============================================================
function updateStreak() {
  const stats = loadStats();
  const today = new Date().toDateString();

  if (stats.streak.lastDate !== today) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    if (stats.streak.lastDate === yesterday.toDateString()) {
      stats.streak.current++;
    } else if (stats.streak.lastDate !== today) {
      stats.streak.current = 1;
    }

    stats.streak.lastDate = today;
    stats.streak.longest = Math.max(stats.streak.longest, stats.streak.current);
    saveStats(stats);
  }

  return stats.streak;
}

// ============================================================
// SPACED REPETITION (SM-2 Algorithm)
// ============================================================
function getSpacedRepetitionData(questionId) {
  const stats = loadStats();
  return stats.spacedRep[questionId] || {
    interval: 1,
    nextReview: Date.now(),
    easeFactor: 2.5,
    repetitions: 0
  };
}

function updateSpacedRepetition(questionId, quality) {
  // quality: 0-5 (0-2 = fail, 3-5 = success)
  const stats = loadStats();
  let sr = stats.spacedRep[questionId] || {
    interval: 1,
    nextReview: Date.now(),
    easeFactor: 2.5,
    repetitions: 0
  };

  if (quality >= 3) {
    if (sr.repetitions === 0) {
      sr.interval = 1;
    } else if (sr.repetitions === 1) {
      sr.interval = 6;
    } else {
      sr.interval = Math.round(sr.interval * sr.easeFactor);
    }
    sr.repetitions++;
  } else {
    sr.repetitions = 0;
    sr.interval = 1;
  }

  sr.easeFactor = Math.max(1.3, sr.easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  sr.nextReview = Date.now() + sr.interval * 24 * 60 * 60 * 1000;

  stats.spacedRep[questionId] = sr;
  saveStats(stats);
}

function getDueQuestions() {
  const stats = loadStats();
  const now = Date.now();

  return QUESTIONS.filter(q => {
    const sr = stats.spacedRep[q.id];
    if (!sr) return true; // Never seen
    return sr.nextReview <= now;
  });
}

function getNewQuestions() {
  const stats = loadStats();
  return QUESTIONS.filter(q => !stats.spacedRep[q.id]);
}

// ============================================================
// ANALYTICS
// ============================================================
function getWeakAreas() {
  const stats = loadStats();
  const sectionPerformance = {};

  for (const section of 'ABCDE') {
    const sectionQs = QUESTIONS.filter(q => q.section === section);
    let correct = 0;
    let total = 0;

    sectionQs.forEach(q => {
      const sr = stats.spacedRep[q.id];
      if (sr && sr.repetitions > 0) {
        total++;
        if (sr.easeFactor > 2.0) correct++;
      }
    });

    if (total > 0) {
      sectionPerformance[section] = {
        name: SECTIONS[section],
        accuracy: (correct / total) * 100,
        total,
        correct
      };
    }
  }

  return Object.entries(sectionPerformance)
    .map(([section, data]) => ({ section, ...data }))
    .sort((a, b) => a.accuracy - b.accuracy);
}

function getMissedByTopic() {
  const stats = loadStats();
  const byTopic = {};

  Object.keys(stats.missed).forEach(qid => {
    const q = QUESTIONS.find(question => question.id === qid);
    if (q) {
      if (!byTopic[q.section]) byTopic[q.section] = [];
      byTopic[q.section].push({ q, count: stats.missed[qid] });
    }
  });

  return byTopic;
}

function getOverallStats() {
  const stats = loadStats();
  const totalQuestions = QUESTIONS.length;
  const attempted = Object.keys(stats.spacedRep).length;
  const mastered = QUESTIONS.filter(q => {
    const sr = stats.spacedRep[q.id];
    return sr && sr.easeFactor >= 2.5 && sr.repetitions >= 3;
  }).length;

  return {
    totalQuestions,
    attempted,
    mastered,
    accuracy: stats.totalAnswered > 0 ? Math.round((stats.totalCorrect / stats.totalAnswered) * 100) : 0,
    streak: stats.streak.current,
    longestStreak: stats.streak.longest,
    studyTime: Math.round(stats.studyTime / 60), // minutes
    sessionsCount: stats.history.length
  };
}

// ============================================================
// HOME SCREEN
// ============================================================
function refreshHome() {
  // Update streak
  const streak = updateStreak();
  const streakEl = document.getElementById('streak-display');
  if (streakEl) {
    streakEl.innerHTML = `
      <span class="flame">🔥</span>
      <span class="count">${streak.current}</span>
      <span class="text">day streak (best: ${streak.longest})</span>
    `;
    streakEl.classList.toggle('hidden', streak.current === 0);
  }

  // Section counts
  for (const s of 'ABCDE') {
    const n = QUESTIONS.filter(q => q.section === s).length;
    const el = document.getElementById(`sec-${s}-count`);
    if (el) el.textContent = `${n} questions`;
  }

  // Missed count
  const stats = loadStats();
  const missedIds = Object.keys(stats.missed);
  document.getElementById('missed-count').textContent =
    missedIds.length > 0 ? `${missedIds.length} missed` : '0 missed';

  // Due for review count
  const dueCount = getDueQuestions().length;
  const dueEl = document.getElementById('due-count');
  if (dueEl) dueEl.textContent = `${dueCount} due`;

  // Quick stats
  const overallStats = getOverallStats();
  const statsEl = document.getElementById('quick-stats');
  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-card">
        <div class="icon">📚</div>
        <div class="value">${overallStats.attempted}/${overallStats.totalQuestions}</div>
        <div class="label">Attempted</div>
      </div>
      <div class="stat-card">
        <div class="icon">⭐</div>
        <div class="value">${overallStats.mastered}</div>
        <div class="label">Mastered</div>
      </div>
      <div class="stat-card">
        <div class="icon">🎯</div>
        <div class="value">${overallStats.accuracy}%</div>
        <div class="label">Accuracy</div>
      </div>
      <div class="stat-card">
        <div class="icon">⏱️</div>
        <div class="value">${overallStats.studyTime}</div>
        <div class="label">Minutes</div>
      </div>
    `;
  }

  // History
  const hist = stats.history.slice(-5).reverse();
  if (hist.length > 0) {
    document.getElementById('history-block').classList.remove('hidden');
    const list = hist.map(h => `
      <div class="history-item">
        <div>
          <span class="what">${h.title}</span><br>
          <span class="when">${new Date(h.when).toLocaleString()}</span>
        </div>
        <div class="pct">${h.correct}/${h.total} (${Math.round(100 * h.correct / h.total)}%)</div>
      </div>
    `).join('');
    document.getElementById('history-list').innerHTML = list;
  } else {
    document.getElementById('history-block').classList.add('hidden');
  }

  // Weak areas
  const weakAreas = getWeakAreas();
  const weakEl = document.getElementById('weak-areas');
  if (weakEl && weakAreas.length > 0) {
    weakEl.classList.remove('hidden');
    weakEl.innerHTML = `
      <h3>📉 Areas to Improve</h3>
      ${weakAreas.slice(0, 3).map(area => `
        <div class="weak-area-item">
          <div class="topic">${area.section}: ${area.name}</div>
          <div class="bar-container">
            <div class="bar" style="width: ${100 - area.accuracy}%"></div>
          </div>
          <div class="pct">${Math.round(area.accuracy)}%</div>
        </div>
      `).join('')}
    `;
  } else if (weakEl) {
    weakEl.classList.add('hidden');
  }
}

function showSectionPicker() {
  document.getElementById('section-picker').classList.toggle('hidden');
}

// ============================================================
// QUIZ STARTERS
// ============================================================
function startQuickQuiz() {
  const qs = shuffle(QUESTIONS).slice(0, 10);
  startQuiz(qs, 'Quick Quiz (10 random)', 'quick');
}

function startSectionQuiz(section) {
  const qs = QUESTIONS.filter(q => q.section === section);
  startQuiz(qs, `Section ${section}: ${SECTIONS[section]}`, `section-${section}`);
}

function startFullMock() {
  showModal({
    title: 'Start Full Mock Exam?',
    message: 'This is 160 questions. You can exit anytime and your progress will be tracked.',
    confirmText: 'Start',
    onConfirm: () => startQuiz([...QUESTIONS], 'Full Mock (160 questions)', 'full')
  });
}

function startMissedOnly() {
  const stats = loadStats();
  const missedIds = Object.keys(stats.missed);
  if (missedIds.length === 0) {
    showModal({
      title: 'No Missed Questions',
      message: 'You haven\'t missed any questions yet. Take a quiz first!',
      confirmText: 'OK',
      onConfirm: () => {}
    });
    return;
  }
  const qs = QUESTIONS.filter(q => missedIds.includes(q.id));
  startQuiz(qs, `Re-drill Missed (${qs.length} questions)`, 'missed');
}

function startSmartReview() {
  const dueQs = getDueQuestions();
  if (dueQs.length === 0) {
    showModal({
      title: 'No Questions Due',
      message: 'All your questions are up to date! Come back later or try other modes.',
      confirmText: 'OK',
      onConfirm: () => {}
    });
    return;
  }
  const qs = shuffle(dueQs).slice(0, Math.min(20, dueQs.length));
  startQuiz(qs, `Smart Review (${qs.length} due)`, 'smart');
}

function startTimedQuiz() {
  showModal({
    title: 'Timed Practice',
    message: 'You\'ll have 90 seconds per question. This simulates exam pressure.',
    confirmText: 'Start',
    onConfirm: () => {
      const qs = shuffle(QUESTIONS).slice(0, 10);
      startQuiz(qs, 'Timed Practice (90s/question)', 'timed', 90);
    }
  });
}

function startFlashcards() {
  const qs = shuffle(QUESTIONS).slice(0, 20);
  currentQuiz = {
    questions: qs,
    index: 0,
    mode: 'flashcard',
    title: 'Flashcard Mode',
    flipped: false
  };
  document.getElementById('quiz-title').textContent = 'Flashcard Mode';
  showScreen('quiz');
  renderFlashcard();
}

// ============================================================
// QUIZ ENGINE
// ============================================================
function startQuiz(questions, title, mode, timePerQuestion = null) {
  currentQuiz = {
    questions,
    answers: new Array(questions.length).fill(null),
    index: 0,
    mode,
    title,
    startTime: Date.now(),
    timePerQuestion,
    timeRemaining: timePerQuestion
  };
  document.getElementById('quiz-title').textContent = title;
  showScreen('quiz');

  if (timePerQuestion) {
    startTimer();
  }

  renderQuestion();
}

function startTimer() {
  if (timerInterval) clearInterval(timerInterval);
  currentQuiz.timeRemaining = currentQuiz.timePerQuestion;

  timerInterval = setInterval(() => {
    currentQuiz.timeRemaining--;
    updateTimerDisplay();

    if (currentQuiz.timeRemaining <= 0) {
      // Auto-submit with no answer
      if (!currentQuiz.answers[currentQuiz.index]) {
        currentQuiz.answers[currentQuiz.index] = [];
      }
      renderQuestion();

      // Move to next or finish
      setTimeout(() => {
        if (currentQuiz.index < currentQuiz.questions.length - 1) {
          nextQuestion();
        } else {
          finishQuiz();
        }
      }, 1500);
    }
  }, 1000);
}

function updateTimerDisplay() {
  const timerEl = document.getElementById('timer-display');
  if (timerEl && currentQuiz.timeRemaining !== null) {
    timerEl.textContent = formatTime(currentQuiz.timeRemaining);
    timerEl.classList.remove('warning', 'danger');
    if (currentQuiz.timeRemaining <= 10) {
      timerEl.classList.add('danger');
    } else if (currentQuiz.timeRemaining <= 30) {
      timerEl.classList.add('warning');
    }
  }
}

function renderQuestion() {
  if (currentQuiz.mode === 'flashcard') {
    renderFlashcard();
    return;
  }

  const q = currentQuiz.questions[currentQuiz.index];
  const n = currentQuiz.questions.length;
  const i = currentQuiz.index;

  document.getElementById('quiz-meta').textContent = `Question ${i + 1} of ${n}`;
  document.getElementById('progress-fill').style.width = `${(i / n) * 100}%`;

  const userAnswer = currentQuiz.answers[i];
  const submitted = userAnswer !== null;

  // Timer display
  let timerHtml = '';
  if (currentQuiz.timePerQuestion) {
    timerHtml = `<div id="timer-display" class="timer">${formatTime(currentQuiz.timeRemaining)}</div>`;
    if (!submitted) {
      updateTimerDisplay();
    }
  }

  // Tags
  const tagsHtml = `
    <span class="q-tag section">${q.section}</span>
    ${q.multi ? '<span class="q-tag multi">MULTI</span>' : ''}
    ${q.source ? `<span class="q-tag source">${q.source}</span>` : ''}
  `;

  // Options
  let optsHtml = '';
  q.options.forEach((opt, idx) => {
    const letter = String.fromCharCode(65 + idx);
    let cls = 'option';
    if (submitted) {
      cls += ' locked';
      const wasPicked = userAnswer.includes(idx);
      const isAnswer = q.answer.includes(idx);
      if (isAnswer) cls += ' correct';
      else if (wasPicked) cls += ' incorrect';
    } else {
      if ((window._tempPicks || []).includes(idx)) {
        cls += ' selected';
      }
    }
    optsHtml += `
      <div class="${cls}" onclick="pickOption(${idx})">
        <span class="letter">${letter}.</span>
        <span class="body">${opt}</span>
      </div>
    `;
  });

  // Feedback
  let feedbackHtml = '';
  if (submitted) {
    const correct = arraysEqual(userAnswer, q.answer);
    const correctLetters = q.answer.map(i => String.fromCharCode(65 + i)).join(', ');
    feedbackHtml = `
      <div class="feedback ${correct ? 'correct' : 'incorrect'} show">
        <div class="verdict ${correct ? 'ok' : 'no'}">
          ${correct ? '✓ Correct!' : `✗ Incorrect — Answer: ${correctLetters}`}
        </div>
        <div class="explanation">${q.explanation}</div>
      </div>
    `;
  }

  // Confidence slider (only before submission)
  let confidenceHtml = '';
  if (!submitted && currentQuiz.mode !== 'timed') {
    confidenceHtml = `
      <div class="confidence-container">
        <label>How confident are you? (helps optimize review schedule)</label>
        <input type="range" class="confidence-slider" id="confidence" min="1" max="5" value="3">
        <div class="confidence-labels">
          <span>Guessing</span>
          <span>Certain</span>
        </div>
      </div>
    `;
  }

  // Navigation buttons
  let actionsHtml;
  if (submitted) {
    const isLast = i === n - 1;
    actionsHtml = `
      <div class="submit-row">
        <button class="btn-secondary" onclick="prevQuestion()" ${i === 0 ? 'disabled' : ''}>&larr; Previous</button>
        <button class="btn-primary" onclick="${isLast ? 'finishQuiz()' : 'nextQuestion()'}">
          ${isLast ? 'See Results' : 'Next →'}
        </button>
      </div>
    `;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  } else {
    actionsHtml = `
      <div class="submit-row">
        <button class="btn-secondary" onclick="prevQuestion()" ${i === 0 ? 'disabled' : ''}>&larr; Previous</button>
        <button class="btn-primary" onclick="submitAnswer()" id="submit-btn"
          ${(window._tempPicks || []).length === 0 ? 'disabled' : ''}>
          Submit Answer
        </button>
      </div>
    `;
  }

  document.getElementById('quiz-content').innerHTML = `
    ${timerHtml}
    <div class="q-card">
      <div class="q-head">
        <span class="q-num">${q.id}</span>
        <div class="q-tags">${tagsHtml}</div>
      </div>
      <div class="q-prompt">${q.prompt}</div>
      <div class="options">${optsHtml}</div>
      ${confidenceHtml}
      ${actionsHtml}
      ${feedbackHtml}
    </div>
  `;

  if (submitted) window._tempPicks = null;
}

function renderFlashcard() {
  const q = currentQuiz.questions[currentQuiz.index];
  const n = currentQuiz.questions.length;
  const i = currentQuiz.index;

  document.getElementById('quiz-meta').textContent = `Card ${i + 1} of ${n}`;
  document.getElementById('progress-fill').style.width = `${(i / n) * 100}%`;

  const correctAnswer = q.options[q.answer[0]];

  document.getElementById('quiz-content').innerHTML = `
    <div class="flashcard ${currentQuiz.flipped ? 'flipped' : ''}" onclick="flipCard()">
      <div class="front">
        <div class="q-tag section" style="margin-bottom: 16px">${q.section}</div>
        <p>${q.prompt}</p>
        <p style="margin-top: 20px; font-size: 12px; color: var(--cyber-text-muted)">Click to reveal answer</p>
      </div>
      <div class="back">
        <p style="font-size: 18px; margin-bottom: 16px;">${correctAnswer}</p>
        <p style="font-size: 13px; color: var(--cyber-text-muted)">${q.explanation}</p>
      </div>
    </div>
    <div class="submit-row" style="margin-top: 20px">
      <button class="btn-secondary" onclick="prevFlashcard()" ${i === 0 ? 'disabled' : ''}>&larr; Previous</button>
      <div style="display: flex; gap: 8px">
        ${currentQuiz.flipped ? `
          <button class="btn-warn" onclick="rateFlashcard(1)">Hard</button>
          <button class="btn-secondary" onclick="rateFlashcard(3)">Good</button>
          <button class="btn-success" onclick="rateFlashcard(5)">Easy</button>
        ` : ''}
      </div>
      <button class="btn-primary" onclick="nextFlashcard()" ${i === n - 1 ? 'disabled' : ''}>Next →</button>
    </div>
  `;
}

function flipCard() {
  currentQuiz.flipped = !currentQuiz.flipped;
  renderFlashcard();
}

function rateFlashcard(quality) {
  const q = currentQuiz.questions[currentQuiz.index];
  updateSpacedRepetition(q.id, quality);
  nextFlashcard();
}

function prevFlashcard() {
  if (currentQuiz.index > 0) {
    currentQuiz.index--;
    currentQuiz.flipped = false;
    renderFlashcard();
  }
}

function nextFlashcard() {
  if (currentQuiz.index < currentQuiz.questions.length - 1) {
    currentQuiz.index++;
    currentQuiz.flipped = false;
    renderFlashcard();
  } else {
    goHome();
  }
}

// ============================================================
// USER ACTIONS
// ============================================================
function pickOption(idx) {
  const q = currentQuiz.questions[currentQuiz.index];
  const submitted = currentQuiz.answers[currentQuiz.index] !== null;
  if (submitted) return;

  window._tempPicks = window._tempPicks || [];
  if (q.multi) {
    const pos = window._tempPicks.indexOf(idx);
    if (pos === -1) window._tempPicks.push(idx);
    else window._tempPicks.splice(pos, 1);
  } else {
    window._tempPicks = [idx];
  }
  renderQuestion();
}

function submitAnswer() {
  if (!window._tempPicks || window._tempPicks.length === 0) return;
  currentQuiz.answers[currentQuiz.index] = [...window._tempPicks];

  const q = currentQuiz.questions[currentQuiz.index];
  const correct = arraysEqual(window._tempPicks, q.answer);

  // Get confidence level
  const confidenceEl = document.getElementById('confidence');
  const confidence = confidenceEl ? parseInt(confidenceEl.value) : 3;

  // Update stats
  const stats = loadStats();

  // Track missed
  if (correct) {
    delete stats.missed[q.id];
  } else {
    stats.missed[q.id] = (stats.missed[q.id] || 0) + 1;
  }

  // Track confidence
  stats.confidence[q.id] = confidence;

  // Track overall
  stats.totalAnswered = (stats.totalAnswered || 0) + 1;
  if (correct) stats.totalCorrect = (stats.totalCorrect || 0) + 1;

  // Track section stats
  if (!stats.sectionStats[q.section]) {
    stats.sectionStats[q.section] = { correct: 0, total: 0 };
  }
  stats.sectionStats[q.section].total++;
  if (correct) stats.sectionStats[q.section].correct++;

  // Update spaced repetition
  const quality = correct ? (confidence >= 4 ? 5 : 4) : (confidence <= 2 ? 1 : 2);
  updateSpacedRepetition(q.id, quality);

  saveStats(stats);

  window._tempPicks = null;
  renderQuestion();
}

function nextQuestion() {
  if (currentQuiz.index < currentQuiz.questions.length - 1) {
    currentQuiz.index++;
    window._tempPicks = null;

    if (currentQuiz.timePerQuestion) {
      startTimer();
    }

    renderQuestion();
  }
}

function prevQuestion() {
  if (currentQuiz.index > 0) {
    currentQuiz.index--;
    const prevAnswer = currentQuiz.answers[currentQuiz.index];
    window._tempPicks = prevAnswer ? null : [];
    renderQuestion();
  }
}

function confirmAbandon() {
  showModal({
    title: 'Exit Quiz?',
    message: 'Your answers so far will be saved to your stats.',
    confirmText: 'Exit',
    onConfirm: () => {
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      window._tempPicks = null;

      // Save study time
      const stats = loadStats();
      const elapsed = Math.round((Date.now() - currentQuiz.startTime) / 1000);
      stats.studyTime = (stats.studyTime || 0) + elapsed;
      saveStats(stats);

      showScreen('home');
      refreshHome();
    }
  });
}

// ============================================================
// MODAL
// ============================================================
let _modalCallback = null;

function showModal({ title, message, confirmText = 'Confirm', onConfirm }) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-message').textContent = message;
  document.getElementById('modal-confirm').textContent = confirmText;
  _modalCallback = onConfirm;
  document.getElementById('modal-backdrop').classList.add('show');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.remove('show');
  _modalCallback = null;
}

function confirmModal() {
  const cb = _modalCallback;
  closeModal();
  if (cb) cb();
}

// ============================================================
// FINISH & RESULTS
// ============================================================
function finishQuiz() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }

  const qs = currentQuiz.questions;
  const answers = currentQuiz.answers;
  let correct = 0;
  const missed = [];
  const sectionStats = {};

  qs.forEach((q, i) => {
    const ans = answers[i];
    if (!sectionStats[q.section]) sectionStats[q.section] = { correct: 0, total: 0 };
    sectionStats[q.section].total++;
    if (ans && arraysEqual(ans, q.answer)) {
      correct++;
      sectionStats[q.section].correct++;
    } else if (ans !== null) {
      missed.push({ q, ans });
    }
  });

  const total = qs.length;
  const pct = Math.round((correct / total) * 100);

  // Save history
  const stats = loadStats();
  stats.history.push({
    when: Date.now(),
    title: currentQuiz.title,
    mode: currentQuiz.mode,
    correct,
    total
  });
  if (stats.history.length > 50) stats.history = stats.history.slice(-50);

  // Save study time
  const elapsed = Math.round((Date.now() - currentQuiz.startTime) / 1000);
  stats.studyTime = (stats.studyTime || 0) + elapsed;

  saveStats(stats);

  // Performance message
  let msg, msgClass;
  if (pct >= 90) {
    msg = '🏆 Excellent! You\'re exam-ready.';
    msgClass = 'success';
  } else if (pct >= 75) {
    msg = '⭐ Solid performance. Keep it up!';
    msgClass = 'success';
  } else if (pct >= 60) {
    msg = '📚 Decent. Review the missed questions.';
    msgClass = 'warning';
  } else if (pct >= 45) {
    msg = '⚠️ Pass threshold. More practice needed.';
    msgClass = 'warning';
  } else {
    msg = '🔄 Below pass. Focus on weak areas and retry.';
    msgClass = 'danger';
  }

  const breakdownHtml = Object.keys(sectionStats).sort().map(s => {
    const ss = sectionStats[s];
    const p = Math.round((ss.correct / ss.total) * 100);
    return `
      <div class="breakdown-cell">
        <div class="label">Section ${s}</div>
        <div class="val">${ss.correct}/${ss.total}</div>
        <div style="font-size:11px;color:var(--cyber-text-muted);">${p}%</div>
      </div>
    `;
  }).join('');

  const missedHtml = missed.length === 0 ? '' : `
    <div class="missed-list">
      <h3>Missed Questions (${missed.length})</h3>
      ${missed.map(m => `
        <div class="missed-item">
          <span class="qid">${m.q.id}</span>
          ${m.q.source ? `<span style="color:var(--cyber-text-muted);font-size:11px;margin-left:8px;">${m.q.source}</span>` : ''}
          <details>
            <summary>Show details</summary>
            <div class="detail-body">
              <strong>Q:</strong> ${m.q.prompt}<br>
              <strong>Your answer:</strong> ${m.ans.map(i => String.fromCharCode(65 + i)).join(', ')}<br>
              <strong>Correct:</strong> ${m.q.answer.map(i => String.fromCharCode(65 + i)).join(', ')}<br>
              <strong>Why:</strong> ${m.q.explanation}
            </div>
          </details>
        </div>
      `).join('')}
    </div>
  `;

  document.getElementById('result-content').innerHTML = `
    <h2>${currentQuiz.title}</h2>
    <div class="score-big">${correct}/${total}</div>
    <div class="score-pct">${pct}%</div>
    <div class="score-msg">${msg}</div>
    ${Object.keys(sectionStats).length > 1 ? `<div class="breakdown">${breakdownHtml}</div>` : ''}
    ${missedHtml}
    <div class="result-buttons">
      <button class="btn-primary" onclick="goHome()">Back to Home</button>
      <button class="btn-secondary" onclick="retryQuiz()">Retry This Quiz</button>
      ${missed.length > 0 ? `<button class="btn-secondary" onclick="drillMissedFromResults()">Drill ${missed.length} Missed</button>` : ''}
    </div>
  `;
  showScreen('results');
}

function retryQuiz() {
  if (!currentQuiz) return goHome();
  const qs = currentQuiz.mode === 'quick'
    ? shuffle(QUESTIONS).slice(0, 10)
    : [...currentQuiz.questions];
  startQuiz(qs, currentQuiz.title, currentQuiz.mode, currentQuiz.timePerQuestion);
}

function drillMissedFromResults() {
  const qs = currentQuiz.questions.filter((q, i) => {
    const ans = currentQuiz.answers[i];
    return !ans || !arraysEqual(ans, q.answer);
  });
  if (qs.length === 0) return goHome();
  startQuiz(qs, `Drill: ${qs.length} missed`, 'drill');
}

function goHome() {
  currentQuiz = null;
  window._tempPicks = null;
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  showScreen('home');
  refreshHome();
}

function resetAll() {
  showModal({
    title: 'Reset All Data?',
    message: 'This clears all your progress, history, and stats. Cannot be undone.',
    confirmText: 'Reset',
    onConfirm: () => {
      localStorage.removeItem('dsca_stats_v2');
      localStorage.removeItem('dsca_stats');
      refreshHome();
    }
  });
}

// ============================================================
// PWA SUPPORT
// ============================================================
function initPWA() {
  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js')
      .then(reg => console.log('SW registered:', reg.scope))
      .catch(err => console.log('SW registration failed:', err));
  }

  // Handle install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    showInstallBanner();
  });

  // Online/offline detection
  window.addEventListener('online', () => {
    document.getElementById('offline-indicator')?.classList.remove('show');
  });

  window.addEventListener('offline', () => {
    document.getElementById('offline-indicator')?.classList.add('show');
  });
}

function showInstallBanner() {
  const banner = document.getElementById('install-banner');
  if (banner) banner.classList.add('show');
}

function installPWA() {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  deferredPrompt.userChoice.then(result => {
    console.log('Install result:', result);
    deferredPrompt = null;
    document.getElementById('install-banner')?.classList.remove('show');
  });
}

function dismissInstallBanner() {
  document.getElementById('install-banner')?.classList.remove('show');
}

// ============================================================
// KEYBOARD SHORTCUTS
// ============================================================
function initKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (currentMode !== 'quiz') return;
    if (e.target.tagName === 'INPUT') return;

    // Number keys for options (1-4)
    if (e.key >= '1' && e.key <= '4') {
      const idx = parseInt(e.key) - 1;
      const q = currentQuiz?.questions[currentQuiz?.index];
      if (q && idx < q.options.length) {
        pickOption(idx);
      }
    }

    // Enter to submit
    if (e.key === 'Enter' && !e.shiftKey) {
      const submitted = currentQuiz?.answers[currentQuiz?.index] !== null;
      if (submitted) {
        const isLast = currentQuiz.index === currentQuiz.questions.length - 1;
        if (isLast) finishQuiz();
        else nextQuestion();
      } else if ((window._tempPicks || []).length > 0) {
        submitAnswer();
      }
    }

    // Arrow keys for navigation
    if (e.key === 'ArrowLeft') {
      prevQuestion();
    }
    if (e.key === 'ArrowRight') {
      const submitted = currentQuiz?.answers[currentQuiz?.index] !== null;
      if (submitted) nextQuestion();
    }

    // Space to flip flashcard
    if (e.key === ' ' && currentQuiz?.mode === 'flashcard') {
      e.preventDefault();
      flipCard();
    }
  });
}

// ============================================================
// INITIALIZATION
// ============================================================
window.addEventListener('DOMContentLoaded', () => {
  refreshHome();
  initPWA();
  initKeyboardShortcuts();

  // Migrate old data if exists
  const oldStats = localStorage.getItem('dsca_stats');
  if (oldStats && !localStorage.getItem('dsca_stats_v2')) {
    const old = JSON.parse(oldStats);
    const newStats = loadStats();
    newStats.missed = old.missed || {};
    newStats.history = old.history || [];
    saveStats(newStats);
  }
});
