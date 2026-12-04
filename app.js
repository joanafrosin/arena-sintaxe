// =============================================================================
// ARENA DA SINTAXE — CAMPANHA 5 NÍVEIS + TREINO RÁPIDO (BANCO ./data/*.json)
// =============================================================================
let CATALOGOS = null;
let CAMPANHA_DB = [];
let CLASSIC_DB = [];

const STORAGE_KEY = 'arenaSintaxeCompleta_v5';
const state = {
  soundOn: true,
  freeMode: false,
  xp: 0,
  campSolvedIds: new Set(),
  bossesBeaten: new Set(), // números 1..5
  masteredIds: new Set(),
  records: { sprint: 0, match: 0, gap: 0 },

  homeTab: 'campaign', // 'campaign' | 'quick'
  campSize: 10,
  category: 'all',
  roundSize: 10,

  // Sessão ativa
  mode: null, // 'campaign' | 'sprint' | 'match' | 'gap'
  activeLevel: 1,
  isBoss: false,
  isMistakeReview: false,
  score: 0,
  streak: 0,
  maxStreak: 0,
  correctCount: 0,
  totalAttempts: 0,
  mistakes: [],
  lives: 3,

  // Campanha (Radar / Raio-X / Auditoria)
  campQueue: [],
  campIdx: 0,
  answeredCurrent: false,

  // Estado interno do Raio-X
  xrayActiveTargetIdx: null,
  xrayTargetStates: {},
  xraySentenceHadError: false,

  // Conexão Rápida
  matchPairs: [],
  matchSelectedLeft: null,
  matchSelectedRight: null,
  matchSolvedIds: new Set(),
  matchErrors: 0,
  matchTimerSec: 0,
  matchTimerId: null,
  matchLocked: false,

  // Quiz clássico
  quizItems: [],
  quizIndex: 0
};

const $ = id => document.getElementById(id);

// -----------------------------------------------------------------------------
// 1. ÁUDIO NATIVO (WEB AUDIO API)
// -----------------------------------------------------------------------------
let audioCtx = null;
function playSound(type) {
  if (!state.soundOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const tone = (freq, offset, dur, wave = 'triangle', vol = 0.08) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime + offset);
      gain.gain.setValueAtTime(vol, audioCtx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + offset + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(audioCtx.currentTime + offset);
      osc.stop(audioCtx.currentTime + offset + dur);
    };
    if (type === 'correct') { tone(523.25, 0, 0.12); tone(659.25, 0.07, 0.16); }
    else if (type === 'wrong') { tone(196, 0, 0.14, 'sawtooth', 0.05); tone(155, 0.09, 0.18, 'sawtooth', 0.05); }
    else if (type === 'win') { tone(523.25, 0, 0.12); tone(659.25, 0.09, 0.12); tone(783.99, 0.18, 0.28); }
  } catch (_) {}
}

// -----------------------------------------------------------------------------
// 2. GERADOR DINÂMICO DE ALTERNATIVAS & UTILITÁRIOS
// -----------------------------------------------------------------------------
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildOptionsFromPool(correct, pool, count = 4) {
  const distractors = shuffle(pool.filter(o => o !== correct)).slice(0, count - 1);
  return shuffle([correct, ...distractors]);
}

function getXrayOptions(token) {
  if (Array.isArray(token.opts) && token.opts.length >= 2) return shuffle(token.opts);
  return buildOptionsFromPool(token.ans, CATALOGOS.xray_pools[token.cat] || [], 4);
}

function getSprintOptions(item) {
  if (Array.isArray(item.sOpts) && item.sOpts.length >= 2) return shuffle(item.sOpts);
  return buildOptionsFromPool(item.sa, CATALOGOS.classic_pools[item.sPool] || [], 4);
}

function getGapOptions(item) {
  if (Array.isArray(item.gOpts) && item.gOpts.length >= 2) return shuffle(item.gOpts);
  const group = item.gGroup;
  const conflicts = new Set(CATALOGOS.gap_conflicts[group] || [group]);
  const validGroups = shuffle(Object.keys(CATALOGOS.gap_groups).filter(g => !conflicts.has(g)));
  const isCap = /^[A-ZÁÉÍÓÚÀÂÊÔÃÕÇ]/.test(item.ga);
  const fmt = s => isCap ? (s.charAt(0).toUpperCase() + s.slice(1)) : s;

  const distractors = [];
  for (const g of validGroups) {
    const pick = shuffle(CATALOGOS.gap_groups[g]).find(
      c => c.toLowerCase() !== item.ga.toLowerCase() && !distractors.includes(fmt(c))
    );
    if (pick) distractors.push(fmt(pick));
    if (distractors.length === 3) break;
  }
  return shuffle([item.ga, ...distractors]);
}

function prioritizeUnsolved(list, solvedSet) {
  return [
    ...shuffle(list.filter(i => !solvedSet.has(i.id))),
    ...shuffle(list.filter(i => solvedSet.has(i.id)))
  ];
}

function getLevelItems(lvlNum) {
  return CAMPANHA_DB.filter(c => c.level === lvlNum);
}

function isLevelUnlocked(lvlNum) {
  if (lvlNum === 1 || state.freeMode) return true;
  if (state.bossesBeaten.has(lvlNum - 1)) return true;
  // Também libera automaticamente se concluiu >= 60% do nível anterior
  const prev = getLevelItems(lvlNum - 1);
  const prevSolved = prev.filter(i => state.campSolvedIds.has(i.id)).length;
  return prev.length > 0 && (prevSolved / prev.length) >= 0.6;
}

function getClassicPool(cat = state.category) {
  if (cat === 'all') return [...CLASSIC_DB];
  if (cat === 'traps') return CLASSIC_DB.filter(i => i.trap);
  return CLASSIC_DB.filter(i => i.cat === cat);
}

function getMatchPairCount() {
  return state.roundSize === 10 ? 6 : (state.roundSize === 15 ? 8 : 10);
}

function formatTime(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function toggleSound() {
  state.soundOn = !state.soundOn;
  $('sound-icon').textContent = state.soundOn ? '🔊' : '🔇';
}

// -----------------------------------------------------------------------------
// 3. PERSISTÊNCIA (LOCALSTORAGE)
// -----------------------------------------------------------------------------
function loadProgress() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (typeof raw.xp === 'number') state.xp = raw.xp;
    if (typeof raw.freeMode === 'boolean') state.freeMode = raw.freeMode;
    if (Array.isArray(raw.campSolvedIds)) state.campSolvedIds = new Set(raw.campSolvedIds);
    if (Array.isArray(raw.bossesBeaten)) state.bossesBeaten = new Set(raw.bossesBeaten);
    if (Array.isArray(raw.masteredIds)) state.masteredIds = new Set(raw.masteredIds);
    if (raw.records) state.records = { ...state.records, ...raw.records };
  } catch (_) {}
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      xp: state.xp,
      freeMode: state.freeMode,
      campSolvedIds: Array.from(state.campSolvedIds),
      bossesBeaten: Array.from(state.bossesBeaten),
      masteredIds: Array.from(state.masteredIds),
      records: state.records
    }));
  } catch (_) {}
}

