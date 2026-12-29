// 将棋プロ道場 (Shogi Pro Dojo) — UI controller
// Talks to the Fairy-Stockfish NNUE server through ./api/*, and falls back to the
// bundled JS engine whenever the server cannot answer.

import {
  SENTE, GOTE, opp, STARTPOS_SFEN, HAND_ORDER, PIECE_KANJI, PIECE_KANJI_KIF,
  parseSfen, stateToSfen, positionKey, generateLegalMoves, applyMove, parseUsiMove,
  moveToKif, isInCheck, findKing, sqToRC, sqToJapanese, promoteType,
  checkNyugyokuDeclaration, evaluateGameStatus,
} from './engine/shogi-rules.js';
import { RANK_TIERS, getLevelConfig, getTierForLevel } from './engine/levels.js';
import { analyzePositionJS, chooseMoveJS, assessSquareSafety } from './engine/js-ai.js';
import { PIECE_GUIDE, CORE_RULES_CARDS, OPENING_LESSONS, TSUMESHOGI_PUZZLES } from './engine/dojo-data.js';
import { soundFX } from './engine/sound.js';
import {
  analyzeBoardForCoach, mergeNnueIntoCoach, buildProgressiveHint,
  inspectSelectedPieceMoves, classifyPlayerMoveMistake,
  loadCoachStats, saveCoachStats, recordMoveStats,
  computeGrowthProfile, renderGrowthRadarSvg,
} from './engine/coach.js';

// ---------------------------------------------------------------- save data

const STORAGE_KEY = 'shogi_pro_dojo_save_v1';

const DEFAULT_SAVE = {
  currentLevel: 1,
  clearedLevels: [],
  wins: 0,
  losses: 0,
  draws: 0,
  solvedDojo: [],
  soundOn: true,
  alwaysCoachOn: true,
  theme: 'light',
};

function loadSave() {
  const fresh = { ...DEFAULT_SAVE, clearedLevels: [], solvedDojo: [] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...fresh, ...JSON.parse(raw) } : fresh;
  } catch {
    return fresh;
  }
}

function persistSave() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saveData));
  } catch {}
}

const saveData = loadSave();
soundFX.enabled = saveData.soundOn !== false;
const coachStats = loadCoachStats();

// ---------------------------------------------------------------- state

const game = {
  startSfen: STARTPOS_SFEN,
  state: parseSfen(STARTPOS_SFEN),
  moves: [],          // { usi, kif, move, stateAfter, evalCp, winPct, mateIn, grade, gradeJa, bestUsi, bestKif, bestReason, cpDrop }
  historyKeys: [positionKey(parseSfen(STARTPOS_SFEN))],
  historyChecks: [false],
  viewPly: 0,         // < moves.length while replaying
  playerSide: SENTE,
  flipped: false,
  level: saveData.currentLevel || 1,
  selectedSq: -1,
  selectedHand: null,
  legalMovesCache: [],
  hintLines: [],
  lastEvalCp: 0,
  lastWinPct: 50,
  lastMate: null,
  aiBusy: false,
  gameOver: null,
  reviewData: null,
  pendingPromo: null,
  serverOnline: false,
};

const dojo = {
  mode: 'tsume', // 'tsume' | 'opening'
  activeId: TSUMESHOGI_PUZZLES[0].id,
  state: parseSfen(TSUMESHOGI_PUZZLES[0].sfen),
  stepIdx: 0,
  selectedSq: -1,
  selectedHand: null,
  lastMove: null,
  hintMove: null,
  completed: false,
  run: 0, // bumps on every (re)load so late replies cannot land on another board
};

const coach = {
  analysis: null,
  cacheKey: null,
  nnueRes: null,
  bgToken: 0,
  hintStage: 0,          // 0=off, 1=awareness, 2=highlight piece, 3=arrows+candidates
  hintData: null,
  recommendedDrill: null,
  selectionTipActive: false,
};
const isCoachOn = () => saveData.alwaysCoachOn !== false;

// Bumped whenever the position changes hands. Async work captures it and gives up
// if it moved on, so an undo or new game can never be overwritten by an old answer.
let epoch = 0;
let pendingLevel = game.level;
let inspectedLevel = 1;