// -----------------------------------------------------------------------------
// 4. NAVEGAÇÃO & TELA INICIAL (TRILHA 5 NÍVEIS + TREINO RÁPIDO)
// -----------------------------------------------------------------------------
function showView(id) {
  ['view-loading', 'view-home', 'view-game', 'view-result'].forEach(v => {
    $(v).classList.toggle('hidden', v !== id);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function goHome() {
  stopMatchTimer();
  showView('view-home');
  updateHomeUI();
}

function selectHomeTab(tab) {
  state.homeTab = tab;
  $('tab-campaign').classList.toggle('hidden', tab !== 'campaign');
  $('tab-quick').classList.toggle('hidden', tab !== 'quick');
  document.querySelectorAll('.home-tab').forEach(btn => {
    const active = btn.dataset.tab === tab;
    btn.className = active
      ? 'home-tab flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-extrabold bg-white text-indigo-700 shadow-sm transition-all'
      : 'home-tab flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 transition-all';
  });
}

function toggleFreeMode() {
  state.freeMode = !state.freeMode;
  saveProgress();
  updateHomeUI();
}

function selectCampSize(size) {
  state.campSize = size;
  document.querySelectorAll('.csize-btn').forEach(btn => {
    const active = Number(btn.dataset.csize) === size;
    btn.className = active
      ? 'csize-btn px-3 py-1.5 rounded-lg text-xs font-extrabold bg-white text-indigo-900 shadow-sm transition-all'
      : 'csize-btn px-3 py-1.5 rounded-lg text-xs font-bold text-indigo-100 hover:text-white transition-all';
  });
}

function selectCategory(cat) {
  state.category = cat;
  document.querySelectorAll('.cat-chip').forEach(btn => {
    const active = btn.dataset.cat === cat;
    btn.className = active
      ? 'cat-chip btn-3d px-3.5 py-2 rounded-xl border-2 border-indigo-600 border-b-4 bg-indigo-600 text-white text-xs sm:text-sm font-bold'
      : 'cat-chip btn-3d px-3.5 py-2 rounded-xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-300 text-slate-700 text-xs sm:text-sm font-bold';
  });
  $('pool-count-badge').textContent = `${getClassicPool(cat).length} itens`;
}

function selectRoundSize(size) {
  state.roundSize = size;
  document.querySelectorAll('.size-btn').forEach(btn => {
    const active = Number(btn.dataset.size) === size;
    btn.className = active
      ? 'size-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-white text-indigo-700 shadow-sm'
      : 'size-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900';
  });
}

function updateHomeUI() {
  $('hdr-camp').textContent = `${state.campSolvedIds.size}/${CAMPANHA_DB.length}`;
  $('hdr-bosses').textContent = `${state.bossesBeaten.size}/5`;
  $('hdr-mastered').textContent = `${state.masteredIds.size}/${CLASSIC_DB.length}`;
  $('hdr-xp').textContent = state.xp;

  $('record-sprint').textContent = `Rec: ${state.records.sprint}`;
  $('record-match').textContent = `Rec: ${state.records.match}`;
  $('record-gap').textContent = `Rec: ${state.records.gap}`;

  const fmBtn = $('btn-free-mode');
  if (state.freeMode) {
    fmBtn.textContent = '🔓 Modo Livre: ON (Todos abertos)';
    fmBtn.className = 'btn-3d px-4 py-2.5 rounded-xl text-xs font-extrabold border-2 border-emerald-300 bg-emerald-400 text-slate-950 shadow-sm transition-all';
  } else {
    fmBtn.textContent = '🔒 Modo Livre: OFF (Ativar)';
    fmBtn.className = 'btn-3d px-4 py-2.5 rounded-xl text-xs font-extrabold border-2 border-white/25 bg-white/10 hover:bg-white/20 text-white transition-all';
  }

  document.querySelectorAll('.cat-chip').forEach(btn => {
    btn.querySelector('.chip-count').textContent = `(${getClassicPool(btn.dataset.cat).length})`;
  });
  $('pool-count-badge').textContent = `${getClassicPool(state.category).length} itens`;

  renderCampaignTrack();
}

function renderCampaignTrack() {
  const list = $('campaign-levels-list');
  if (!CATALOGOS) return;

  const palette = {
    emerald: { pill: 'bg-emerald-100 text-emerald-800', bar: 'bg-emerald-500', btn: 'bg-emerald-500 hover:bg-emerald-600 border-emerald-700', ring: 'border-emerald-200 hover:border-emerald-400', num: 'bg-emerald-600' },
    sky:     { pill: 'bg-sky-100 text-sky-800',         bar: 'bg-sky-500',     btn: 'bg-sky-600 hover:bg-sky-700 border-sky-800',         ring: 'border-sky-200 hover:border-sky-400',     num: 'bg-sky-600' },
    amber:   { pill: 'bg-amber-100 text-amber-800',     bar: 'bg-amber-500',   btn: 'bg-amber-500 hover:bg-amber-600 border-amber-700',   ring: 'border-amber-200 hover:border-amber-400', num: 'bg-amber-500' },
    violet:  { pill: 'bg-violet-100 text-violet-800',   bar: 'bg-violet-500',  btn: 'bg-violet-600 hover:bg-violet-700 border-violet-800',ring: 'border-violet-200 hover:border-violet-400',num: 'bg-violet-600' },
    rose:    { pill: 'bg-rose-100 text-rose-800',       bar: 'bg-rose-500',    btn: 'bg-rose-600 hover:bg-rose-700 border-rose-800',      ring: 'border-rose-200 hover:border-rose-400',   num: 'bg-rose-600' }
  };

  list.innerHTML = CATALOGOS.levels.map(lv => {
    const items = getLevelItems(lv.num);
    const solved = items.filter(i => state.campSolvedIds.has(i.id)).length;
    const pct = items.length ? Math.round((solved / items.length) * 100) : 0;
    const bossDone = state.bossesBeaten.has(lv.num);
    const unlocked = isLevelUnlocked(lv.num);
    const pal = palette[lv.color] || palette.emerald;

    let stars = 0;
    if (pct >= 30 || bossDone) stars = 1;
    if (pct >= 70 || bossDone) stars = 2;
    if ((pct >= 90 && bossDone) || pct === 100) stars = 3;
    const starStr = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);

    return `
      <div class="rounded-3xl border-2 border-b-4 p-5 sm:p-6 transition-all bg-white shadow-sm ${unlocked ? pal.ring : 'border-slate-200 opacity-70 bg-slate-50/80'}">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="flex items-start gap-4 flex-1">
            <div class="w-12 h-12 shrink-0 rounded-2xl ${unlocked ? pal.num : 'bg-slate-400'} text-white font-display font-extrabold text-xl flex items-center justify-center shadow-sm">
              ${unlocked ? lv.num : '🔒'}
            </div>
            <div class="space-y-1.5 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${pal.pill}">${lv.badge}</span>
                <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">${lv.mechanicLabel}</span>
                ${bossDone ? '<span class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">👑 Chefão vencido</span>' : ''}
              </div>
              <h2 class="text-lg sm:text-xl font-extrabold text-slate-900 leading-tight">${lv.name}</h2>
              <p class="text-xs sm:text-sm text-slate-600">${lv.desc}</p>

              <div class="flex items-center gap-3 pt-1 max-w-md">
                <div class="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                  <div class="h-full ${pal.bar} rounded-full transition-all duration-300" style="width:${pct}%"></div>
                </div>
                <span class="text-xs font-extrabold text-slate-700 shrink-0">${solved}/${items.length}</span>
                <span class="text-xs tracking-tight shrink-0" title="Estrelas do nível">${starStr}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row lg:flex-col gap-2 shrink-0 lg:w-48">
            ${unlocked ? `
              <button onclick="startCampaignLevel(${lv.num}, false)" class="btn-3d flex-1 py-2.5 px-4 rounded-xl ${pal.btn} text-white font-extrabold text-xs sm:text-sm border-b-4">
                ▶ Treinar Nível ${lv.num}
              </button>
              <button onclick="startCampaignLevel(${lv.num}, true)" class="btn-3d flex-1 py-2 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border-2 border-amber-300 border-b-4 font-extrabold text-xs">
                👑 ${bossDone ? 'Rejogar Chefão' : 'Desafio Chefão (5q • 3❤️)'}
              </button>
            ` : `
              <div class="text-xs font-bold text-slate-500 bg-slate-100 border border-slate-200 rounded-xl p-3 text-center">
                🔒 Vença o <strong>👑 Chefão do Nível ${lv.num - 1}</strong> ou ative o <strong>Modo Livre</strong> acima.
              </div>
            `}
          </div>
        </div>
      </div>`;
  }).join('');
}

// -----------------------------------------------------------------------------
// 5. MOTOR DA CAMPANHA (NÍVEIS 1 A 5 + CHEFÃO)
// -----------------------------------------------------------------------------
function resetGameHUD() {
  stopMatchTimer();
  state.score = 0; state.streak = 0; state.maxStreak = 0;
  state.correctCount = 0; state.totalAttempts = 0; state.mistakes = [];
  state.lives = 3;

  $('hud-score').textContent = '0';
  $('hud-streak').textContent = '0';
  $('game-progress-bar').style.width = '0%';
  ['hud-lives', 'hud-errors', 'hud-timer', 'stage-radar', 'stage-xray', 'stage-audit', 'stage-match', 'stage-quiz']
    .forEach(id => $(id).classList.add('hidden'));
}

function addMistake(item) {
  if (!state.mistakes.some(m => m.id === item.id)) state.mistakes.push(item);
}

function loseBossLife() {
  if (!state.isBoss) return false;
  state.lives = Math.max(0, state.lives - 1);
  $('hud-lives').textContent = '❤️'.repeat(state.lives) + '🤍'.repeat(3 - state.lives);
  return state.lives <= 0;
}

function startCampaignLevel(levelNum, isBoss = false, customQueue = null) {
  resetGameHUD();
  state.mode = 'campaign';
  state.activeLevel = levelNum;
  state.isBoss = isBoss;
  state.isMistakeReview = Boolean(customQueue);

  const lvMeta = CATALOGOS.levels.find(l => l.num === levelNum);
  const allForLevel = getLevelItems(levelNum);

  if (customQueue) {
    state.campQueue = [...customQueue];
  } else if (isBoss) {
    // Chefão: 5 desafios variados (no nível 5, garante 3 auditorias + 2 Raio-X)
    if (levelNum === 5) {
      const audits = shuffle(allForLevel.filter(i => i.mechanic === 'audit')).slice(0, 3);
      const xrays = shuffle(allForLevel.filter(i => i.mechanic === 'xray')).slice(0, 2);
      state.campQueue = shuffle([...audits, ...xrays]);
    } else {
      state.campQueue = shuffle(allForLevel).slice(0, 5);
    }
  } else {
    state.campQueue = prioritizeUnsolved(allForLevel, state.campSolvedIds).slice(0, state.campSize);
  }

  state.campIdx = 0;
  $('game-mode-title').textContent = state.isMistakeReview
    ? `🎯 Revisão • Nível ${levelNum}`
    : (isBoss ? `👑 Chefão — Nível ${levelNum}: ${lvMeta.name}` : `Nível ${levelNum}: ${lvMeta.name}`);

  if (isBoss) {
    state.lives = 3;
    $('hud-lives').classList.remove('hidden');
    $('hud-lives').textContent = '❤️❤️❤️';
  }

  showView('view-game');
  loadCampaignItem();
}

function loadCampaignItem() {
  const item = state.campQueue[state.campIdx];
  state.answeredCurrent = false;

  $('game-sub-info').textContent = `Desafio ${state.campIdx + 1} de ${state.campQueue.length}`;
  $('game-progress-bar').style.width = `${Math.round((state.campIdx / state.campQueue.length) * 100)}%`;

  ['stage-radar', 'stage-xray', 'stage-audit'].forEach(id => $(id).classList.add('hidden'));

  if (item.mechanic === 'radar') renderRadarStage(item);
  else if (item.mechanic === 'audit') renderAuditStage(item);
  else loadXrayStage(item);
}

function nextCampaignItem() {
  if (state.isBoss && state.lives <= 0) { finishGame(); return; }
  state.campIdx++;
  if (state.campIdx < state.campQueue.length) loadCampaignItem();
  else finishGame();
}

// --- MECÂNICA 1: RADAR DE TERMOS (NÍVEL 1) ---
function renderRadarStage(item) {
  $('stage-radar').classList.remove('hidden');
  $('radar-tag').textContent = `Nível 1 • ${item.title}`;
  $('radar-mission').textContent = item.mission;
  $('radar-feedback').classList.add('hidden');
  $('radar-hint-box').classList.add('hidden');

  const btnHint = $('btn-radar-hint');
  if (!state.isBoss && item.hint) {
    btnHint.classList.remove('hidden');
    $('radar-hint-box').innerHTML = `<strong>💡 Dica:</strong> ${item.hint}`;
  } else {
    btnHint.classList.add('hidden');
  }

  const box = $('radar-sentence-box');
  box.innerHTML = '';
  item.tokens.forEach((tk, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.idx = idx;
    btn.className = 'radar-tok-btn btn-3d px-3.5 py-2 rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-400 hover:bg-indigo-50/50 text-slate-900 font-bold transition-all';
    btn.textContent = tk.text;
    btn.onclick = () => handleRadarAnswer(idx);
    box.appendChild(btn);
  });
}

function showRadarHint() {
  $('radar-hint-box').classList.remove('hidden');
  $('btn-radar-hint').classList.add('hidden');
}

function handleRadarAnswer(clickedIdx) {
  if (state.answeredCurrent) return;
  state.answeredCurrent = true;
  state.totalAttempts++;

  const item = state.campQueue[state.campIdx];
  const okIdx = item.tokens.findIndex(t => t.ok);
  const isCorrect = clickedIdx === okIdx;

  document.querySelectorAll('.radar-tok-btn').forEach(btn => {
    btn.disabled = true;
    const i = Number(btn.dataset.idx);
    if (i === okIdx) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-emerald-500', 'bg-emerald-100', 'text-emerald-950', 'animate-pop');
    } else if (i === clickedIdx && !isCorrect) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-rose-500', 'bg-rose-100', 'text-rose-900', 'animate-shake');
    } else {
      btn.classList.add('opacity-45');
    }
  });

  const fbBox = $('radar-feedback');
  const fbTitle = $('radar-fb-title');
  const fbText = $('radar-fb-text');
  const btnNext = $('btn-radar-next');
  fbBox.classList.remove('hidden', 'bg-emerald-50', 'border-emerald-300', 'bg-rose-50', 'border-rose-300');
  btnNext.classList.remove('bg-emerald-600','hover:bg-emerald-700','border-emerald-800','bg-rose-600','hover:bg-rose-700','border-rose-800');

  let bossDead = false;
  if (isCorrect) {
    playSound('correct');
    state.correctCount++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    const pts = 80 + (state.streak - 1) * 15;
    state.score += pts;
    state.campSolvedIds.add(item.id);
    saveProgress();

    fbBox.classList.add('bg-emerald-50', 'border-emerald-300');
    fbTitle.className = 'font-extrabold text-base text-emerald-800';
    fbTitle.textContent = `✅ Na mosca! (+${pts} pts)`;
    fbText.className = 'text-sm font-medium text-emerald-900 mt-0.5';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-emerald-600', 'hover:bg-emerald-700', 'border-emerald-800');
  } else {
    playSound('wrong');
    state.streak = 0;
    addMistake(item);
    bossDead = loseBossLife();

    fbBox.classList.add('bg-rose-50', 'border-rose-300');
    fbTitle.className = 'font-extrabold text-base text-rose-800';
    fbTitle.textContent = `❌ Era "${item.tokens[okIdx].text}"`;
    fbText.className = 'text-sm font-medium text-rose-900 mt-0.5';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-rose-600', 'hover:bg-rose-700', 'border-rose-800');
  }

  $('hud-score').textContent = state.score;
  $('hud-streak').textContent = state.streak;
  if (bossDead) btnNext.textContent = 'Ver Resultado →';
  else if (state.campIdx === state.campQueue.length - 1) btnNext.textContent = 'Finalizar →';
  else btnNext.textContent = 'Próximo →';
}

// --- MECÂNICA 2: RAIO-X DA FRASE (NÍVEIS 2, 3, 4 E 5 HARDCORE) ---
function loadXrayStage(item) {
  $('stage-xray').classList.remove('hidden');
  state.xrayTargetStates = {};
  state.xraySentenceHadError = false;

  let firstIdx = null;
  item.tokens.forEach((tk, idx) => {
    if (typeof tk === 'object' && tk !== null) {
      state.xrayTargetStates[idx] = { solved: false, hadError: false };
      if (firstIdx === null) firstIdx = idx;
    }
  });
  state.xrayActiveTargetIdx = firstIdx;

  $('xray-pack-label').textContent = `Nível ${item.level} • ${item.title}`;
  $('xray-complete-banner').classList.add('hidden');
  $('xray-direct-reveal').classList.add('hidden');
  $('xray-direct-hint-box').classList.add('hidden');
  $('xray-question-card').classList.remove('hidden');

  const btnDirect = $('btn-direct-order-hint');
  if (item.directOrder && !state.isBoss) {
    btnDirect.classList.remove('hidden');
    $('xray-direct-hint-box').innerHTML = `<strong>🔄 Na ordem direta:</strong> "${item.directOrder}"`;
  } else {
    btnDirect.classList.add('hidden');
  }

  renderXraySentence();
  renderXrayQuestion();
}