const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const desktopQuery = window.matchMedia('(min-width: 901px) and (min-height: 501px)');
const landscapeQuery = window.matchMedia('(max-height: 500px) and (orientation: landscape)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Each of the ten rank tiers wears a piece, climbing from pawn to king.
const TIER_KOMA = ['P', 'L', 'N', 'S', 'G', 'B', 'R', '+B', '+R', 'K'];
const tierKoma = (level) => TIER_KOMA[RANK_TIERS.indexOf(getTierForLevel(level))];

function setKoma(el, type, kanji = type === 'K' ? '王' : PIECE_KANJI[type]) {
  el.dataset.p = type;
  el.classList.toggle('promoted', type.startsWith('+'));
  el.innerHTML = `<span class="glyph">${kanji}</span>`;
}
const komaHtml = (type, cls, kanji = type === 'K' ? '王' : PIECE_KANJI[type]) =>
  `<span class="koma ${cls}${type.startsWith('+') ? ' promoted' : ''}" data-p="${type}" aria-hidden="true"><span class="glyph">${kanji}</span></span>`;

const levelName = (cfg) => cfg.name.replace(/^Lv\.\d+\s*/, '');

function cpToWinPctLocal(senteCp, mate = null) {
  if (mate !== null && mate !== undefined && mate !== 0) return mate > 0 ? 99 : 1;
  const c = Math.max(-4000, Math.min(4000, senteCp || 0));
  return Math.max(1, Math.min(99, Math.round(100 / (1 + Math.exp(-c / 600)))));
}

// ---------------------------------------------------------------- engine access

const IS_STATIC_HOST = /\.github\.io$/i.test(location.hostname);

let healthRun = 0;
async function checkServerHealth() {
  const run = ++healthRun;
  let online = false;
  let label = IS_STATIC_HOST ? 'ブラウザ内蔵AI稼働中（固定公開版）' : 'オフライン（端末内のAIで対局中）';
  let nnue = false;
  if (!IS_STATIC_HOST) {
    try {
      const r = await fetch('./api/health', { cache: 'no-store', signal: timeoutSignal(8000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      online = Boolean(d.ok && d.ready);
      nnue = Boolean(d.nnueLoaded);
      if (nnue) label = 'プロNNUEエンジン稼働中';
      else if (d.ready) label = 'USIエンジン稼働中';
    } catch {}
  }
  if (run !== healthRun) return; // a newer check already answered
  const wasOnline = game.serverOnline;
  game.serverOnline = online;
  for (const el of [$('engineBadge'), $('engineLine'), $('menuEngineLine')].filter(Boolean)) {
    el.classList.toggle('nnue', nnue);
    el.classList.toggle('offline', !game.serverOnline && !IS_STATIC_HOST);
  }
  $('engineBadge').setAttribute('aria-label', label);
  $('engineBadgeText').textContent = label;
  $('engineLineText').textContent = label;
  if ($('menuEngineText')) $('menuEngineText').textContent = label;
  if (!wasOnline && online && isViewingLive() && !game.gameOver && !game.aiBusy && game.state.turn === game.playerSide) {
    scheduleCoachBackgroundNnue();
  }
}

function timeoutSignal(ms) {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function postApi(path, body, ms) {
  if (!game.serverOnline) return null;
  try {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: timeoutSignal(ms),
    });
    if (r.ok) {
      const d = await r.json();
      return d.ok ? d : null;
    }
  } catch {}
  checkServerHealth(); // the local engine covers this move; keep the status honest
  return null;
}

async function apiMove(sfen, usiMoves, level) {
  const d = await postApi('./api/move', { sfen, moves: usiMoves, level }, 25000);
  if (d && d.usi) return d;
  await wait(200); // the JS engine blocks the thread, so let the player's move finish landing
  const res = chooseMoveJS(rebuildStateFromMoves(sfen, usiMoves), getLevelConfig(level), usiMoves);
  return { ok: true, ...res, winPct: cpToWinPctLocal(res?.evalCp || 0, res?.mateIn) };
}

async function apiAnalyze(sfen, usiMoves, multiPV = 3, movetimeMs = 350) {
  const d = await postApi('./api/analyze', { sfen, moves: usiMoves, multiPV, movetimeMs }, 15000);
  if (d) return d;
  await wait(200);
  const res = analyzePositionJS(rebuildStateFromMoves(sfen, usiMoves), { depth: 2, multiPV, maxTimeMs: 360 });
  return {
    ok: true,
    ...res,
    winPct: cpToWinPctLocal(res.evalCp, res.mateIn),
    lines: res.lines.map((l) => ({ ...l, winPct: cpToWinPctLocal(l.scoreCp, l.mateIn) })),
  };
}

function rebuildStateFromMoves(startSfen, usiMoves) {
  let st = parseSfen(startSfen);
  for (const u of usiMoves) {
    const m = parseUsiMove(st, u);
    if (!m) break;
    st = applyMove(st, m);
  }
  return st;
}

// ---------------------------------------------------------------- board component

const FILES = ['9', '8', '7', '6', '5', '4', '3', '2', '1'];
const RANKS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const CELL_W = 100;
const CELL_H = 109;

/** 81 persistent cells that are patched on render, so focus and motion survive updates. */
function createBoard(root, overlay, fileEl, rankEl, onSquare) {
  const cells = [];
  let flippedNow = null;
  let lastAnimKey = null;

  for (let i = 0; i < 81; i++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.tabIndex = i === 76 ? 0 : -1;
    cell._base = 'cell' + ([20, 23, 47, 50].includes(i) ? ' hoshi' : '');
    cell._piece = '';
    cells.push(cell);
    root.appendChild(cell);
  }

  root.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    cells.forEach((c) => { c.tabIndex = c === cell ? 0 : -1; });
    onSquare(Number(cell.dataset.sq));
  });
  root.addEventListener('keydown', (e) => {
    const step = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const at = cells.indexOf(document.activeElement);
    if (!step || at < 0) return;
    e.preventDefault();
    if (Math.abs(step) === 1 && ((at / 9) | 0) !== (((at + step) / 9) | 0)) return;
    const next = cells[at + step];
    if (!next) return;
    cells[at].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });

  function slideIn(tile, move, toIdx, flipped) {
    if (reducedMotion.matches || !tile.animate) return;
    const cell = cells[toIdx];
    let from = 'scale(1.32)';
    if (!move.drop) {
      const fromIdx = flipped ? 80 - move.from : move.from;
      const dx = ((fromIdx % 9) - (toIdx % 9)) * cell.offsetWidth;
      const dy = (((fromIdx / 9) | 0) - ((toIdx / 9) | 0)) * cell.offsetHeight;
      from = `translate(${dx}px, ${dy}px) scale(1.06)`;
    }
    cell.classList.add('moving');
    const anim = tile.animate([{ transform: from }, { transform: 'none' }], {
      duration: 190, easing: 'cubic-bezier(0.22, 0.9, 0.3, 1)',
    });
    anim.onfinish = anim.oncancel = () => cell.classList.remove('moving');
  }

  return {
    render({ state, flipped = false, lastMove = null, selectedSq = -1, highlightSq = -1, targets = null, arrows = [], interactive = false, animKey = null }) {
      if (flippedNow !== flipped) {
        flippedNow = flipped;
        const f = flipped ? [...FILES].reverse() : FILES;
        const r = flipped ? [...RANKS].reverse() : RANKS;
        fileEl.innerHTML = f.map((x) => `<span>${x}</span>`).join('');
        rankEl.innerHTML = r.map((x) => `<span>${x}</span>`).join('');
      }
      const checkedKingSq = isInCheck(state, state.turn) ? findKing(state.board, state.turn) : -1;

      for (let i = 0; i < 81; i++) {
        const sq = flipped ? 80 - i : i;
        const cell = cells[i];
        const piece = state.board[sq];
        let cls = cell._base;
        if (lastMove && !lastMove.drop && lastMove.from === sq) cls += ' last-from';
        if (lastMove && lastMove.to === sq) cls += ' last-to';
        if (selectedSq === sq) cls += ' selected';
        if (highlightSq === sq) cls += ' coach-pulse';
        if (checkedKingSq === sq) cls += ' in-check';
        const safety = targets?.get(sq);
        if (safety) {
          cls += ` legal-${safety}`;
          if (piece) cls += ' has-enemy';
        }
        if (interactive && (safety || (piece && piece.color === state.turn))) cls += ' can';
        if (cell.classList.contains('moving')) cls += ' moving';
        cell.className = cls;
        cell.dataset.sq = String(sq);

        const upsideDown = piece && (flipped ? piece.color === SENTE : piece.color === GOTE);
        const kanji = !piece ? '' : piece.type === 'K' ? (piece.color === SENTE ? '王' : '玉') : PIECE_KANJI[piece.type];
        const sig = piece ? `${piece.type}${kanji}${upsideDown ? 'v' : '^'}` : '';
        if (cell._piece !== sig) {
          cell._piece = sig;
          cell.classList.remove('moving');
          cell.innerHTML = piece
            ? `<span class="piece${upsideDown ? ' gote' : ''}${piece.type.startsWith('+') ? ' promoted' : ''}" data-p="${piece.type}"><span class="glyph">${kanji}</span></span>`
            : '';
        }
        const who = piece ? `${piece.color === SENTE ? '先手' : '後手'}の${PIECE_KANJI_KIF[piece.type]}` : '空き';
        cell.setAttribute('aria-label', `${sqToJapanese(sq)} ${who}${safety ? '、指せます' : ''}`);
      }

      if (animKey && animKey !== lastAnimKey && lastMove) {
        const toIdx = flipped ? 80 - lastMove.to : lastMove.to;
        const tile = cells[toIdx].querySelector('.piece');
        if (tile) slideIn(tile, lastMove, toIdx, flipped);
      }
      lastAnimKey = animKey;

      drawArrows(overlay, arrows, flipped, state.board);
    },
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, text) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** The teacher's pen: up to three indigo strokes, numbered to match the candidate cards. */
function drawArrows(root, lines, flipped, board) {
  root.replaceChildren();
  const list = (lines || []).slice(0, 3).map((l) => (typeof l === 'string' ? l : l.usi)).filter(Boolean);
  // Weakest first so the best move is drawn on top.
  for (let idx = list.length - 1; idx >= 0; idx--) {
    const usi = list[idx];
    const center = (file, rankChar) => {
      const r = 'abcdefghi'.indexOf(rankChar);
      const c = 9 - Number(file);
      return [((flipped ? 8 - c : c) + 0.5) * CELL_W, ((flipped ? 8 - r : r) + 0.5) * CELL_H];
    };
    const ink = idx === 0 ? '#1F1C18' : '#3E3932';
    const g = svg('g', { fill: ink, stroke: ink, opacity: idx === 0 ? 0.88 : 0.48, class: 'arrow' });
    const [x2, y2] = center(usi[2], usi[3]);
    const many = list.length > 1;
    const clash = list.slice(0, idx).some((u) => u.slice(2, 4) === usi.slice(2, 4));
    // The number sits on the destination, or on its corner when something is already there.
    const taken = usi[1] === '*' || Boolean(board['abcdefghi'.indexOf(usi[3]) * 9 + 9 - Number(usi[2])]);
    const badge = clash || taken ? [x2 + 32, y2 + (clash ? 36 : -36)] : [x2, y2];

    if (usi[1] === '*') {
      g.append(svg('circle', { cx: x2, cy: y2, r: 40, fill: 'rgba(31,28,24,0.1)', 'stroke-width': idx === 0 ? 7 : 5 }));
      g.append(svg('text', { x: x2, y: y2 + 16, 'text-anchor': 'middle', 'font-size': 46, 'font-weight': 800, stroke: 'none', 'font-family': 'Koma, serif' }, PIECE_KANJI[usi[0]]));
    } else {
      const [x1, y1] = center(usi[0], usi[1]);
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      const w = idx === 0 ? 7.5 : 5.5;
      const head = many ? 19 : 25;
      const stop = many ? 28 : 10;
      const tip = [x2 - ux * stop, y2 - uy * stop];
      const neck = [tip[0] - ux * head * 1.38, tip[1] - uy * head * 1.38];
      const at = ([x, y], side) => `${(x - uy * side).toFixed(1)} ${(y + ux * side).toFixed(1)}`;
      const start = [x1 + ux * 30, y1 + uy * 30];
      g.append(svg('path', {
        d: `M${at(start, w * 0.52)}L${at(neck, w)}L${at(neck, head)}L${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${at(neck, -head)}L${at(neck, -w)}L${at(start, -w * 0.52)}Z`,
        'stroke-width': 2.5, 'stroke-linejoin': 'round',
      }));
    }
    root.append(g);
    if (many) {
      const n = svg('g', { opacity: idx === 0 ? 1 : 0.88 });
      n.append(svg('circle', {
        cx: badge[0], cy: badge[1], r: 22,
        fill: idx === 0 ? '#1F1C18' : '#4A443C',
        stroke: idx === 0 ? '#C83E2B' : '#FAF7F1',
        'stroke-width': idx === 0 ? 3.2 : 2.4,
      }));
      n.append(svg('text', { x: badge[0], y: badge[1] + 10.5, 'text-anchor': 'middle', 'font-size': 28, 'font-weight': 700, fill: '#FAF7F1', 'font-family': '-apple-system, system-ui, sans-serif' }, idx + 1));
      root.append(n);
    }
  }
}

function renderHandPieces(container, hand, { interactive, isTop, selected, highlightPiece = null, onPick }) {
  const held = HAND_ORDER.filter((t) => (hand[t] || 0) > 0);
  container.classList.toggle('has', held.length > 0);
  container.classList.toggle('many', held.length > 4);
  container.style.setProperty('--kinds', held.length);
  container.replaceChildren();
  if (!held.length) {
    container.innerHTML = '<span class="hand-empty">持ち駒なし</span>';
    return;
  }
  for (const type of held) {
    const cnt = hand[type];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `hand-btn${isTop ? ' opponent-hand' : ''}${selected === type ? ' selected' : ''}${highlightPiece === type ? ' coach-pulse' : ''}`;
    btn.dataset.piece = type;
    btn.setAttribute('aria-label', `持ち駒の${PIECE_KANJI_KIF[type]} ${cnt}枚`);
    btn.innerHTML = komaHtml(type, isTop ? 'gote' : '') + (cnt > 1 ? `<span class="hand-count">${cnt}</span>` : '');
    btn.disabled = !interactive;
    if (interactive) {
      btn.setAttribute('aria-pressed', String(selected === type));
      btn.addEventListener('click', () => onPick(type));
    }
    container.append(btn);
  }
}

// ---------------------------------------------------------------- 対局: rendering

const isViewingLive = () => game.viewPly === game.moves.length;
const viewedRecord = () => (game.viewPly > 0 ? game.moves[game.viewPly - 1] : null);
const getDisplayedState = () => viewedRecord()?.stateAfter || parseSfen(game.startSfen);

const playBoard = createBoard($('shogiBoard'), $('boardOverlay'), $('fileCoords'), $('rankCoords'), onBoardCellClick);

function renderPlayView() {
  const st = getDisplayedState();
  const live = isViewingLive();
  const myTurn = live && !game.gameOver && st.turn === game.playerSide;
  const canInteract = myTurn && !game.aiBusy;
  if (live) game.legalMovesCache = generateLegalMoves(st);

  let targets = null;
  let selectionTip = null;
  if (canInteract && (game.selectedSq >= 0 || game.selectedHand)) {
    const selectedMoves = game.legalMovesCache.filter((m) => (
      game.selectedHand ? m.drop === game.selectedHand : m.from === game.selectedSq
    ));
    const inspected = inspectSelectedPieceMoves(st, selectedMoves, {
      showDanger: $('chkDanger').checked,
      coachOn: isCoachOn(),
    });
    targets = inspected.targetClasses;
    selectionTip = inspected.tip;
  }

  // Piece-tap pre-move micro-tip (Feature #3)
  if (canInteract && coach.hintStage === 0 && $('blunderUndoBar').classList.contains('hidden')) {
    if (selectionTip) {
      coach.selectionTipActive = true;
      say({
        line: selectionTip.line,
        detail: selectionTip.detail,
        badge: selectionTip.badge,
        tone: selectionTip.tone,
        badgeIcon: selectionTip.icon,
      });
    } else if (coach.selectionTipActive) {
      coach.selectionTipActive = false;
      applyCoachAdviceToBar();
    }
  }

  const lastMove = viewedRecord()?.move || null;
  const highlightSq = canInteract && coach.hintStage === 2 && coach.hintData ? coach.hintData.highlightSq : -1;
  const highlightHand = canInteract && coach.hintStage === 2 && coach.hintData ? coach.hintData.highlightHand : null;
  const arrowsToShow = (coach.hintStage === 1 || coach.hintStage === 2) ? [] : game.hintLines;
  playBoard.render({
    state: st,
    flipped: game.flipped,
    lastMove,
    selectedSq: canInteract ? game.selectedSq : -1,
    highlightSq,
    targets,
    arrows: arrowsToShow,
    interactive: canInteract,
    animKey: lastMove ? `${game.viewPly}:${lastMove.usi}` : null,
  });

  const topColor = game.flipped ? SENTE : GOTE;
  const botColor = opp(topColor);
  const pick = (type) => {
    game.selectedSq = -1;
    game.selectedHand = game.selectedHand === type ? null : type;
    soundFX.playSelect();
    renderPlayView();
  };
  for (const [id, color, isTop] of [['handTop', topColor, true], ['handBottom', botColor, false]]) {
    const mine = color === game.playerSide;
    $(`${id}Label`).textContent = mine ? 'あなた' : '相手';
    $(id).setAttribute('aria-label', mine ? 'あなたの持ち駒' : '相手の持ち駒');
    renderHandPieces($(`${id}Pieces`), st.hands[color], {
      interactive: canInteract && mine,
      isTop,
      selected: mine ? game.selectedHand : null,
      highlightPiece: mine ? highlightHand : null,
      onPick: pick,
    });
  }

  const cfg = getLevelConfig(game.level);
  $('aiLevelChip').textContent = String(cfg.level);
  $('aiName').textContent = levelName(cfg);
  $('aiMeta').textContent = cfg.subRank.replace(/（.*?）/, '');
  $('aiThinking').classList.toggle('hidden', !(live && !game.gameOver && st.turn !== game.playerSide));
  if ($('zenPlyText')) $('zenPlyText').textContent = `${game.moves.length}手`;
  if ($('btnPrevLevel')) $('btnPrevLevel').disabled = game.level <= 1;
  if ($('btnNextLevel')) $('btnNextLevel').disabled = game.level >= 99;

  $('turnPill').textContent = game.gameOver && live ? `終局 ${game.gameOver.reason}`
    : !live ? `${game.viewPly}手目を表示中`
      : `${game.moves.length + 1}手目、${myTurn ? 'あなたの番' : '相手の番'}`;

  renderCoachRows(live, myTurn && checkNyugyokuDeclaration(st, game.playerSide).eligible);

  $('plyCounter').textContent = `${game.viewPly} / ${game.moves.length}手`;
  $('btnNavStart').disabled = $('btnNavPrev').disabled = game.viewPly === 0;
  $('btnNavEnd').disabled = $('btnNavNext').disabled = live;
  $('btnUndo').disabled = game.moves.length === 0;
  const hintBusy = $('btnHint').classList.contains('busy');
  $('btnHint').disabled = !canInteract || hintBusy;
  $('btnCoachStepHint').disabled = !canInteract || hintBusy;
  $('btnCoachStepHint').classList.toggle('hidden', !live || Boolean(game.gameOver));
  $('btnResign').disabled = Boolean(game.gameOver);
  $('btnReview').classList.toggle('hidden', Boolean(game.reviewData) || !game.moves.length);

  renderAdvantage();
  renderKifList();
  updateChartCursor();
}

/** Only one decision is ever offered at a time, most urgent first. */
function renderCoachRows(live, nyugyoku) {
  const row = !live ? 'viewingBar' : game.gameOver ? 'overBar' : nyugyoku ? 'nyugyokuBar' : null;
  for (const id of ['viewingBar', 'overBar', 'nyugyokuBar']) $(id).classList.toggle('hidden', id !== row);
  $('btnRetryInSheet').classList.toggle('hidden', live);
  if (row === 'viewingBar' || row === 'overBar') {
    $('hintsList').classList.add('hidden');
    $('coachHintControls').classList.add('hidden');
    $('blunderUndoBar').classList.add('hidden');
  }
}

function renderAdvantage() {
  const show = $('chkEval').checked;
  $('evalBarWrap').classList.toggle('hidden', !show);
  $('evalBotPct').classList.toggle('hidden', !show);
  $('evalCpText').classList.toggle('hidden', !show);
  if (!show) return;
  const rec = viewedRecord();
  const { evalCp = 0, winPct = 50, mateIn = null } = rec && !isViewingLive()
    ? rec : { evalCp: game.lastEvalCp, winPct: game.lastWinPct, mateIn: game.lastMate };
  const pct = Math.max(1, Math.min(99, Math.round(winPct ?? 50)));
  $('evalBarSente').style.transform = `scaleX(${pct / 100})`;
  $('evalBotPct').textContent = `${pct}%`;
  let word = '互角';
  if (mateIn) word = mateIn > 0 ? '詰みあり' : '詰まされ筋';
  else if (Math.abs(evalCp) >= 120) word = `${evalCp > 0 ? '+' : '−'}${Math.abs(Math.round(evalCp))}`;
  $('evalCpText').textContent = word;
  $('evalBarWrap').setAttribute('aria-label', `形勢 あなたの勝率${pct}% ${word}`);
}

function renderKifList() {
  const el = $('kifList');
  if (!game.moves.length) {
    el.innerHTML = '<p class="kif-empty">駒を動かすと、ここに棋譜が残ります。</p>';
    return;
  }
  el.innerHTML = game.moves.map((m, i) => {
    const ply = i + 1;
    const on = game.viewPly === ply;
    return `<button class="kif-item${on ? ' active' : ''}" data-ply="${ply}"${on ? ' aria-current="true"' : ''}>
      <span class="kif-num">${ply}</span>${m.kif}${m.grade ? `<span class="kif-dot ${m.grade}" role="img" aria-label="${m.gradeJa || ''}"></span>` : ''}</button>`;
  }).join('');
  const body = $('recordBody');
  const active = el.querySelector('.active');
  if (active && body.clientHeight) {
    const top = active.offsetTop - body.offsetTop;
    if (top < body.scrollTop || top + active.offsetHeight > body.scrollTop + body.clientHeight) {
      if (!game.reviewData) body.scrollTop = top - body.clientHeight / 2;
    }
  }
}

function goToPly(ply) {
  game.viewPly = Math.max(0, Math.min(game.moves.length, ply));
  game.selectedSq = -1;
  game.selectedHand = null;
  clearHints();
  const m = viewedRecord();
  if (!isViewingLive()) {
    if (m?.bestUsi && m.bestUsi !== m.usi && ['inaccuracy', 'mistake', 'blunder'].includes(m.grade)) {
      const mine = m.stateAfter.turn !== game.playerSide;
      say({
        line: `${mine ? '師匠なら' : '相手の最善は'} <strong>${m.bestKif}</strong>`,
        detail: `${m.bestReason ? `${m.bestReason}。` : ''}実戦の手は${m.cpDrop}点の損でした。${mine ? '1手戻して「ここからやり直す」と、この手を試せます。' : ''}`,
        rec: m,
      });
    } else {
      say({ line: `${game.viewPly}手目の局面${m ? ` <strong>${m.kif}</strong>` : ''}`, rec: m });
    }
  } else if (game.moves.length) {
    if (game.gameOver) say({ line: `終局、${game.gameOver.reason}`, badge: '終局', tone: 'muted' });
    else refreshLiveCoach({ keepGradeRec: m?.stateAfter.turn !== game.playerSide ? m : null });
  } else {
    refreshLiveCoach();
  }
  renderPlayView();
}

/** One line for the moment, a sentence or two behind it, badge/castle chip, and move grade. */
function say({ line, detail = '', rec = null, badge = null, tone = 'muted', badgeIcon = null, castleChip = null }) {
  $('senseiMessage').innerHTML = line;
  $('senseiDetail').innerHTML = detail;
  $('coach').classList.toggle('no-detail', !detail);
  setCoachOpen(false);

  const badgeEl = $('coachBadge');
  if (badge) {
    badgeEl.className = `coach-badge tone-${tone}`;
    badgeEl.innerHTML = `${badgeIcon ? icon(badgeIcon) : ''}<span>${badge}</span>`;
  } else {
    badgeEl.className = 'coach-badge hidden';
    badgeEl.innerHTML = '';
  }

  const castleEl = $('coachCastleChip');
  if (castleChip) {
    castleEl.textContent = castleChip;
    castleEl.classList.remove('hidden');
  } else {
    castleEl.classList.add('hidden');
    castleEl.textContent = '';
  }

  const gp = $('lastMoveGrade');
  gp.className = `grade-pill ${rec?.grade || 'hidden'}`;
  gp.textContent = rec?.grade ? rec.gradeJa : '';
}
function setCoachOpen(open) {
  $('coach').classList.toggle('open', open);
  $('btnCoachMore').setAttribute('aria-expanded', String(open));
}
function updateHintStepPill() {
  const pill = $('btnCoachStepHint');
  const label = $('coachStepLabel');
  const labels = ['段階ヒント', '次へ 2/3', '答え 3/3', '閉じる'];
  label.textContent = labels[coach.hintStage] || '段階ヒント';
  pill.classList.toggle('active', coach.hintStage > 0);
  const btnLbl = $('hintBtnLabel');
  if (btnLbl) btnLbl.textContent = ['ヒント', '次へ (2/3)', '答えを見る', '閉じる'][coach.hintStage] || 'ヒント';
  $('btnHint').classList.toggle('active', coach.hintStage > 0);
}
function clearHints() {
  game.hintLines = [];
  coach.hintStage = 0;
  coach.hintData = null;
  $('hintsList').classList.add('hidden');
  $('coachHintControls').classList.add('hidden');
  $('coach').classList.remove('hinting');
  updateHintStepPill();
}
const hintsShown = () => coach.hintStage > 0 || !$('hintsList').classList.contains('hidden');
function dismissHints() {
  clearHints();
  applyCoachAdviceToBar();
  renderPlayView();
}

function applyCoachAdviceToBar(keepGradeRec = null) {
  if (!isViewingLive() || game.gameOver) return;
  if (!isCoachOn()) {
    say({ line: 'あなたの番です', rec: keepGradeRec });
    return;
  }
  const adv = coach.analysis?.advice;
  if (!adv) {
    say({ line: '先手はあなたです。駒を選んで指しましょう', rec: keepGradeRec });
    return;
  }
  say({
    line: adv.line,
    detail: adv.detail,
    badge: adv.badge,
    tone: adv.tone,
    badgeIcon: adv.icon,
    castleChip: adv.castleChip,
    rec: keepGradeRec,
  });
}

function scheduleCoachBackgroundNnue() {
  if (!game.serverOnline || !isViewingLive() || game.gameOver || game.aiBusy) return;
  if (game.state.turn !== game.playerSide) return;
  const key = positionKey(game.state);
  if (coach.cacheKey === key && coach.nnueRes) return;
  const turn = epoch;
  const bg = ++coach.bgToken;
  const usiMoves = game.moves.map((m) => m.usi);
  postApi('./api/analyze', { sfen: game.startSfen, moves: usiMoves, multiPV: 3, movetimeMs: 220 }, 10000).then((res) => {
    if (!res || !res.lines?.length) return;
    if (turn !== epoch || bg !== coach.bgToken || !isViewingLive() || game.gameOver || game.aiBusy) return;
    if (positionKey(game.state) !== key) return;
    coach.cacheKey = key;
    coach.nnueRes = res;
    if (coach.analysis) {
      const prevKind = coach.analysis.advice?.kind;
      const merged = mergeNnueIntoCoach(coach.analysis, res, game.state, {
        playerSide: game.playerSide,
        level: game.level,
      });
      coach.analysis = merged;
      if (
        isCoachOn() &&
        coach.hintStage === 0 &&
        game.selectedSq < 0 && !game.selectedHand &&
        $('blunderUndoBar').classList.contains('hidden') &&
        merged.advice.kind !== prevKind
      ) {
        applyCoachAdviceToBar();
      }
    }
  });
}

function refreshLiveCoach({ keepGradeRec = null, preserveMessage = false } = {}) {
  coach.selectionTipActive = false;
  if (!isViewingLive() || game.gameOver || game.state.turn !== game.playerSide) return;
  const legal = game.legalMovesCache.length ? game.legalMovesCache : generateLegalMoves(game.state);
  coach.analysis = analyzeBoardForCoach(game.state, {
    playerSide: game.playerSide,
    level: game.level,
    plyCount: game.moves.length,
    legalMoves: legal,
  });
  const key = positionKey(game.state);
  if (coach.cacheKey === key && coach.nnueRes) {
    coach.analysis = mergeNnueIntoCoach(coach.analysis, coach.nnueRes, game.state, {
      playerSide: game.playerSide,
      level: game.level,
    });
  }
  if (!preserveMessage && coach.hintStage === 0) {
    applyCoachAdviceToBar(keepGradeRec);
  }
  scheduleCoachBackgroundNnue();
}

// ---------------------------------------------------------------- 対局: moves

function onBoardCellClick(sq) {
  if (!isViewingLive() || game.aiBusy || game.gameOver) return;
  const st = game.state;
  if (st.turn !== game.playerSide) return;
  const own = st.board[sq]?.color === st.turn;

  if (game.selectedHand) {
    const drop = game.legalMovesCache.find((m) => m.drop === game.selectedHand && m.to === sq);
    game.selectedHand = null;
    if (drop) { executePlayerMove(drop); return; }
  } else if (game.selectedSq >= 0) {
    if (game.selectedSq === sq) { game.selectedSq = -1; renderPlayView(); return; }
    const options = game.legalMovesCache.filter((m) => m.from === game.selectedSq && m.to === sq);
    if (options.length === 1) { executePlayerMove(options[0]); return; }
    if (options.length === 2) { openPromoModal(options, executePlayerMove); return; }
  }

  game.selectedSq = own ? sq : -1;
  if (own) soundFX.playSelect();
  renderPlayView();
}

function openPromoModal(options, onResolve) {
  const promoMove = options.find((m) => m.promote);
  const keepMove = options.find((m) => !m.promote);
  const type = keepMove.piece;
  setKoma($('promoPreviewYes'), promoteType(type));
  setKoma($('promoPreviewNo'), type);
  $('promoDesc').textContent = `成ると${PIECE_KANJI_KIF[promoteType(type)]}になります`;
  game.pendingPromo = { promoMove, keepMove, onResolve };
  openDialog('promoModal');
}
function resolvePromo(doPromote) {
  const p = game.pendingPromo;
  game.pendingPromo = null;
  closeDialog('promoModal');
  if (p) p.onResolve(doPromote ? p.promoMove : p.keepMove);
}

/** Shared by both sides: apply, record, sound, history. */
function commitMove(move, extra) {
  const prevMove = game.moves.length ? game.moves[game.moves.length - 1].move : null;
  const kif = moveToKif(game.state, move, prevMove);
  const next = applyMove(game.state, move);
  const gaveCheck = isInCheck(next, next.turn);
  soundFX.playMove({
    heavy: ['R', '+R', 'B', '+B', 'K'].includes(move.piece),
    capture: Boolean(move.capture), promote: move.promote, check: gaveCheck,
  });
  const record = {
    usi: move.usi, kif, move, stateAfter: next,
    evalCp: game.lastEvalCp, winPct: game.lastWinPct,
    mateIn: game.state.turn === game.playerSide ? null : game.lastMate, // ungraded player moves promise nothing
    grade: null, gradeJa: null, bestUsi: null, bestKif: null, bestReason: '', cpDrop: 0,
    ...extra,
  };
  game.state = next;
  game.moves.push(record);
  game.historyKeys.push(positionKey(next));
  game.historyChecks.push(gaveCheck);
  game.viewPly = game.moves.length;
  game.selectedSq = -1;
  game.selectedHand = null;
  return { record, gaveCheck, status: evaluateGameStatus(next, game.historyKeys, game.historyChecks) };
}

async function executePlayerMove(move) {
  const turn = ++epoch;
  const prevUsi = game.moves.map((m) => m.usi);
  const stateBefore = game.state;
  const preKey = positionKey(stateBefore);
  const preAnalysis = coach.analysis || analyzeBoardForCoach(stateBefore, {
    playerSide: game.playerSide,
    level: game.level,
    plyCount: game.moves.length,
    legalMoves: game.legalMovesCache,
  });
  const cachedPre = coach.cacheKey === preKey ? coach.nnueRes : null;

  clearHints();
  coach.cacheKey = null;
  coach.nnueRes = null;
  coach.selectionTipActive = false;
  $('blunderUndoBar').classList.add('hidden');
  dropReview();

  const { record, status } = commitMove(move);
  if (status.over) {
    if (status.winner === game.playerSide) {
      const cls = classifyPlayerMoveMistake(stateBefore, move, preAnalysis, {
        grade: 'best', cpDrop: 0, bestUsi: move.usi, bestKif: record.kif, bestReason: '見事な詰み！',
      });
      recordMoveStats(coachStats, cls);
      saveCoachStats(coachStats);
      renderGrowthCard();
    }
    finishGame(status);
    return;
  }
  renderPlayView();

  if ($('chkBlunderGuard').checked) {
    await gradePlayerMove(record, prevUsi, turn, stateBefore, preAnalysis, cachedPre);
    if (turn !== epoch) return;
  } else {
    say({ line: `<strong>${record.kif}</strong> と指しました` });
    if (isCoachOn()) {
      // Silently record accuracy & weakness without blocking AI turn
      gradePlayerMove(record, prevUsi, turn, stateBefore, preAnalysis, cachedPre, true);
    }
  }
  triggerAiTurn();
}

async function gradePlayerMove(record, prevUsi, turn, stateBefore, preAnalysis, cachedPre = null, silent = false) {
  try {
    const [pre, post] = await Promise.all([
      cachedPre ? Promise.resolve(cachedPre) : apiAnalyze(game.startSfen, prevUsi, 1, 160),
      apiAnalyze(game.startSfen, [...prevUsi, record.usi], 1, 160),
    ]);
    const best = pre.lines?.[0];
    const sign = game.playerSide === SENTE ? 1 : -1;
    const drop = Math.max(0, Math.min(2500, sign * pre.evalCp) - Math.min(2500, sign * post.evalCp));
    const bestUsi = best?.usi || record.usi;
    const bestKif = best?.kif || record.kif;
    const bestReason = best?.reason || '';

    let grade = 'best';
    if ((best && best.usi === record.usi) || drop <= 45) grade = 'best';
    else if (drop <= 120) grade = 'good';
    else if (drop <= 280) grade = 'inaccuracy';
    else if (drop > 480) grade = 'blunder';
    else grade = 'mistake';

    const cls = classifyPlayerMoveMistake(stateBefore, record.move, preAnalysis, {
      grade, cpDrop: drop, bestUsi, bestKif, bestReason,
    });

    Object.assign(record, {
      evalCp: post.evalCp, winPct: post.winPct, mateIn: post.mateIn ?? null,
      cpDrop: cls.cpDrop,
      bestUsi, bestKif, bestReason,
      grade: cls.grade, gradeJa: cls.gradeJa,
      mistakeType: cls.mistakeType, whyLine: cls.whyLine,
    });

    // Silently update persistent Growth Radar & weakness stats
    recordMoveStats(coachStats, cls);
    saveCoachStats(coachStats);
    renderGrowthCard();

    if (turn !== epoch || silent) return;
    syncAdvantage(record);

    const better = `師匠の第一感は <strong>${record.bestKif}</strong>`;
    if (grade === 'best') {
      say({ line: cls.whyLine, rec: record, badge: '最善', tone: 'green', badgeIcon: 'spark' });
    } else if (grade === 'good') {
      say({ line: cls.whyLine, detail: bestUsi !== record.usi ? `${better}。${bestReason ? `${bestReason}。` : ''}` : '', rec: record });
    } else if (grade === 'inaccuracy') {
      say({ line: cls.whyLine, detail: `${better}。実戦は${record.cpDrop}点ほど損をしています。`, rec: record });
    } else {
      soundFX.playWarn();
      say({ line: cls.whyLine, detail: `${better}（${record.cpDrop}点の損）。「戻して試す」でもう一度考えられます。`, rec: record });
      if ($('chkBlunderGuard').checked || isCoachOn()) $('blunderUndoBar').classList.remove('hidden');
    }
    renderPlayView();
  } catch {}
}

async function triggerAiTurn() {
  if (game.gameOver || game.state.turn === game.playerSide) return;
  const turn = epoch;
  game.aiBusy = true;
  renderPlayView();
  const started = performance.now();
  try {
    const res = await apiMove(game.startSfen, game.moves.map((m) => m.usi), game.level);
    // A short beat, so replies land like a hand placing a piece.
    await wait(Math.max(0, 380 - (performance.now() - started)));
    if (turn !== epoch) return;

    const legal = generateLegalMoves(game.state);
    const aiMove = legal.find((m) => m.usi === res?.usi) || legal[0];
    game.aiBusy = false;
    if (!aiMove) {
      finishGame(evaluateGameStatus(game.state, game.historyKeys, game.historyChecks));
      return;
    }
    game.lastEvalCp = res?.evalCp ?? game.lastEvalCp;
    game.lastMate = res?.mateIn ?? null;
    game.lastWinPct = res?.winPct ?? cpToWinPctLocal(game.lastEvalCp, game.lastMate);

    const mine = game.moves[game.moves.length - 1];
    const { record, gaveCheck, status } = commitMove(aiMove);
    if (status.over) { finishGame(status); return; }

    game.legalMovesCache = generateLegalMoves(game.state);
    const keepBlunderWarning = ['mistake', 'blunder'].includes(mine?.grade) && !gaveCheck;
    if (gaveCheck) {
      $('blunderUndoBar').classList.add('hidden');
      refreshLiveCoach({ preserveMessage: true });
      say({
        line: `<strong>${record.kif}</strong> で王手です`,
        detail: '玉を逃げる、王手した駒を取る、間に駒を打つ、のどれかで防ぎましょう。',
        badge: '王手',
        tone: 'vermilion',
        badgeIcon: 'alert',
      });
    } else if (keepBlunderWarning) {
      // Preserve mistake grade + 戻して試す, but still scan in background in case there is a mate-in-1 right now!
      refreshLiveCoach({ preserveMessage: true });
      if (isCoachOn() && coach.analysis?.mateIn1?.length > 0) {
        $('blunderUndoBar').classList.add('hidden');
        applyCoachAdviceToBar(mine);
      }
    } else if (isCoachOn()) {
      refreshLiveCoach({ keepGradeRec: mine });
    } else {
      refreshLiveCoach({ preserveMessage: true });
      const novice = game.level <= 20;
      say({
        line: `相手は <strong>${record.kif}</strong>${novice && res?.reason ? `、${res.reason}` : ''}`,
        detail: `${mine?.bestUsi && mine.bestUsi !== mine.usi ? `ひとつ前の手は <strong>${mine.bestKif}</strong>${mine.grade === 'inaccuracy' ? 'のほうが' : 'も'}有力でした。` : ''}${novice ? '次の手に迷ったら「ヒント」で候補が矢印で出ます。' : ''}`,
        rec: mine,
      });
    }
    renderPlayView();
  } catch (err) {
    console.error('AI move error:', err);
    if (turn === epoch) { game.aiBusy = false; renderPlayView(); }
  }
}

function syncAdvantage(rec) {
  game.lastEvalCp = rec?.evalCp ?? 0;
  game.lastWinPct = rec?.winPct ?? 50;
  game.lastMate = rec?.mateIn ?? null;
}

function finishGame(status) {
  epoch++;
  game.gameOver = status;
  game.aiBusy = false;
  game.viewPly = game.moves.length;
  clearHints();
  const won = status.winner === game.playerSide;
  const draw = status.result === 'draw';
  const cfg = getLevelConfig(game.level);
  const moves = `${game.moves.length}手`;

  if (status.reason === '詰み') {
    const rec = game.moves[game.moves.length - 1];
    if (rec) Object.assign(rec, { winPct: status.winner === SENTE ? 99 : 1, mateIn: status.winner === SENTE ? 1 : -1 });
    syncAdvantage(rec);
  }

  if (won) {
    soundFX.playSuccess();
    saveData.wins++;
    if (!saveData.clearedLevels.includes(game.level)) {
      saveData.clearedLevels.push(game.level);
      saveData.clearedLevels.sort((a, b) => a - b);
    }
    $('goTitle').textContent = game.level === 99 ? '永世名人に勝利' : `Lv.${game.level}（${cfg.subRank}）に勝利`;
    $('goSubtitle').textContent = `${status.reason}、${moves}。感想戦で決め手を確かめましょう。`;
    $('btnGoNextLv').textContent = `Lv.${Math.min(99, game.level + 1)} に挑戦`;
  } else if (draw) {
    saveData.draws++;
    $('goTitle').textContent = '引き分け';
    $('goSubtitle').textContent = `${status.reason}、${moves}。`;
  } else {
    soundFX.playWarn();
    saveData.losses++;
    $('goTitle').textContent = `${status.reason}で負け`;
    $('goSubtitle').textContent = `${moves}。感想戦で、形勢が動いた一手を見つけましょう。`;
  }
  persistSave();

  setKoma($('goBadge'), won ? tierKoma(game.level) : 'K', won ? undefined : '玉');
  $('goBadge').classList.toggle('fallen', !won && !draw);
  if ($('goHanko')) $('goHanko').textContent = won ? '勝' : draw ? '分' : '敗';
  if ($('goVertLabel')) $('goVertLabel').textContent = `第${game.level}戦`;
  if ($('goKicker')) $('goKicker').textContent = `${moves} ・ ${status.reason}`;
  $('btnGoNextLv').classList.toggle('hidden', !won || game.level >= 99);
  $('btnGoReview').classList.toggle('sumi-ring', !won || game.level >= 99);
  $('btnGoReview').classList.toggle('gold', false);

  say({ line: `終局、<strong>${status.reason}</strong>で${won ? 'あなたの勝ち' : draw ? '引き分け' : '相手の勝ち'}` });
  renderPlayView();
  renderRoadmap();
  closePanels();
  closeAllDialogs();
  openDialog('gameOverModal');
}

// ---------------------------------------------------------------- hint & review

async function requestHint(jumpToAnswer = false) {
  if (!isViewingLive() || game.aiBusy || game.gameOver || game.state.turn !== game.playerSide) return;
  const nextStage = jumpToAnswer ? 3 : (coach.hintStage >= 3 ? 0 : coach.hintStage + 1);
  if (nextStage === 0) { dismissHints(); return; }

  const turn = epoch;
  const key = positionKey(game.state);
  const btn = $('btnHint');
  const stepPill = $('btnCoachStepHint');

  let res = coach.cacheKey === key ? coach.nnueRes : null;
  if (!res || !res.lines?.length) {
    btn.classList.add('busy');
    btn.disabled = true;
    stepPill.disabled = true;
    try {
      res = await apiAnalyze(game.startSfen, game.moves.map((m) => m.usi), 3, 420);
      if (turn !== epoch || !isViewingLive()) return;
      coach.cacheKey = key;
      coach.nnueRes = res;
    } finally {
      btn.classList.remove('busy');
    }
  }

  if (turn !== epoch || !isViewingLive()) return;
  syncAdvantage(res);
  game.hintLines = (res.lines || []).slice(0, 3);
  if (!game.hintLines.length) { renderPlayView(); return; }

  coach.hintStage = nextStage;
  coach.hintData = buildProgressiveHint(game.state, game.hintLines, coach.analysis, nextStage, game.level);
  const hd = coach.hintData;
  if (!hd) { clearHints(); renderPlayView(); return; }

  $('blunderUndoBar').classList.add('hidden');
  updateHintStepPill();

  if (nextStage === 3) {
    $('coachHintControls').classList.add('hidden');
    $('hintsList').innerHTML = game.hintLines.map((l) => {
      const score = l.mateIn ? (l.mateIn > 0 ? '詰み' : '被詰み') : `${l.scoreCp > 0 ? '+' : ''}${l.scoreCp}`;
      return `<button class="hint-row" data-usi="${l.usi}"><span class="hint-kif">${l.kif}</span><span class="hint-score">${score}</span><span class="hint-reason">${l.reason || ''}</span></button>`;
    }).join('');
    $('hintsList').classList.remove('hidden');
    $('coach').classList.add('hinting');
  } else {
    $('hintsList').classList.add('hidden');
    $('coach').classList.remove('hinting');
    const nextBtn = $('btnHintNext');
    const ansBtn = $('btnHintAnswer');
    if (nextStage === 1) {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = '次のヒント (2/3)';
      ansBtn.classList.remove('gold');
      ansBtn.textContent = '答えを見る';
    } else {
      nextBtn.classList.add('hidden');
      ansBtn.classList.add('gold');
      ansBtn.textContent = '答えを見る (3/3)';
    }
    $('coachHintControls').classList.remove('hidden');
  }

  say({
    line: hd.line,
    detail: hd.detail,
    badge: hd.badge,
    tone: nextStage === 3 ? 'indigo' : 'gold',
    badgeIcon: nextStage === 3 ? 'target' : 'spark',
  });
  renderPlayView();
}

function dropReview() {
  game.reviewData = null;
  reviewRun++; // disown any review still in flight
  resetReviewButton();
  $('reviewPanel').classList.add('hidden');
}

/** Offline stand-in for ./api/review, built only from grades measured during play. */
function localReview() {
  const plies = game.moves.map((m, i) => ({
    ply: i + 1, mover: i % 2 === 0 ? SENTE : GOTE,
    usi: m.usi, kif: m.kif, evalCp: m.evalCp || 0, winPct: m.winPct || 50,
    cpDrop: m.cpDrop || 0, grade: m.grade, gradeJa: m.gradeJa,
    bestUsi: m.bestUsi || m.usi, bestKif: m.bestKif || m.kif, bestReason: m.bestReason || '',
  }));
  const graded = plies.filter((p) => p.mover === game.playerSide && p.grade);
  const counts = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  graded.forEach((p) => counts[p.grade]++);
  const weight = { best: 1, good: 0.8, inaccuracy: 0.45, mistake: 0.15, blunder: 0 };
  return {
    ok: true,
    accuracy: graded.length ? Math.round((graded.reduce((a, p) => a + weight[p.grade], 0) / graded.length) * 100) : null,
    estimatedLevel: null,
    counts,
    turningPoints: graded.filter((p) => p.cpDrop >= 150).sort((a, b) => b.cpDrop - a.cpDrop).slice(0, 3),
    plies,
  };
}

let reviewRun = 0;
function resetReviewButton() {
  $('btnReview').disabled = false;
  $('btnReview').textContent = 'この対局を感想戦で解析';
}

async function runPostGameReview() {
  closeDialog('gameOverModal');
  if (!$('view-play').classList.contains('active')) switchTab('play');
  if (!game.moves.length) {
    say({ line: '数手指すと感想戦ができます' });
    return;
  }
  const turn = epoch;
  const run = ++reviewRun;
  clearHints();
  openRecord();
  const btn = $('btnReview');
  btn.disabled = true;
  btn.textContent = '全手を解析しています';
  say({ line: '全手を解析しています' });
  try {
    const rev = await postApi('./api/review', {
      startSfen: game.startSfen, moves: game.moves.map((m) => m.usi), playerSide: game.playerSide,
    }, 180000) || localReview();
    if (turn !== epoch) return;

    game.reviewData = rev;
    for (const p of rev.plies || []) {
      const target = game.moves[p.ply - 1];
      if (!target) continue;
      for (const k of ['evalCp', 'winPct', 'grade', 'gradeJa', 'cpDrop', 'bestUsi', 'bestKif', 'bestReason']) target[k] = p[k];
      const mated = p.ply === game.moves.length && game.gameOver?.reason === '詰み';
      if (!mated) target.mateIn = p.mateIn ?? null;
    }

    $('revAccuracy').textContent = rev.accuracy === null ? '--' : `${rev.accuracy}%`;
    $('revEstRank').textContent = rev.estimatedLevel ? `Lv.${rev.estimatedLevel} ${rev.estimatedRank}` : '--';
    $('revMistakes').textContent = `${(rev.counts?.blunder || 0) + (rev.counts?.mistake || 0)} / ${rev.counts?.inaccuracy || 0}`;

    const tps = rev.turningPoints || [];
    $('turningPoints').innerHTML = tps.length
      ? `<h3>形勢が動いた一手</h3>${tps.map((tp) => `<button class="tp-item" data-ply="${tp.ply}">
          <span>${tp.ply}手目 <strong>${tp.kif}</strong><small>${tp.gradeJa} −${tp.cpDrop}</small></span>
          <em>正解 <b>${tp.bestKif}</b></em></button>`).join('')}`
      : '<p class="tp-none">大きな悪手はありませんでした。</p>';

    $('reviewPanel').classList.remove('hidden');
    drawReviewChart();
    if (isDrawer()) $('recordPanel').classList.add('expanded');
    $('recordBody').scrollTop = 0;
    say({
      line: rev.accuracy === null ? '感想戦の準備ができました' : `一致度 <strong>${rev.accuracy}%</strong>${rev.estimatedLevel ? `、推定 <strong>Lv.${rev.estimatedLevel}</strong>` : ''}`,
      detail: `グラフか棋譜を押すと、その局面に戻れます。${rev.estimatedLevel ? '' : 'オフラインのため、対局中の評価だけを使った簡易解析です。'}`,
    });
  } finally {
    if (run === reviewRun) { resetReviewButton(); renderPlayView(); }
  }
}

function jumpToTurningPoint(ply) {
  const tp = game.reviewData?.turningPoints.find((x) => x.ply === ply);
  if (!tp) return;
  goToPly(ply - 1);
  game.hintLines = [{ usi: tp.bestUsi, kif: tp.bestKif }];
  say({
    line: `正解は <strong>${tp.bestKif}</strong>`,
    detail: `${tp.bestReason ? `${tp.bestReason}。` : ''}実戦は ${tp.kif} でした。「ここからやり直す」で、この局面から指し直せます。`,
  });
  $('recordPanel').classList.remove('expanded');
  renderPlayView();
}

// Win-rate chart: neutral line on a 50% baseline, tinted toward whoever is ahead.
const chart = { pts: [], w: 0, h: 0 };
function drawReviewChart() {
  const root = $('reviewChart');
  const plies = game.reviewData?.plies || [];
  root.replaceChildren();
  chart.pts = [];
  chart.w = root.clientWidth;
  chart.h = root.clientHeight;
  if (!plies.length || !chart.w) return;
  const { w, h } = chart;
  const pad = 7;
  const y = (pct) => pad + (1 - pct / 100) * (h - pad * 2);
  const mid = y(50);
  root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Starts from the even opening position, so a one-move game still draws a line.
  const series = [{ ply: 0, winPct: 50, kif: '開始局面' }, ...plies];
  chart.pts = series.map((p, i) => ({ x: pad + (i / (series.length - 1)) * (w - pad * 2), y: y(p.winPct ?? 50), p }));
  const line = chart.pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L');
  const area = `M${chart.pts[0].x} ${mid}L${line}L${chart.pts[chart.pts.length - 1].x} ${mid}Z`;

  const defs = svg('defs', {});
  for (const [id, top, height] of [['cu', 0, mid], ['cd', mid, h - mid]]) {
    const clip = svg('clipPath', { id });
    clip.append(svg('rect', { x: 0, y: top, width: w, height }));
    defs.append(clip);
  }
  root.append(
    defs,
    svg('path', { d: area, class: 'chart-area-up', 'clip-path': 'url(#cu)' }),
    svg('path', { d: area, class: 'chart-area-down', 'clip-path': 'url(#cd)' }),
    svg('line', { x1: 0, x2: w, y1: mid, y2: mid, class: 'chart-mid' }),
    svg('text', { x: 2, y: 11 }, '先手優勢'),
    svg('text', { x: 2, y: h - 3 }, '後手優勢'),
    svg('line', { id: 'chartCursor', y1: 0, y2: h, class: 'chart-cursor' }),
    svg('path', { d: `M${line}`, fill: 'none', class: 'chart-line', 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
  );
  for (const p of chart.pts) {
    if (!['blunder', 'mistake'].includes(p.p.grade)) continue;
    root.append(svg('circle', { cx: p.x, cy: p.y, r: 4.5, class: 'chart-mistake', 'stroke-width': 2 }));
  }
  updateChartCursor();
}
function updateChartCursor() {
  const cur = document.getElementById('chartCursor');
  const pt = chart.pts[game.viewPly];
  if (!cur || !pt) return;
  cur.setAttribute('x1', pt.x);
  cur.setAttribute('x2', pt.x);
}
function nearestChartPoint(e) {
  if (!chart.pts.length) return null;
  const x = e.clientX - $('reviewChart').getBoundingClientRect().left;
  return chart.pts.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
}

// ---------------------------------------------------------------- new game / undo / retry

function resetInteraction() {
  epoch++;
  coach.bgToken++;
  coach.cacheKey = null;
  coach.nnueRes = null;
  coach.selectionTipActive = false;
  game.aiBusy = false;
  game.gameOver = null;
  game.selectedSq = -1;
  game.selectedHand = null;
  clearHints();
  dropReview();
  $('blunderUndoBar').classList.add('hidden');
}

function startNewGame(level = game.level, customSfen = STARTPOS_SFEN) {
  game.level = Math.max(1, Math.min(99, Math.round(level)));
  saveData.currentLevel = game.level;
  persistSave();
  if (game.moves.length || game.gameOver) closeAllDialogs();
  const cfg = getLevelConfig(game.level);

  // Coaching defaults follow the level (Always-On Coach remembers user toggle, default ON).
  $('chkDanger').checked = cfg.level <= 35;
  $('chkBlunderGuard').checked = cfg.level <= 50;
  $('chkAlwaysCoach').checked = isCoachOn();

  resetInteraction();
  game.startSfen = customSfen;
  game.state = parseSfen(customSfen);
  game.moves = [];
  game.historyKeys = [positionKey(game.state)];
  game.historyChecks = [false];
  game.viewPly = 0;
  game.legalMovesCache = generateLegalMoves(game.state);
  syncAdvantage(null);
  setPendingLevel(game.level);

  if (isCoachOn()) {
    refreshLiveCoach();
  } else {
    say({ line: '先手はあなたです。駒を選んで指しましょう', detail: cfg.senseiTip });
  }
  renderPlayView();
  renderRoadmap();
  checkServerHealth();
}

function truncateTo(len) {
  game.moves.length = len;
  game.historyKeys.length = len + 1;
  game.historyChecks.length = len + 1;
  game.state = len ? game.moves[len - 1].stateAfter : parseSfen(game.startSfen);
  game.viewPly = len;
  syncAdvantage(game.moves[len - 1]);
}

function undoMove() {
  if (!game.moves.length) return;
  resetInteraction(); // also cancels a reply the AI is still thinking about
  closeDialog('gameOverModal');
  // On the player's turn take back the AI's reply too, so it is their move again.
  const pop = game.state.turn === game.playerSide && game.moves.length >= 2 ? 2 : 1;
  truncateTo(game.moves.length - pop);
  game.legalMovesCache = generateLegalMoves(game.state);
  if (isCoachOn() && game.state.turn === game.playerSide) {
    refreshLiveCoach();
  } else {
    say({ line: '1手戻しました。もう一度考えてみましょう' });
  }
  renderPlayView();
}

function retryFromViewedPly() {
  if (isViewingLive()) return;
  // Coming from a turning point, leave the suggested move on the board to be played.
  const answer = getDisplayedState().turn === game.playerSide ? game.hintLines : [];
  resetInteraction();
  truncateTo(game.viewPly);
  game.legalMovesCache = generateLegalMoves(game.state);
  game.hintLines = answer;
  closePanels();
  if (answer[0]?.kif) {
    say({ line: `<strong>${answer[0].kif}</strong> を指してみましょう`, badge: 'やり直し', tone: 'indigo', badgeIcon: 'target' });
  } else if (isCoachOn() && game.state.turn === game.playerSide) {
    refreshLiveCoach();
  } else {
    say({ line: game.viewPly ? `${game.viewPly}手目から再開しました` : '初手から再開しました' });
  }
  renderPlayView();
  if (game.state.turn !== game.playerSide) triggerAiTurn();
}

// ---------------------------------------------------------------- settings

function setPendingLevel(lv) {
  pendingLevel = Math.max(1, Math.min(99, lv));
  const cfg = getLevelConfig(pendingLevel);
  const slider = $('levelSlider');
  slider.value = String(pendingLevel);
  slider.style.setProperty('--p', `${((pendingLevel - 1) / 98) * 100}%`);
  slider.setAttribute('aria-valuetext', `レベル${pendingLevel}、${cfg.subRank}`);
  $('sliderLvLabel').textContent = `Lv.${pendingLevel}`;
  $('sliderRankLabel').textContent = cfg.subRank;
  $('sliderNameLabel').textContent = levelName(cfg);
  document.querySelectorAll('[data-setlv]').forEach((b) => b.classList.toggle('on', Number(b.dataset.setlv) === pendingLevel));
  $('btnNewGame').textContent = `Lv.${pendingLevel} で${game.moves.length ? '新しく' : ''}対局をはじめる`;
}

/** With an untouched board a level change applies at once. Mid-game it waits for the button. */
function commitPendingLevel() {
  if (!game.moves.length && pendingLevel !== game.level) startNewGame(pendingLevel);
}

function openSettings() {
  setPendingLevel(game.level);
  openDialog('settingsModal');
}

function setSound(on) {
  saveData.soundOn = on;
  soundFX.enabled = on;
  persistSave();
  syncSound();
}
function syncSound() {
  const on = saveData.soundOn !== false;
  $('btnSound').setAttribute('aria-pressed', String(on));
  $('btnSound').title = on ? '効果音オン' : '効果音オフ';
  if ($('soundStateLabel')) $('soundStateLabel').textContent = on ? 'オン' : 'オフ';
  $('chkSound').checked = on;
}

function setTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  saveData.theme = next;
  persistSave();
  syncTheme();
}
function syncTheme() {
  const dark = saveData.theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', dark ? '#171614' : '#F4EFE6');
  const metaStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (metaStatus) metaStatus.setAttribute('content', dark ? 'black-translucent' : 'default');
  const btn = $('btnTheme');
  if (btn) {
    btn.setAttribute('aria-pressed', String(dark));
    btn.title = dark ? '和紙（ライト）に切替' : '墨（ダーク）に切替';
  }
  if ($('themeStateLabel')) $('themeStateLabel').textContent = dark ? '墨（ダーク）' : '和紙（ライト）';
  document.querySelectorAll('[data-theme-choice]').forEach((b) => {
    const on = b.dataset.themeChoice === (dark ? 'dark' : 'light');
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

// ---------------------------------------------------------------- 段位 & 成長カルテ

function renderGrowthCard() {
  const profile = computeGrowthProfile(coachStats, saveData.solvedDojo, game.level);
  coach.recommendedDrill = profile.recommendation;

  $('growthAccuracy').textContent = profile.recentAccuracy !== null ? `${profile.recentAccuracy}%` : '--';
  $('growthMoves').textContent = `${profile.totalMoves}手`;
  $('growthSub').textContent = profile.hasData
    ? `現在の強化テーマ：${profile.weakestAxis.label}`
    : '対局すると4軸の棋力レーダーが自動で記録されます';

  $('growthRadarBox').innerHTML = renderGrowthRadarSvg(profile.axes);
  $('growthAxes').innerHTML = profile.axisList.map((a) => {
    const weak = a.key === profile.weakestAxis.key;
    return `<div class="axis-row${weak ? ' weak' : ''}">
      <span>${a.label}</span>
      <div class="axis-bar"><span style="width:${a.value}%"></span></div>
      <span class="axis-val">${a.value}</span>
    </div>`;
  }).join('');

  $('growthDrillTitle').textContent = `${profile.recommendation.title}（${profile.recommendation.badge}）`;
  $('growthDrillReason').textContent = profile.recommendation.reason;
}

function launchRecommendedDrill() {
  const rec = coach.recommendedDrill || computeGrowthProfile(coachStats, saveData.solvedDojo, game.level).recommendation;
  if (!rec) return;
  dojo.mode = rec.dojoMode;
  pressSegment('dojo', dojo.mode);
  loadDojoItem(rec.itemId);
  switchTab('dojo');
}

let openTiers = null;
function renderRoadmap() {
  renderGrowthCard();
  const cleared = new Set(saveData.clearedLevels || []);
  const maxLv = cleared.size ? Math.max(...cleared) : 0;
  setKoma($('playerBadge'), tierKoma(Math.max(1, maxLv)));
  $('playerRankText').textContent = getLevelConfig(Math.max(1, maxLv)).subRank;
  $('rmCleared').textContent = String(cleared.size);
  $('rmProgress').style.width = `${(cleared.size / 99) * 100}%`;
  $('rmMaxLv').textContent = maxLv ? `Lv.${maxLv}` : '未挑戦';
  $('rmRecord').textContent = `${saveData.wins}勝 ${saveData.losses}敗${saveData.draws ? ` ${saveData.draws}分` : ''}`;

  if (!openTiers) openTiers = new Set([getTierForLevel(game.level).id]);
  $('roadmapTiers').innerHTML = RANK_TIERS.map((tier, i) => {
    let done = 0;
    let buttons = '';
    for (let lv = tier.min; lv <= tier.max; lv++) {
      const cfg = getLevelConfig(lv);
      const ok = cleared.has(lv);
      if (ok) done++;
      buttons += `<button class="lv-btn${ok ? ' cleared' : ''}${lv === game.level ? ' current' : ''}${cfg.isMilestone ? ' milestone' : ''}" data-lv="${lv}" title="${levelName(cfg)}" aria-label="レベル${lv} ${cfg.subRank}${ok ? ' 撃破済み' : ''}">${lv}${ok ? icon('check') : ''}</button>`;
    }
    const open = openTiers.has(tier.id);
    return `<section class="tier-card${open ? ' open' : ''}" data-tier="${tier.id}">
      <button class="tier-head" ${isDrawer() ? `aria-expanded="${open}"` : 'tabindex="-1"'}>
        ${komaHtml(TIER_KOMA[i], 'tier-koma')}
        <span><span class="tier-title">${tier.title}</span><span class="tier-range">Lv.${tier.min}〜${tier.max}　${tier.rankName}</span></span>
        <span class="tier-count">${done} / ${tier.max - tier.min + 1}</span>
        ${icon('down')}
      </button>
      <div class="tier-body"><p class="tier-tip">${tier.tagline}</p><div class="lv-grid">${buttons}</div></div>
    </section>`;
  }).join('');
}

function openLevel(lv) {
  inspectedLevel = lv;
  const cfg = getLevelConfig(lv);
  setKoma($('lvKoma'), tierKoma(lv));
  $('lvTitle').textContent = `Lv.${lv}`;
  $('lvName').textContent = levelName(cfg);
  $('lvRank').textContent = cfg.subRank;
  $('lvElo').textContent = `R${cfg.elo}`;
  $('lvStyle').textContent = cfg.style;
  const playing = game.moves.length > 0 && !game.gameOver;
  $('lvTip').textContent = cfg.senseiTip;
  $('btnLvStart').textContent = playing ? '今の対局を終えて挑戦' : '対局をはじめる';
  openDialog('levelModal');
}

// ---------------------------------------------------------------- 道場

const dojoBoard = createBoard($('dojoBoard'), $('dojoOverlay'), $('dojoFileCoords'), $('dojoRankCoords'), onDojoCellClick);
const getActiveDojoList = () => (dojo.mode === 'tsume' ? TSUMESHOGI_PUZZLES : OPENING_LESSONS);
const getActiveDojoItem = () => getActiveDojoList().find((x) => x.id === dojo.activeId) || getActiveDojoList()[0];

function coachDojo(html, tone = '') {
  $('dojoFeedback').className = `dojo-feedback ${tone}`;
  $('dojoFeedback').innerHTML = html;
  $('dojoFeedback').scrollTop = 0;
}

function loadDojoItem(id) {
  const list = getActiveDojoList();
  const item = list.find((x) => x.id === id) || list[0];
  Object.assign(dojo, {
    activeId: item.id,
    state: parseSfen(dojo.mode === 'tsume' ? item.sfen : item.startSfen),
    stepIdx: 0, selectedSq: -1, selectedHand: null, lastMove: null, hintMove: null, completed: false,
    offBook: false,
    run: dojo.run + 1,
  });

  const [title, sub] = item.title.split(/\s*—\s*/);
  if (dojo.mode === 'tsume') {
    $('dojoTag').textContent = `${item.movesToMate}手詰め`;
    $('dojoTitle').textContent = title;
    $('dojoSubtitle').textContent = sub || `先手番。${item.movesToMate}手で詰ませます。`;
    coachDojo(`<strong>${item.movesToMate}手詰め</strong>　王手をかけ続けて、玉の逃げ道をなくしましょう。`);
  } else {
    $('dojoTag').textContent = item.category;
    $('dojoTitle').textContent = title;
    $('dojoSubtitle').textContent = item.summary;
    dojo.hintMove = item.steps[0]?.usi || null;
    coachDojo(`<strong>1 / ${item.steps.length}</strong>　${item.steps[0].note}`);
  }
  renderDojoList();
  renderDojo();
}

function renderDojoList() {
  const list = getActiveDojoList();
  const solved = new Set(saveData.solvedDojo || []);
  let group = null;
  $('dojoPanelTitle').textContent = dojo.mode === 'tsume' ? '詰将棋' : '囲い・定跡';
  const curIdx = list.findIndex((x) => x.id === dojo.activeId);
  $('dojoIndex').textContent = `${curIdx + 1} / ${list.length}`;
  if ($('dojoNumText')) $('dojoNumText').textContent = String(curIdx + 1);
  if ($('dojoProgressBar')) $('dojoProgressBar').style.transform = `scaleX(${(curIdx + 1) / Math.max(1, list.length)})`;
  $('dojoList').innerHTML = list.map((item, i) => {
    const g = dojo.mode === 'tsume' ? item.tier : null;
    const head = g && g !== group ? `<h3 class="dojo-group">${g}</h3>` : '';
    group = g;
    const ok = solved.has(item.id);
    const on = item.id === dojo.activeId;
    return `${head}<button class="dojo-item${on ? ' active' : ''}${ok ? ' solved' : ''}" data-id="${item.id}"${on ? ' aria-current="true"' : ''}>
      <span class="dojo-num">${ok ? icon('check') : i + 1}</span><span class="dojo-item-title">${item.title.split(/\s*—\s*/)[0]}</span></button>`;
  }).join('');
}

function renderDojo() {
  const st = dojo.state;
  const myTurn = !dojo.completed && st.turn === SENTE;
  let targets = null;
  if (myTurn && (dojo.selectedSq >= 0 || dojo.selectedHand)) {
    targets = new Map();
    for (const m of generateLegalMoves(st)) {
      if (dojo.selectedHand ? m.drop === dojo.selectedHand : m.from === dojo.selectedSq) targets.set(m.to, 'safe');
    }
  }
  dojoBoard.render({
    state: st, lastMove: dojo.lastMove, selectedSq: dojo.selectedSq, targets,
    arrows: dojo.hintMove && myTurn ? [dojo.hintMove] : [],
    interactive: myTurn,
    animKey: dojo.lastMove ? `${dojo.run}:${dojo.stepIdx}:${dojo.lastMove.usi}` : null,
  });
  renderHandPieces($('dojoHandTop'), st.hands.w, { interactive: false, isTop: true });
  renderHandPieces($('dojoHandBottom'), st.hands.b, {
    interactive: myTurn, isTop: false, selected: dojo.selectedHand,
    onPick(type) {
      dojo.selectedSq = -1;
      dojo.selectedHand = dojo.selectedHand === type ? null : type;
      soundFX.playSelect();
      renderDojo();
    },
  });
}

function onDojoCellClick(sq) {
  if (dojo.completed || dojo.state.turn !== SENTE) return;
  const st = dojo.state;
  const legal = generateLegalMoves(st);

  if (dojo.selectedHand) {
    const m = legal.find((x) => x.drop === dojo.selectedHand && x.to === sq);
    dojo.selectedHand = null;
    if (m) { handleDojoPlayerMove(m); return; }
  } else if (dojo.selectedSq >= 0) {
    if (dojo.selectedSq === sq) { dojo.selectedSq = -1; renderDojo(); return; }
    const options = legal.filter((x) => x.from === dojo.selectedSq && x.to === sq);
    if (options.length === 1) { dojo.selectedSq = -1; handleDojoPlayerMove(options[0]); return; }
    if (options.length === 2) {
      openPromoModal(options, (chosen) => { dojo.selectedSq = -1; handleDojoPlayerMove(chosen); });
      return;
    }
  }
  const own = st.board[sq]?.color === SENTE;
  dojo.selectedSq = own ? sq : -1;
  if (own) soundFX.playSelect();
  renderDojo();
}

function dojoWrong(html) {
  soundFX.playWarn();
  coachDojo(html, 'ng');
  renderDojo();
}

function dojoPlay(move, sound) {
  dojo.state = applyMove(dojo.state, move);
  dojo.lastMove = move;
  dojo.stepIdx++;
  soundFX.playMove(sound);
}

function dojoComplete(html) {
  const id = getActiveDojoItem().id;
  dojo.completed = true;
  dojo.hintMove = null;
  soundFX.playSuccess();
  if (!saveData.solvedDojo.includes(id)) {
    saveData.solvedDojo.push(id);
    persistSave();
  }
  coachDojo(html, 'ok');
  renderDojoList();
  renderDojo();
  renderGrowthCard();
}

/** Plays the opponent's reply after a beat, unless the learner has moved to another board. */
function dojoReplyLater(ms, fn) {
  const run = dojo.run;
  setTimeout(() => { if (run === dojo.run) { fn(); renderDojo(); } }, ms);
}

function handleDojoPlayerMove(move) {
  if (dojo.mode === 'opening') handleLessonMove(move);
  else handleTsumeMove(move);
}

function handleLessonMove(move) {
  const item = getActiveDojoItem();
  const step = item.steps[dojo.stepIdx];
  if (!step) return;
  if (move.usi !== step.usi) {
    dojoWrong(`<strong>ちがう手です</strong>　矢印の ${moveToKif(dojo.state, parseUsiMove(dojo.state, step.usi))} を指してみましょう。`);
    return;
  }
  dojoPlay(move, { capture: Boolean(move.capture), promote: move.promote });
  if (!step.reply) {
    dojoComplete(`<strong>レッスン達成</strong>　${step.note}`);
    return;
  }
  dojo.hintMove = null;
  renderDojo();
  dojoReplyLater(420, () => {
    const rep = parseUsiMove(dojo.state, step.reply);
    if (rep) {
      dojo.state = applyMove(dojo.state, rep);
      dojo.lastMove = rep;
      soundFX.playMove({ capture: Boolean(rep.capture) });
    }
    const next = item.steps[dojo.stepIdx];
    if (next) {
      dojo.hintMove = next.usi;
      coachDojo(`<strong>${dojo.stepIdx + 1} / ${item.steps.length}</strong>　${next.note}`);
    }
  });
}

const findMate = (st) => generateLegalMoves(st).find((m) => {
  const after = applyMove(st, m);
  return isInCheck(after, GOTE) && generateLegalMoves(after).length === 0;
});

function handleTsumeMove(move) {
  const item = getActiveDojoItem();
  const next = applyMove(dojo.state, move);
  if (!isInCheck(next, GOTE)) {
    dojoWrong('<strong>王手ではありません</strong>　詰将棋では、毎回かならず王手をかけます。');
    return;
  }
  const replies = generateLegalMoves(next);
  if (!replies.length) {
    dojoPlay(move, { check: true, promote: move.promote });
    dojoComplete(`<strong>正解です</strong>　${item.explain}`);
    return;
  }

  const movesLeft = Math.ceil((item.movesToMate - dojo.stepIdx - 1) / 2);
  if (movesLeft <= 0) {
    dojoWrong(`<strong>逃げられます</strong>　${item.movesToMate}手で詰む、別の王手を探しましょう。`);
    return;
  }

  let reply = replies.find((r) => r.usi === item.solution[dojo.stepIdx + 1]) || replies[0];
  const onBook = move.usi === item.solution[dojo.stepIdx];
  if (!onBook) {
    // Accept a different move if it still forces mate in time.
    if (movesLeft !== 1 || !replies.every((r) => findMate(applyMove(next, r)))) {
      dojoWrong('<strong>逃げられます</strong>　別の王手を考えてみましょう。');
      return;
    }
    reply = replies[0];
    dojo.offBook = true;
  }

  dojo.hintMove = null;
  dojoPlay(move, { check: true, promote: move.promote });
  renderDojo();
  dojoReplyLater(460, () => {
    const kif = moveToKif(dojo.state, reply);
    dojoPlay(reply, { capture: Boolean(reply.capture) });
    coachDojo(`<strong>いい王手です</strong>　相手は ${kif}。${movesLeft === 1 ? '次の1手で決めましょう。' : '次の王手は？'}`, 'ok');
  });
}

// ---------------------------------------------------------------- 図鑑

function renderGuide() {
  $('rulesGrid').innerHTML = CORE_RULES_CARDS.map((c) => `<article class="rule-box"><h3>${c.title}</h3><p>${c.body}</p></article>`).join('');

  const ANGLE = [-45, 0, 45, -90, 0, 90, -135, 180, 135];
  const cell = (v, i, type) => {
    if (v === 2) return `<span class="mg-cell center"><span class="piece${type.startsWith('+') ? ' promoted' : ''}" data-p="${type}"><span class="glyph">${type === 'K' ? '王' : PIECE_KANJI[type]}</span></span></span>`;
    if (v === 1) return '<span class="mg-cell"><i class="step"></i></span>';
    if (v === 4) return '<span class="mg-cell"><i class="jump"></i></span>';
    if (v === 3) {
      const reach = i % 2 === 0 ? 1.3 : 1; // diagonals have further to go
      return `<span class="mg-cell"><svg viewBox="-17 -18 34 36"><g transform="rotate(${ANGLE[i]})"><path d="M0 ${13 * reach}V${-11 * reach}M-5.500 ${-11 * reach + 6.5}L0 ${-11 * reach}L5.500 ${-11 * reach + 6.5}"/></g></svg></span>`;
    }
    return '<span class="mg-cell"></span>';
  };
  const grid = (arr, type, cap) => `<div class="mini-wrap"><span class="mini-cap">${cap}</span><div class="mini-grid">${arr.map((v, i) => cell(v, i, type)).join('')}</div></div>`;

  $('pieceGuideGrid').innerHTML = PIECE_GUIDE.map((p) => {
    const [, name, yomi] = p.name.match(/^(.*?)（(.*)）$/) || [null, p.name, ''];
    const promoName = (p.promoName || '').replace(/（.*）/, '');
    return `<article class="pg-card">
      <h3>${name}<small>${yomi}</small></h3>
      <p class="pg-text">${p.summary}</p>
      <p class="pg-tip">${p.tip}</p>
      <div class="pg-grids">${grid(p.grid, p.type, p.promoGrid ? '通常' : '動き')}${p.promoGrid ? grid(p.promoGrid, p.promo, promoName) : ''}</div>
    </article>`;
  }).join('');
}

// ---------------------------------------------------------------- dialogs, drawers, tabs

const isDrawer = () => !desktopQuery.matches;

function openDialog(id) {
  const d = $(id);
  d.classList.remove('hidden');
  d.style.transform = '';
  if (d.showModal) {
    if (!d.open) d.showModal();
  } else { // Safari before 15.4
    d.setAttribute('open', '');
    d.classList.add('legacy');
    $('scrim').classList.add('show');
  }
}
function closeDialog(id) {
  const d = $(id);
  if (d.showModal) {
    if (d.open) d.close();
  } else if (d.hasAttribute('open')) {
    d.removeAttribute('open');
    $('scrim').classList.remove('show');
  }
  d.classList.add('hidden');
}
function closeAllDialogs() {
  document.querySelectorAll('dialog[open]').forEach((d) => closeDialog(d.id));
}

function openPanel(id) {
  const p = $(id);
  p.style.transform = '';
  p.classList.remove('expanded');
  if (id === 'recordPanel' && isDrawer()) {
    const slab = $('playSlab').getBoundingClientRect();
    p.style.setProperty('--peek', `${Math.max(210, Math.floor(window.innerHeight - slab.bottom + 20))}px`);
    p.style.setProperty('--beside', `${Math.ceil(slab.right + 4)}px`);
  }
  const keepBoardClear = id === 'recordPanel' && !isDrawer();
  $('scrim').classList.toggle('clear', keepBoardClear);
  $('scrim').classList.add('show');
  p.classList.add('open');
}
function closePanels() {
  document.querySelectorAll('.panel').forEach((p) => { p.classList.remove('open', 'expanded'); p.style.transform = ''; });
  $('scrim').classList.remove('show', 'clear');
}
function openRecord() {
  openPanel('recordPanel');
  renderKifList();
}
function toggleRecord() {
  if ($('recordPanel').classList.contains('open')) closePanels();
  else openRecord();
  $('btnRecord').setAttribute('aria-expanded', String($('recordPanel').classList.contains('open')));
}

/** Drag the handle down to dismiss; on the record drawer, drag or tap up to expand. */
function makeDraggable(handle) {
  const box = handle.parentElement;
  const isPanel = box.classList.contains('panel');
  const canExpand = box.id === 'recordPanel';
  let startY = null;
  let dy = 0;
  handle.addEventListener('pointerdown', (e) => {
    startY = e.clientY;
    dy = 0;
    handle.setPointerCapture(e.pointerId);
    box.classList.add('dragging');
  });
  handle.addEventListener('pointermove', (e) => {
    if (startY === null) return;
    dy = e.clientY - startY;
    box.style.transform = `translateY(${Math.max(canExpand ? -24 : 0, dy)}px)`;
  });
  const end = () => {
    if (startY === null) return;
    startY = null;
    box.classList.remove('dragging');
    box.style.transform = '';
    if (dy > 70) {
      if (box.classList.contains('expanded')) box.classList.remove('expanded');
      else if (isPanel) closePanels();
      else closeDialog(box.id);
    } else if (canExpand && (dy < -30 || Math.abs(dy) < 5)) {
      box.classList.toggle('expanded', dy < -30 || !box.classList.contains('expanded'));
    }
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function switchTab(tabName) {
  closePanels();
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const on = b.dataset.tab === tabName;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tabName}`));
  window.scrollTo(0, 0);
}

function pressSegment(attr, value) {
  document.querySelectorAll(`[data-${attr}]`).forEach((b) => {
    const on = b.dataset[attr] === value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

// ---------------------------------------------------------------- wiring

function wireEvents() {
  const on = (id, fn) => $(id).addEventListener('click', fn);

  document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => {
    closeDialog('menuModal');
    switchTab(b.dataset.tab);
  }));
  if ($('btnOpenMenu')) on('btnOpenMenu', () => openDialog('menuModal'));
  document.querySelectorAll('[data-open-menu]').forEach((b) => b.addEventListener('click', () => openDialog('menuModal')));
  document.querySelectorAll('[data-back-play]').forEach((b) => b.addEventListener('click', () => switchTab('play')));
  if ($('btnPrevLevel')) on('btnPrevLevel', () => { if (game.level > 1) startNewGame(game.level - 1); });
  if ($('btnNextLevel')) on('btnNextLevel', () => { if (game.level < 99) startNewGame(game.level + 1); });
  if ($('btnDojoPrev')) on('btnDojoPrev', () => {
    const list = getActiveDojoList();
    const idx = list.findIndex((x) => x.id === dojo.activeId);
    loadDojoItem(list[(idx - 1 + list.length) % list.length].id);
  });
  if ($('btnDojoNextTop')) on('btnDojoNextTop', () => {
    const list = getActiveDojoList();
    const idx = list.findIndex((x) => x.id === dojo.activeId);
    loadDojoItem(list[(idx + 1) % list.length].id);
  });
  document.querySelectorAll('[data-grab]').forEach(makeDraggable);
  document.querySelectorAll('dialog').forEach((d) => {
    d.addEventListener('close', () => {
      d.classList.add('hidden');
      if (d.id === 'promoModal') game.pendingPromo = null;
    });
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { closeDialog(d.id); return; }
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) closeDialog(d.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closePanels();
  });
  on('scrim', () => { closePanels(); closeAllDialogs(); });

  // 対局
  on('btnHint', () => requestHint(false));
  $('btnCoachStepHint').addEventListener('click', (e) => { e.stopPropagation(); requestHint(false); });
  on('btnHintNext', () => requestHint(false));
  on('btnHintAnswer', () => requestHint(true));
  on('btnUndo', undoMove);
  on('btnSenseiUndo', undoMove);
  on('btnRecord', toggleRecord);
  on('btnRecordClose', closePanels);
  on('btnSettings', () => { closeDialog('menuModal'); openSettings(); });
  on('btnQuickLevel', openSettings);
  on('btnResign', () => { closeDialog('menuModal'); if (!game.gameOver) openDialog('resignModal'); });
  on('btnResignYes', () => {
    closeDialog('resignModal');
    if (game.gameOver) return;
    const winner = opp(game.playerSide);
    finishGame({ over: true, result: winner === SENTE ? 'sente_win' : 'gote_win', reason: '投了', winner });
  });
  on('btnNyugyoku', () => {
    const nyu = checkNyugyokuDeclaration(game.state, game.playerSide);
    if (nyu.eligible) finishGame({ over: true, result: 'sente_win', reason: `入玉宣言（${nyu.points}点）`, winner: game.playerSide });
  });
  $('coachLine').addEventListener('click', (e) => {
    if (e.target.closest('#btnCoachStepHint')) return;
    if (coach.hintStage === 3) { dismissHints(); return; }
    if ($('coach').classList.contains('no-detail')) return;
    setCoachOpen(!$('coach').classList.contains('open'));
  });
  $('hintsList').addEventListener('click', (e) => {
    const m = game.legalMovesCache.find((x) => x.usi === e.target.closest('.hint-row')?.dataset.usi);
    if (m && !game.aiBusy) executePlayerMove(m);
  });

  // 棋譜・感想戦
  on('btnReview', runPostGameReview);
  on('btnOverReview', runPostGameReview);
  on('btnOverRematch', () => startNewGame(game.level));
  on('btnNavStart', () => goToPly(0));
  on('btnNavPrev', () => goToPly(game.viewPly - 1));
  on('btnNavNext', () => goToPly(game.viewPly + 1));
  on('btnNavEnd', () => goToPly(game.moves.length));
  on('btnBackToLive', () => goToPly(game.moves.length));
  on('btnRetryFromHere', retryFromViewedPly);
  on('btnRetryInSheet', retryFromViewedPly);
  on('btnCopySfen', async () => {
    const btn = $('btnCopySfen');
    const sfen = stateToSfen(getDisplayedState());
    let ok = true;
    try { await navigator.clipboard.writeText(sfen); } catch { ok = false; }
    btn.innerHTML = icon(ok ? 'check' : 'copy');
    say({ line: ok ? '局面をコピーしました' : '下の文字を選んでコピーしてください', detail: `<code>${sfen}</code>` });
    if (!ok) { closePanels(); setCoachOpen(true); }
    setTimeout(() => { btn.innerHTML = icon('copy'); }, 1600);
  });
  $('kifList').addEventListener('click', (e) => {
    const item = e.target.closest('.kif-item');
    if (item) goToPly(Number(item.dataset.ply));
  });
  $('turningPoints').addEventListener('click', (e) => {
    const item = e.target.closest('.tp-item');
    if (item) jumpToTurningPoint(Number(item.dataset.ply));
  });
  const chartEl = $('reviewChart');
  const tip = $('chartTip');
  chartEl.addEventListener('pointermove', (e) => {
    const pt = nearestChartPoint(e);
    if (!pt) return;
    tip.textContent = `${pt.p.ply ? `${pt.p.ply}手目 ` : ''}${pt.p.kif}　${pt.p.winPct}%`;
    tip.classList.remove('hidden');
    tip.style.left = `${Math.max(0, Math.min(chart.w - tip.offsetWidth, pt.x - tip.offsetWidth / 2))}px`;
  });
  chartEl.addEventListener('pointerleave', () => tip.classList.add('hidden'));
  chartEl.addEventListener('click', (e) => { const pt = nearestChartPoint(e); if (pt) goToPly(pt.p.ply); });
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => { if (game.reviewData && chartEl.clientWidth !== chart.w) drawReviewChart(); }).observe($('chartBox'));
  }

  // 終局
  on('btnGoReview', runPostGameReview);
  on('btnGoNextLv', () => { switchTab('play'); startNewGame(Math.min(99, game.level + 1)); });
  on('btnGoRematch', () => { switchTab('play'); startNewGame(game.level); });
  on('btnGoClose', () => closeDialog('gameOverModal'));
  on('btnPromoYes', () => resolvePromo(true));
  on('btnPromoNo', () => resolvePromo(false));

  // 設定
  on('btnSound', () => setSound(saveData.soundOn === false));
  if ($('btnTheme')) on('btnTheme', () => setTheme(saveData.theme === 'dark' ? 'light' : 'dark'));
  document.querySelectorAll('[data-theme-choice]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.themeChoice)));
  $('chkSound').addEventListener('change', (e) => setSound(e.target.checked));
  $('chkAlwaysCoach').addEventListener('change', (e) => {
    saveData.alwaysCoachOn = e.target.checked;
    persistSave();
    if (isViewingLive() && !game.gameOver && game.state.turn === game.playerSide && coach.hintStage === 0) {
      if (isCoachOn()) refreshLiveCoach();
      else say({ line: 'あなたの番です' });
    }
    renderPlayView();
  });
  $('chkDanger').addEventListener('change', renderPlayView);
  $('chkEval').addEventListener('change', renderPlayView);
  $('levelSlider').addEventListener('input', (e) => setPendingLevel(Number(e.target.value)));
  $('levelSlider').addEventListener('change', commitPendingLevel);
  document.querySelectorAll('[data-setlv]').forEach((b) => b.addEventListener('click', () => {
    setPendingLevel(Number(b.dataset.setlv));
    commitPendingLevel();
  }));
  on('btnNewGame', () => { closeDialog('settingsModal'); startNewGame(pendingLevel); });
  on('btnFlip', () => { game.flipped = !game.flipped; closeDialog('settingsModal'); renderPlayView(); });
  on('evalBarWrap', () => {
    const rec = isViewingLive() ? { winPct: game.lastWinPct } : viewedRecord();
    const pct = Math.max(1, Math.min(99, Math.round(rec?.winPct ?? 50)));
    say({ line: `勝率はあなた <strong>${pct}%</strong>、相手 ${100 - pct}%`, detail: '青があなた、赤が相手です。右の数字は評価値で、100点がおよそ歩1枚分です。' });
  });

  // 段位
  on('btnStartRecommendedDrill', launchRecommendedDrill);
  $('roadmapTiers').addEventListener('click', (e) => {
    const lv = e.target.closest('.lv-btn');
    if (lv) { openLevel(Number(lv.dataset.lv)); return; }
    const head = e.target.closest('.tier-head');
    if (!head || !isDrawer()) return;
    const card = head.parentElement;
    const open = card.classList.toggle('open');
    head.setAttribute('aria-expanded', String(open));
    openTiers[open ? 'add' : 'delete'](card.dataset.tier);
  });
  on('btnLvStart', () => { closeDialog('levelModal'); switchTab('play'); startNewGame(inspectedLevel); });

  // 道場
  document.querySelectorAll('[data-dojo]').forEach((b) => b.addEventListener('click', () => {
    dojo.mode = b.dataset.dojo;
    pressSegment('dojo', dojo.mode);
    loadDojoItem(getActiveDojoList()[0].id);
  }));
  $('dojoList').addEventListener('click', (e) => {
    const item = e.target.closest('.dojo-item');
    if (!item) return;
    loadDojoItem(item.dataset.id);
    closePanels();
  });
  on('btnDojoList', () => openPanel('dojoPanel'));
  on('btnDojoPanelClose', closePanels);
  on('btnDojoHint', () => {
    if (dojo.completed || dojo.state.turn !== SENTE) return;
    const item = getActiveDojoItem();
    if (dojo.mode === 'tsume') {
      dojo.hintMove = dojo.offBook ? findMate(dojo.state)?.usi || null : item.solution[dojo.stepIdx] || null;
      coachDojo(`<strong>ヒント</strong>　${dojo.offBook ? 'この手で詰みます。' : item.hint}`);
    } else {
      dojo.hintMove = item.steps[dojo.stepIdx]?.usi || null;
    }
    renderDojo();
  });
  on('btnDojoReset', () => loadDojoItem(dojo.activeId));
  on('btnDojoNext', () => {
    const list = getActiveDojoList();
    loadDojoItem(list[(list.findIndex((x) => x.id === dojo.activeId) + 1) % list.length].id);
  });

  // 図鑑
  document.querySelectorAll('[data-guide]').forEach((b) => b.addEventListener('click', () => {
    pressSegment('guide', b.dataset.guide);
    $('guidePieces').classList.toggle('hidden', b.dataset.guide !== 'pieces');
    $('rulesGrid').classList.toggle('hidden', b.dataset.guide !== 'rules');
  }));

  // Leaving drawer mode must not strand an open drawer or its scrim.
  desktopQuery.addEventListener('change', () => { closePanels(); renderRoadmap(); });
  landscapeQuery.addEventListener('change', closePanels);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !game.serverOnline) checkServerHealth();
  });
}

// ---------------------------------------------------------------- boot

wireEvents();
syncTheme();
syncSound();
renderGuide();
loadDojoItem(TSUMESHOGI_PUZZLES[0].id);
startNewGame(saveData.currentLevel || 1); // also renders the ladder and checks the engine