function toggleDirectOrderHint() {
  $('xray-direct-hint-box').classList.toggle('hidden');
}

function renderXraySentence() {
  const item = state.campQueue[state.campIdx];
  const box = $('xray-sentence-box');
  box.innerHTML = '';

  const totalTargets = Object.keys(state.xrayTargetStates).length;
  const solvedCount = Object.values(state.xrayTargetStates).filter(s => s.solved).length;
  $('xray-target-counter').textContent = `Alvos: ${solvedCount}/${totalTargets}`;

  item.tokens.forEach((tk, idx) => {
    if (typeof tk === 'string') {
      const span = document.createElement('span');
      span.className = 'text-slate-700 px-0.5';
      span.textContent = tk;
      box.appendChild(span);
      return;
    }
    const st = state.xrayTargetStates[idx];
    const isActive = idx === state.xrayActiveTargetIdx && !st.solved;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.onclick = () => {
      if (!st.solved) {
        state.xrayActiveTargetIdx = idx;
        renderXraySentence();
        renderXrayQuestion();
      }
    };

    let cls = 'inline-flex flex-col items-center rounded-xl transition-all focus:outline-none ';
    cls += tk.comma ? 'px-2.5 py-0.5 mx-0.5 font-extrabold ' : 'px-2.5 py-1 ';

    if (st.solved) {
      cls += st.hadError
        ? 'bg-amber-100 border-2 border-amber-400 text-amber-950 cursor-default'
        : 'bg-emerald-100 border-2 border-emerald-400 text-emerald-950 cursor-default';
    } else if (isActive) {
      cls += 'bg-indigo-600 border-2 border-indigo-700 text-white xray-active-token cursor-pointer';
    } else {
      cls += tk.comma
        ? 'bg-rose-100 hover:bg-rose-200 border-2 border-dashed border-rose-400 text-rose-800 cursor-pointer'
        : 'bg-white hover:bg-indigo-50 border-2 border-dashed border-indigo-300 text-slate-900 cursor-pointer';
    }
    btn.className = cls;

    const label = document.createElement('span');
    label.textContent = tk.text;
    btn.appendChild(label);

    if (st.solved) {
      const tag = document.createElement('span');
      tag.className = `text-[10px] sm:text-[11px] font-extrabold uppercase tracking-tight px-1.5 py-0.5 rounded-md mt-0.5 ${st.hadError ? 'bg-amber-200 text-amber-900' : 'bg-emerald-200 text-emerald-900'}`;
      tag.textContent = tk.tag;
      btn.appendChild(tag);
    }
    box.appendChild(btn);
  });
}

function renderXrayQuestion() {
  const item = state.campQueue[state.campIdx];
  const idx = state.xrayActiveTargetIdx;
  $('xray-feedback').classList.add('hidden');
  if (idx === null || typeof item.tokens[idx] !== 'object') return;

  const tk = item.tokens[idx];
  $('xray-type-badge').textContent = CATALOGOS.xray_types[tk.cat] || 'Análise';
  $('xray-selected-text').textContent = tk.comma ? 'Vírgula ( , )' : `"${tk.text}"`;

  const optsBox = $('xray-options');
  optsBox.innerHTML = '';
  getXrayOptions(tk).forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.className = 'xray-opt-btn btn-3d text-left p-3.5 sm:p-4 rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-400 hover:bg-indigo-50/40 font-bold text-slate-800 text-xs sm:text-sm flex items-center gap-3';
    btn.dataset.value = opt;
    btn.innerHTML = `<span class="w-6 h-6 shrink-0 rounded-lg bg-slate-100 text-slate-600 text-xs font-extrabold flex items-center justify-center">${String.fromCharCode(65 + i)}</span><span>${opt}</span>`;
    btn.onclick = () => handleXrayAnswer(btn, opt);
    optsBox.appendChild(btn);
  });
}

function handleXrayAnswer(clickedBtn, selectedVal) {
  const item = state.campQueue[state.campIdx];
  const idx = state.xrayActiveTargetIdx;
  const st = state.xrayTargetStates[idx];
  if (!st || st.solved) return;

  const tk = item.tokens[idx];
  const isCorrect = selectedVal === tk.ans;

  state.totalAttempts++;
  st.solved = true;

  document.querySelectorAll('.xray-opt-btn').forEach(btn => {
    btn.disabled = true;
    if (btn.dataset.value === tk.ans) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-emerald-500', 'bg-emerald-50', 'text-emerald-900');
    } else if (btn === clickedBtn && !isCorrect) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-rose-500', 'bg-rose-50', 'text-rose-900', 'animate-shake');
    } else {
      btn.classList.add('opacity-45');
    }
  });

  const fbBox = $('xray-feedback');
  const fbTitle = $('xray-fb-title');
  const fbText = $('xray-fb-text');
  const btnNext = $('btn-xray-next-target');
  fbBox.classList.remove('hidden', 'bg-emerald-50', 'border-emerald-300', 'bg-amber-50', 'border-amber-300');
  btnNext.classList.remove('bg-emerald-600','hover:bg-emerald-700','border-emerald-800','bg-amber-600','hover:bg-amber-700','border-amber-800');

  let bossDead = false;
  if (isCorrect) {
    playSound('correct');
    state.correctCount++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    const pts = 50 + (state.streak - 1) * 10;
    state.score += pts;

    fbBox.classList.add('bg-emerald-50', 'border-emerald-300');
    fbTitle.className = 'font-extrabold text-sm sm:text-base text-emerald-800';
    fbTitle.textContent = `✅ Exato! (+${pts} pts)`;
    fbText.className = 'text-xs sm:text-sm font-medium text-emerald-900 mt-0.5';
    fbText.textContent = tk.exp;
    btnNext.classList.add('bg-emerald-600', 'hover:bg-emerald-700', 'border-emerald-800');
  } else {
    playSound('wrong');
    st.hadError = true;
    state.xraySentenceHadError = true;
    state.streak = 0;
    addMistake(item);
    bossDead = loseBossLife();

    fbBox.classList.add('bg-amber-50', 'border-amber-300');
    fbTitle.className = 'font-extrabold text-sm sm:text-base text-amber-900';
    fbTitle.textContent = `⚠️ Correto: ${tk.ans}`;
    fbText.className = 'text-xs sm:text-sm font-medium text-amber-950 mt-0.5';
    fbText.textContent = tk.exp;
    btnNext.classList.add('bg-amber-600', 'hover:bg-amber-700', 'border-amber-800');
  }

  $('hud-score').textContent = state.score;
  $('hud-streak').textContent = state.streak;
  renderXraySentence();

  const remaining = Object.keys(state.xrayTargetStates).find(k => !state.xrayTargetStates[k].solved);
  if (bossDead) btnNext.textContent = 'Ver Resultado →';
  else btnNext.textContent = remaining === undefined ? 'Ver Raio-X Completo ✓' : 'Próximo trecho →';
}

function selectNextPendingXrayTarget() {
  if (state.isBoss && state.lives <= 0) { finishGame(); return; }
  const remainingKey = Object.keys(state.xrayTargetStates).find(k => !state.xrayTargetStates[k].solved);
  if (remainingKey !== undefined) {
    state.xrayActiveTargetIdx = Number(remainingKey);
    renderXraySentence();
    renderXrayQuestion();
    return;
  }

  const item = state.campQueue[state.campIdx];
  state.campSolvedIds.add(item.id);
  saveProgress();

  const totalT = Object.keys(state.xrayTargetStates).length;
  const perfectT = Object.values(state.xrayTargetStates).filter(s => !s.hadError).length;

  $('xray-question-card').classList.add('hidden');
  $('xray-complete-summary').textContent = `Você acertou ${perfectT} de ${totalT} trechos de primeira.`;

  const reveal = $('xray-direct-reveal');
  if (item.directOrder) {
    reveal.innerHTML = `<strong class="text-indigo-700">🔄 Ordem Direta Desdobrada:</strong> "${item.directOrder}"`;
    reveal.classList.remove('hidden');
  } else {
    reveal.classList.add('hidden');
  }

  $('xray-complete-banner').classList.remove('hidden');
  $('btn-xray-next-sentence').textContent = state.campIdx === state.campQueue.length - 1 ? 'Finalizar Rodada →' : 'Próxima Frase →';
  playSound('win');
}

// --- MECÂNICA 3: AUDITORIA DE BANCA / CAÇA AO ERRO (NÍVEL 5) ---
function renderAuditStage(item) {
  $('stage-audit').classList.remove('hidden');
  $('audit-tag').textContent = `🕵️ Auditoria • ${item.tag}`;
  $('audit-feedback').classList.add('hidden');
  $('audit-corrected-box').classList.add('hidden');
  $('audit-valid-wrap').classList.remove('hidden');

  const btnValid = $('btn-audit-correct');
  btnValid.disabled = false;
  btnValid.className = 'btn-3d px-6 py-3 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-2 border-emerald-300 border-b-4 font-extrabold text-sm';

  const box = $('audit-sentence-box');
  box.innerHTML = '';
  item.tokens.forEach((tk, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.idx = idx;
    const pad = tk.comma ? 'px-3 py-1.5 font-extrabold' : 'px-3.5 py-2';
    btn.className = `audit-tok-btn btn-3d ${pad} rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-rose-400 hover:bg-rose-50/50 text-slate-900 font-bold transition-all`;
    btn.textContent = tk.text;
    btn.onclick = () => handleAuditAnswer(idx);
    box.appendChild(btn);
  });
}

function handleAuditAnswer(clickedIdx) {
  if (state.answeredCurrent) return;
  state.answeredCurrent = true;
  state.totalAttempts++;

  const item = state.campQueue[state.campIdx];
  const errIdx = item.tokens.findIndex(t => t.error); // -1 se frase 100% correta
  const isCorrect = clickedIdx === errIdx;

  const btnValid = $('btn-audit-correct');
  btnValid.disabled = true;

  document.querySelectorAll('.audit-tok-btn').forEach(btn => {
    btn.disabled = true;
    const i = Number(btn.dataset.idx);
    if (errIdx === -1) {
      btn.classList.remove('border-slate-200', 'bg-white');
      if (i === clickedIdx) btn.classList.add('border-rose-500', 'bg-rose-100', 'text-rose-900', 'animate-shake');
      else btn.classList.add('border-emerald-400', 'bg-emerald-50', 'text-emerald-900');
    } else if (i === errIdx) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add(isCorrect ? 'border-emerald-500' : 'border-amber-500', isCorrect ? 'bg-emerald-100' : 'bg-amber-100', 'text-slate-950', 'animate-pop');
    } else if (i === clickedIdx && !isCorrect) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-rose-500', 'bg-rose-100', 'text-rose-900', 'animate-shake');
    } else {
      btn.classList.add('opacity-50');
    }
  });

  if (errIdx === -1 && isCorrect) {
    btnValid.className = 'px-6 py-3 rounded-2xl bg-emerald-500 text-white border-2 border-emerald-600 font-extrabold text-sm animate-pop';
  } else if (clickedIdx === -1 && !isCorrect) {
    btnValid.className = 'px-6 py-3 rounded-2xl bg-rose-100 text-rose-800 border-2 border-rose-400 font-extrabold text-sm animate-shake';
  }

  const fbBox = $('audit-feedback');
  const fbTitle = $('audit-fb-title');
  const fbText = $('audit-fb-text');
  const btnNext = $('btn-audit-next');
  fbBox.classList.remove('hidden', 'bg-emerald-50', 'border-emerald-300', 'bg-rose-50', 'border-rose-300');
  btnNext.classList.remove('bg-emerald-600','hover:bg-emerald-700','border-emerald-800','bg-rose-600','hover:bg-rose-700','border-rose-800');

  let bossDead = false;
  if (isCorrect) {
    playSound('correct');
    state.correctCount++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    const pts = 120 + (state.streak - 1) * 20;
    state.score += pts;
    state.campSolvedIds.add(item.id);
    saveProgress();

    fbBox.classList.add('bg-emerald-50', 'border-emerald-300');
    fbTitle.className = 'font-extrabold text-base text-emerald-800';
    fbTitle.textContent = errIdx === -1
      ? `✅ Auditoria perfeita! A frase estava 100% correta! (+${pts} pts)`
      : `✅ Erro detectado! (+${pts} pts)`;
    fbText.className = 'text-sm font-medium text-emerald-900 mt-0.5';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-emerald-600', 'hover:bg-emerald-700', 'border-emerald-800');
  } else {
    playSound('wrong');
    state.streak = 0;
    addMistake(item);
    bossDead = loseBossLife();

    fbBox.classList.add('bg-rose-50', 'border-rose-300');
    fbTitle.className = 'font-extrabold text-base text-rose-800';
    fbTitle.textContent = errIdx === -1
      ? '❌ Pegadinha! A frase estava 100% correta!'
      : `❌ O erro estava em "${item.tokens[errIdx].text}"`;
    fbText.className = 'text-sm font-medium text-rose-900 mt-0.5';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-rose-600', 'hover:bg-rose-700', 'border-rose-800');
  }

  const corrBox = $('audit-corrected-box');
  if (item.corrected) {
    corrBox.innerHTML = `<strong class="text-emerald-700">✍️ Forma correta:</strong> ${item.corrected}`;
    corrBox.classList.remove('hidden');
  } else {
    corrBox.classList.add('hidden');
  }

  $('hud-score').textContent = state.score;
  $('hud-streak').textContent = state.streak;
  if (bossDead) btnNext.textContent = 'Ver Resultado →';
  else if (state.campIdx === state.campQueue.length - 1) btnNext.textContent = 'Finalizar →';
  else btnNext.textContent = 'Próximo →';
}

// -----------------------------------------------------------------------------
// 6. TREINO RÁPIDO (RELÂMPAGO, CONEXÃO E LACUNA — 200 QUESTÕES)
// -----------------------------------------------------------------------------
function startClassicMode(mode, customPool = null) {
  resetGameHUD();
  state.mode = mode;
  state.isBoss = false;
  state.isMistakeReview = Boolean(customPool);
  showView('view-game');
  if (mode === 'match') initMatchMode(customPool);
  else initQuizMode(mode, customPool);
}

function initMatchMode(customPool) {
  $('game-mode-title').textContent = state.isMistakeReview ? '🔗 Revisão: Conexão' : '🔗 Conexão Rápida';
  $('stage-match').classList.remove('hidden');
  $('hud-timer').classList.remove('hidden');
  $('hud-errors').classList.remove('hidden');

  const rawPool = customPool ? shuffle([...customPool]) : prioritizeUnsolved(getClassicPool(), state.masteredIds);
  const pairCount = customPool ? Math.min(10, rawPool.length) : getMatchPairCount();

  const usedGroups = new Set();
  const usedTargets = new Set();
  const selected = [];
  for (const item of rawPool) {
    const grp = item.mGroup || item.mKey;
    if (!usedGroups.has(grp) && !usedTargets.has(item.mTarget)) {
      usedGroups.add(grp);
      usedTargets.add(item.mTarget);
      selected.push(item);
      if (selected.length === pairCount) break;
    }
  }

  state.matchPairs = selected;
  state.matchSelectedLeft = null;
  state.matchSelectedRight = null;
  state.matchSolvedIds = new Set();
  state.matchErrors = 0;
  state.matchLocked = false;
  state.matchTimerSec = 0;

  $('hud-errors').textContent = 'Erros: 0';
  $('hud-timer').textContent = '00:00';
  $('game-sub-info').textContent = `Conecte ${selected.length} pares`;

  state.matchTimerId = setInterval(() => {
    state.matchTimerSec++;
    $('hud-timer').textContent = formatTime(state.matchTimerSec);
  }, 1000);

  renderMatchBoard();
}

function stopMatchTimer() {
  if (state.matchTimerId) { clearInterval(state.matchTimerId); state.matchTimerId = null; }
}

function renderMatchBoard() {
  const colL = $('match-col-left');
  const colR = $('match-col-right');
  colL.innerHTML = '';
  colR.innerHTML = '';

  shuffle(state.matchPairs).forEach(item => {
    const btn = document.createElement('button');
    btn.id = `m-left-${item.id}`;
    btn.className = 'btn-3d w-full min-h-[56px] p-3 rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-300 text-slate-900 font-extrabold text-xs sm:text-sm text-center flex items-center justify-center';
    btn.textContent = item.term;
    btn.onclick = () => selectMatchCard('left', item.id);
    colL.appendChild(btn);
  });

  shuffle(state.matchPairs).forEach(item => {
    const btn = document.createElement('button');
    btn.id = `m-right-${item.id}`;
    btn.className = 'btn-3d w-full min-h-[56px] p-3 rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-300 text-slate-700 font-bold text-xs sm:text-sm text-center flex items-center justify-center';
    btn.textContent = item.mTarget;
    btn.onclick = () => selectMatchCard('right', item.id);
    colR.appendChild(btn);
  });
}

function selectMatchCard(side, id) {
  if (state.matchLocked || state.matchSolvedIds.has(id)) return;
  if (side === 'left') {
    if (state.matchSelectedLeft) styleMatchCard(`m-left-${state.matchSelectedLeft}`, 'default');
    state.matchSelectedLeft = id;
    styleMatchCard(`m-left-${id}`, 'selected');
  } else {
    if (state.matchSelectedRight) styleMatchCard(`m-right-${state.matchSelectedRight}`, 'default');
    state.matchSelectedRight = id;
    styleMatchCard(`m-right-${id}`, 'selected');
  }
  if (state.matchSelectedLeft && state.matchSelectedRight) checkMatchPair();
}

function styleMatchCard(elId, status) {
  const el = $(elId);
  if (!el) return;
  el.classList.remove(
    'border-slate-200','bg-white','text-slate-900','text-slate-700',
    'border-indigo-500','bg-indigo-50','text-indigo-800','ring-2','ring-indigo-200',
    'border-emerald-500','bg-emerald-50','text-emerald-700','opacity-45',
    'border-rose-500','bg-rose-50','text-rose-700','animate-shake','animate-pop'
  );
  if (status === 'default') el.classList.add('border-slate-200','bg-white', elId.includes('left') ? 'text-slate-900' : 'text-slate-700');
  else if (status === 'selected') el.classList.add('border-indigo-500','bg-indigo-50','text-indigo-800','ring-2','ring-indigo-200');
  else if (status === 'correct') { el.classList.add('border-emerald-500','bg-emerald-50','text-emerald-700','animate-pop','opacity-45'); el.disabled = true; }
  else if (status === 'wrong') el.classList.add('border-rose-500','bg-rose-50','text-rose-700','animate-shake');
}

function checkMatchPair() {
  state.matchLocked = true;
  state.totalAttempts++;
  const lId = state.matchSelectedLeft;
  const rId = state.matchSelectedRight;

  if (lId === rId) {
    playSound('correct');
    state.correctCount++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    state.score += 30 + Math.min(state.streak * 5, 40);
    state.matchSolvedIds.add(lId);
    state.masteredIds.add(lId);

    styleMatchCard(`m-left-${lId}`, 'correct');
    styleMatchCard(`m-right-${rId}`, 'correct');
    $('hud-score').textContent = state.score;
    $('hud-streak').textContent = state.streak;
    $('game-progress-bar').style.width = `${Math.round((state.matchSolvedIds.size / state.matchPairs.length) * 100)}%`;

    state.matchSelectedLeft = null;
    state.matchSelectedRight = null;
    state.matchLocked = false;

    if (state.matchSolvedIds.size === state.matchPairs.length) {
      stopMatchTimer();
      state.score += Math.max(0, 80 - state.matchTimerSec);
      setTimeout(finishGame, 350);
    }
  } else {
    playSound('wrong');
    state.streak = 0;
    state.matchErrors++;
    $('hud-streak').textContent = '0';
    $('hud-errors').textContent = `Erros: ${state.matchErrors}`;
    const wrongItem = state.matchPairs.find(p => p.id === lId);
    if (wrongItem) addMistake(wrongItem);

    styleMatchCard(`m-left-${lId}`, 'wrong');
    styleMatchCard(`m-right-${rId}`, 'wrong');
    setTimeout(() => {
      styleMatchCard(`m-left-${lId}`, 'default');
      styleMatchCard(`m-right-${rId}`, 'default');
      state.matchSelectedLeft = null;
      state.matchSelectedRight = null;
      state.matchLocked = false;
    }, 420);
  }
}

function initQuizMode(mode, customPool) {
  const isSprint = mode === 'sprint';
  $('game-mode-title').textContent = isSprint
    ? (state.isMistakeReview ? '⚡ Revisão: Relâmpago' : '⚡ Desafio Relâmpago')
    : (state.isMistakeReview ? '📝 Revisão: Lacuna' : '📝 Lacuna de Prova');
  $('stage-quiz').classList.remove('hidden');

  if (isSprint) {
    state.lives = 3;
    $('hud-lives').classList.remove('hidden');
    $('hud-lives').textContent = '❤️❤️❤️';
  }

  const pool = customPool ? shuffle([...customPool]) : prioritizeUnsolved(getClassicPool(), state.masteredIds);
  const limit = customPool ? pool.length : Math.min(state.roundSize, pool.length);
  state.quizItems = pool.slice(0, limit);
  state.quizIndex = 0;
  renderQuizQuestion();
}

function renderQuizQuestion() {
  state.answeredCurrent = false;
  const item = state.quizItems[state.quizIndex];
  const isGap = state.mode === 'gap';

  $('game-sub-info').textContent = `Questão ${state.quizIndex + 1} de ${state.quizItems.length}`;
  $('game-progress-bar').style.width = `${Math.round((state.quizIndex / state.quizItems.length) * 100)}%`;

  const catLabels = { coord: 'Conjunção Coordenativa', subord: 'Subordinativa', pron: 'Pronomes', sintaxe: 'Regência, Crase & Concord.' };
  $('quiz-cat-pill').textContent = (item.trap ? '🔥 Pegadinha • ' : '') + (catLabels[item.cat] || 'Sintaxe');

  const btnHint = $('btn-hint');
  const hintBox = $('quiz-hint-box');
  hintBox.classList.add('hidden');
  if (isGap && item.hint) {
    btnHint.classList.remove('hidden');
    hintBox.innerHTML = `<strong>💡 Dica:</strong> ${item.hint}`;
  } else {
    btnHint.classList.add('hidden');
  }

  const promptEl = $('quiz-prompt');
  if (isGap) {
    promptEl.innerHTML = item.gs.replace(
      /\[ ___ \]/g,
      '<span class="inline-block px-3 py-0.5 mx-1 rounded-lg bg-indigo-100 text-indigo-700 border-b-2 border-indigo-400 font-mono text-base">_____</span>'
    );
  } else {
    promptEl.textContent = item.sq;
  }

  const opts = isGap ? getGapOptions(item) : getSprintOptions(item);
  const container = $('quiz-options');
  container.innerHTML = '';

  opts.forEach((opt, idx) => {
    const btn = document.createElement('button');
    btn.className = 'quiz-opt-btn btn-3d text-left p-4 rounded-2xl border-2 border-slate-200 border-b-4 bg-white hover:border-indigo-400 hover:bg-indigo-50/40 font-bold text-slate-800 text-sm flex items-center gap-3';
    btn.dataset.value = opt;
    btn.innerHTML = `<span class="w-7 h-7 shrink-0 rounded-lg bg-slate-100 text-slate-600 text-xs font-extrabold flex items-center justify-center">${String.fromCharCode(65 + idx)}</span><span>${opt}</span>`;
    btn.onclick = () => handleQuizAnswer(btn, opt);
    container.appendChild(btn);
  });

  $('quiz-feedback').classList.add('hidden');
}

function showHint() {
  $('quiz-hint-box').classList.remove('hidden');
  $('btn-hint').classList.add('hidden');
}

function handleQuizAnswer(clickedBtn, selectedVal) {
  if (state.answeredCurrent) return;
  state.answeredCurrent = true;
  state.totalAttempts++;

  const item = state.quizItems[state.quizIndex];
  const correctVal = state.mode === 'gap' ? item.ga : item.sa;
  const isCorrect = selectedVal === correctVal;

  document.querySelectorAll('.quiz-opt-btn').forEach(btn => {
    btn.disabled = true;
    if (btn.dataset.value === correctVal) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-emerald-500', 'bg-emerald-50', 'text-emerald-900');
    } else if (btn === clickedBtn && !isCorrect) {
      btn.classList.remove('border-slate-200', 'bg-white');
      btn.classList.add('border-rose-500', 'bg-rose-50', 'text-rose-900', 'animate-shake');
    } else {
      btn.classList.add('opacity-45');
    }
  });

  const fbBox = $('quiz-feedback');
  const fbTitle = $('feedback-title');
  const fbText = $('feedback-text');
  const btnNext = $('btn-next-q');
  fbBox.classList.remove('hidden', 'bg-emerald-50', 'border-emerald-300', 'bg-rose-50', 'border-rose-300');
  btnNext.classList.remove('bg-emerald-500','hover:bg-emerald-600','border-emerald-700','bg-rose-600','hover:bg-rose-700','border-rose-800');

  if (isCorrect) {
    playSound('correct');
    state.correctCount++;
    state.streak++;
    if (state.streak > state.maxStreak) state.maxStreak = state.streak;
    state.masteredIds.add(item.id);

    const pts = 100 + (state.streak - 1) * 20;
    state.score += pts;

    fbBox.classList.add('bg-emerald-50', 'border-emerald-300');
    fbTitle.className = 'font-extrabold text-base text-emerald-800';
    fbTitle.textContent = `✅ Certo! (+${pts} pts)`;
    fbText.className = 'text-sm font-medium text-emerald-900';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-emerald-500', 'hover:bg-emerald-600', 'border-emerald-700');
  } else {
    playSound('wrong');
    state.streak = 0;
    addMistake(item);

    if (state.mode === 'sprint') {
      state.lives--;
      $('hud-lives').textContent = '❤️'.repeat(state.lives) + '🤍'.repeat(3 - state.lives);
    }

    fbBox.classList.add('bg-rose-50', 'border-rose-300');
    fbTitle.className = 'font-extrabold text-base text-rose-800';
    fbTitle.textContent = `❌ Resposta certa: ${correctVal}`;
    fbText.className = 'text-sm font-medium text-rose-900';
    fbText.textContent = item.exp;
    btnNext.classList.add('bg-rose-600', 'hover:bg-rose-700', 'border-rose-800');
  }

  $('hud-score').textContent = state.score;
  $('hud-streak').textContent = state.streak;

  if (state.mode === 'sprint' && state.lives <= 0) btnNext.textContent = 'Ver Resultado →';
  else if (state.quizIndex === state.quizItems.length - 1) btnNext.textContent = 'Finalizar →';
  else btnNext.textContent = 'Continuar →';
}

function nextQuizQuestion() {
  if (state.mode === 'sprint' && state.lives <= 0) { finishGame(); return; }
  state.quizIndex++;
  if (state.quizIndex < state.quizItems.length) renderQuizQuestion();
  else finishGame();
}

// -----------------------------------------------------------------------------
// 7. RESULTADO, COROA DO CHEFÃO & REVISÃO DE ERROS
// -----------------------------------------------------------------------------
function finishGame() {
  $('game-progress-bar').style.width = '100%';
  const accuracy = state.totalAttempts > 0 ? Math.round((state.correctCount / state.totalAttempts) * 100) : 0;
  let gainedXp = Math.max(10, Math.round(state.score / 5));

  const bossWon = state.mode === 'campaign' && state.isBoss && state.lives > 0;
  const bossLost = state.mode === 'campaign' && state.isBoss && state.lives <= 0;

  if (bossWon) {
    state.bossesBeaten.add(state.activeLevel);
    gainedXp += 250;
  }

  state.xp += gainedXp;
  if (!state.isMistakeReview && state.mode !== 'campaign' && state.score > (state.records[state.mode] || 0)) {
    state.records[state.mode] = state.score;
  }
  saveProgress();
  updateHomeUI();

  $('res-score').textContent = state.score;
  $('res-accuracy').textContent = `${accuracy}%`;
  $('res-combo').textContent = state.maxStreak;
  $('res-xp').textContent = `+${gainedXp}`;

  const btnNextLv = $('btn-next-level');
  btnNextLv.classList.add('hidden');

  if (bossWon) {
    playSound('win');
    $('result-emoji').textContent = '👑';
    $('result-title').textContent = `Chefão do Nível ${state.activeLevel} Derrotado!`;
    $('result-subtitle').textContent = state.activeLevel < 5
      ? `Você ganhou +250 XP bônus e desbloqueou o Nível ${state.activeLevel + 1}!`
      : 'Você zerou toda a Campanha da Sintaxe! (+250 XP bônus)';
    if (state.activeLevel < 5) {
      btnNextLv.textContent = `🚀 Avançar para o Nível ${state.activeLevel + 1}`;
      btnNextLv.classList.remove('hidden');
    }
  } else if (bossLost) {
    playSound('wrong');
    $('result-emoji').textContent = '🛡️';
    $('result-title').textContent = 'O Chefão resistiu desta vez!';
    $('result-subtitle').textContent = 'Suas 3 vidas acabaram. Revise os pontos abaixo e tente de novo!';
  } else if (accuracy >= 90) {
    playSound('win');
    $('result-emoji').textContent = '🏆';
    $('result-title').textContent = 'Nível de Gabarito!';
    $('result-subtitle').textContent = 'Precisão cirúrgica nesta rodada.';
  } else if (accuracy >= 70) {
    playSound('win');
    $('result-emoji').textContent = '🚀';
    $('result-title').textContent = 'Excelente Evolução!';
    $('result-subtitle').textContent = 'O padrão está ficando automático.';
  } else {
    playSound('win');
    $('result-emoji').textContent = '💪';
    $('result-title').textContent = 'Bom Treino!';
    $('result-subtitle').textContent = 'Use o botão abaixo para atacar exatamente os pontos que escaparam.';
  }

  const mistakesBox = $('result-mistakes-box');
  const mistakesList = $('result-mistakes-list');
  const btnRetry = $('btn-retry-mistakes');

  if (state.mistakes.length > 0) {
    mistakesBox.classList.remove('hidden');
    btnRetry.classList.remove('hidden');
    $('retry-mistakes-label').textContent = state.mode === 'campaign' ? 'Treinar só os desafios em que errei' : 'Treinar só os que errei';
    $('mistake-count-btn').textContent = state.mistakes.length;

    mistakesList.innerHTML = '';
    state.mistakes.forEach(item => {
      const div = document.createElement('div');
      div.className = 'p-4 rounded-2xl bg-rose-50/70 border border-rose-200 text-left space-y-1';
      if (state.mode === 'campaign') {
        const fullText = item.tokens.map(t => (typeof t === 'string' ? t : t.text)).join(' ').replace(/\s+,/g, ',');
        div.innerHTML = `
          <div class="font-extrabold text-slate-900 text-sm">${item.title}</div>
          <p class="text-xs sm:text-sm text-slate-700 italic">"${fullText}"</p>
          ${item.exp ? `<p class="text-xs text-slate-600 pt-0.5">${item.exp}</p>` : ''}
          ${item.directOrder ? `<p class="text-xs text-indigo-700 font-semibold">🔄 Ordem direta: "${item.directOrder}"</p>` : ''}
          ${item.corrected ? `<p class="text-xs text-emerald-700 font-semibold">✍️ Corrigida: ${item.corrected}</p>` : ''}`;
      } else {
        div.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-extrabold text-slate-900">${item.term}</span>
            <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">${item.mTarget}</span>
          </div>
          <p class="text-sm text-slate-700 mt-1">${item.exp}</p>`;
      }
      mistakesList.appendChild(div);
    });
  } else {
    mistakesBox.classList.add('hidden');
    btnRetry.classList.add('hidden');
  }

  showView('view-result');
}

function playNextLevel() {
  if (state.activeLevel < 5) startCampaignLevel(state.activeLevel + 1, false);
}

function restartCurrentMode() {
  if (state.mode === 'campaign') startCampaignLevel(state.activeLevel, state.isBoss);
  else startClassicMode(state.mode);
}

function retryMistakes() {
  if (!state.mistakes.length) return;
  const list = [...state.mistakes];
  if (state.mode === 'campaign') startCampaignLevel(state.activeLevel, false, list);
  else startClassicMode(state.mode, list);
}

// -----------------------------------------------------------------------------
// 8. MODAIS (COLA RÁPIDA & RESET)
// -----------------------------------------------------------------------------
function renderCheatCards(query = '') {
  const container = $('cheat-list');
  if (!CATALOGOS) return;
  const q = query.trim().toLowerCase();
  const filtered = CATALOGOS.cheat_cards.filter(c =>
    !q || c.title.toLowerCase().includes(q) || c.body.toLowerCase().includes(q)
  );
  if (!filtered.length) {
    container.innerHTML = '<p class="text-center text-slate-500 py-8 font-medium">Nenhum tópico encontrado.</p>';
    return;
  }
  const bgMap = {
    indigo: 'bg-indigo-50/70 border-indigo-200',
    amber: 'bg-amber-50/70 border-amber-200',
    rose: 'bg-rose-50/70 border-rose-200',
    emerald: 'bg-emerald-50/70 border-emerald-200'
  };
  container.innerHTML = filtered.map(c => `
    <div class="p-4 rounded-2xl border ${bgMap[c.color] || 'bg-slate-50 border-slate-200'} space-y-1.5">
      <div class="font-extrabold text-slate-900 text-sm sm:text-base">${c.title}</div>
      <div class="text-xs sm:text-sm text-slate-700 leading-relaxed">${c.body}</div>
    </div>`).join('');
}

function openCheatSheet() { $('cheat-search').value = ''; renderCheatCards(''); $('modal-cheat').classList.remove('hidden'); }
function closeCheatSheet() { $('modal-cheat').classList.add('hidden'); }
function filterCheatSheet() { renderCheatCards($('cheat-search').value); }
function openResetModal() { $('modal-reset').classList.remove('hidden'); }
function closeResetModal() { $('modal-reset').classList.add('hidden'); }

function confirmResetProgress() {
  state.xp = 0;
  state.campSolvedIds = new Set();
  state.bossesBeaten = new Set();
  state.masteredIds = new Set();
  state.records = { sprint: 0, match: 0, gap: 0 };
  try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  closeResetModal();
  updateHomeUI();
}

$('modal-cheat').addEventListener('click', e => { if (e.target.id === 'modal-cheat') closeCheatSheet(); });
$('modal-reset').addEventListener('click', e => { if (e.target.id === 'modal-reset') closeResetModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeCheatSheet(); closeResetModal(); } });

// -----------------------------------------------------------------------------
// 9. BOOTSTRAP — CARREGA OS 3 BANCOS JSON
// -----------------------------------------------------------------------------
async function boot() {
  try {
    const [catRes, campRes, classicRes] = await Promise.all([
      fetch('./data/catalogos.json'),
      fetch('./data/campanha.json'),
      fetch('./data/questoes.json')
    ]);
    if (!catRes.ok || !campRes.ok || !classicRes.ok) {
      throw new Error('Falha HTTP ao carregar os arquivos em ./data/');
    }
    CATALOGOS = await catRes.json();
    CAMPANHA_DB = await campRes.json();
    CLASSIC_DB = await classicRes.json();

    loadProgress();
    selectHomeTab('campaign');
    selectCampSize(10);
    selectCategory('all');
    selectRoundSize(10);
    updateHomeUI();
    showView('view-home');
  } catch (err) {
    console.error(err);
    $('loading-title').textContent = 'Não foi possível carregar os arquivos JSON localmente';
    $('loading-desc').innerHTML =
      'Se você abriu o <code>index.html</code> com clique duplo (<code>file://</code>), o navegador bloqueia a leitura de JSON por CORS.<br><br>' +
      '<strong>Para funcionar:</strong> suba os arquivos no <strong>GitHub Pages</strong> (funciona direto!) ou abra com <strong>Live Server</strong> no VS Code.';
  }
}

boot();
