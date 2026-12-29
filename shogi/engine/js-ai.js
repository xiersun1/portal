// Pure-JS fallback Shogi engine (Alpha-Beta + Quiescence + PST + Opening Book + MultiPV)
// Used seamlessly if the local Fairy-Stockfish NNUE server is offline or for instant client checks.

import {
  SENTE, GOTE, opp, HAND_ORDER, PIECE_VALUES, HAND_VALUES,
  generateLegalMoves, applyMove, isInCheck, findKing, sqToRC,
  moveToKif, describeMoveTactics, countAttackers,
} from './shogi-rules.js';

// Piece-square bonus tables from Sente's perspective (row 0 = top enemy back rank, row 8 = own back rank)
const PST_PAWN = [
   0,  0,  0,  0,  0,  0,  0,  0,  0,
  55, 60, 65, 70, 75, 70, 65, 60, 55,
  40, 45, 50, 55, 60, 55, 50, 45, 40,
  22, 26, 30, 36, 40, 36, 30, 26, 22,
  12, 16, 20, 24, 28, 24, 20, 16, 12,
   5,  8, 12, 14, 16, 14, 12,  8,  5,
   0,  2,  4,  5,  6,  5,  4,  2,  0,
   0,  0,  0,  0,  0,  0,  0,  0,  0,
   0,  0,  0,  0,  0,  0,  0,  0,  0,
];

const PST_GOLD = [
  10, 14, 18, 20, 22, 20, 18, 14, 10,
  15, 22, 26, 30, 32, 30, 26, 22, 15,
  12, 18, 24, 28, 30, 28, 24, 18, 12,
   6, 12, 16, 20, 22, 20, 16, 12,  6,
   2,  8, 12, 14, 16, 14, 12,  8,  2,
   0,  6, 10, 12, 12, 12, 10,  6,  0,
   4, 14, 18, 18, 16, 18, 18, 14,  4,
   8, 20, 24, 24, 18, 24, 24, 20,  8,
   0,  8, 12, 14, 10, 14, 12,  8,  0,
];

const PST_KING = [
 -60,-60,-60,-60,-60,-60,-60,-60,-60,
 -55,-55,-55,-55,-55,-55,-55,-55,-55,
 -45,-45,-45,-45,-45,-45,-45,-45,-45,
 -35,-35,-35,-35,-35,-35,-35,-35,-35,
 -25,-25,-25,-25,-25,-25,-25,-25,-25,
 -15,-15,-15,-15,-15,-15,-15,-15,-15,
   0,  6,  6,  0, -8,  0,  6,  6,  0,
  18, 32, 28, 14,  2, 14, 28, 32, 18,
  26, 36, 28, 14,  0, 14, 28, 36, 26,
];

const PST_MAJOR = [
  24, 28, 32, 34, 34, 34, 32, 28, 24,
  22, 30, 34, 36, 36, 36, 34, 30, 22,
  18, 24, 28, 30, 30, 30, 28, 24, 18,
  10, 14, 18, 20, 22, 20, 18, 14, 10,
   6, 10, 14, 16, 18, 16, 14, 10,  6,
   4,  8, 10, 12, 14, 12, 10,  8,  4,
   2,  6,  8,  8,  8,  8,  8,  6,  2,
   0,  4,  6,  6,  6,  6,  6,  4,  0,
  -4,  0,  2,  2,  2,  2,  2,  0, -4,
];

// Small opening book for natural Japanese Shogi openings (keyed by USI move history)
export const OPENING_BOOK = {
  '': ['7g7f', '2g2f', '5g5f'],
  '7g7f': ['3c3d', '8c8d'],
  '2g2f': ['8c8d', '3c3d'],
  '7g7f 3c3d': ['2g2f', '6g6f', '7i6h', '2h6h', '2h5h'],
  '7g7f 8c8d': ['2g2f', '7i6h', '8h7g'],
  '2g2f 8c8d': ['2f2e', '7g7f'],
  '2g2f 3c3d': ['2f2e', '7g7f'],
  '7g7f 3c3d 2g2f': ['4c4d', '8c8d', '2b8h+', '3b4c', '8b4b'],
  '7g7f 3c3d 2g2f 4c4d': ['2f2e', '4i4h', '6i7h'],
  '7g7f 3c3d 2g2f 8c8d': ['2f2e', '8h7g', '6i7h'],
  '7g7f 3c3d 6g6f': ['8c8d', '4c4d', '8b4b'],
  '7g7f 8c8d 7i6h': ['3c3d', '8d8e'],
  '7g7f 8c8d 8h7g': ['3c3d', '7a6b', '4a3b'],
  '2g2f 8c8d 2f2e': ['8d8e', '2b3c'],
  '2g2f 8c8d 7g7f': ['8d8e', '3c3d'],
  '7g7f 3c3d 2h6h': ['8c8d', '4a3b', '5a4b'],
  '7g7f 3c3d 2h5h': ['8c8d', '5c5d', '4a3b'],
};

export function evaluateStatic(state) {
  let score = 0; // positive = Sente advantage

  for (let sq = 0; sq < 81; sq++) {
    const p = state.board[sq];
    if (!p) continue;
    const val = PIECE_VALUES[p.type] || 100;
    const pstIdx = p.color === SENTE ? sq : (80 - sq);
    let bonus = 0;
    if (p.type === 'P') bonus = PST_PAWN[pstIdx];
    else if (p.type === 'K') bonus = PST_KING[pstIdx];
    else if (p.type === 'R' || p.type === '+R' || p.type === 'B' || p.type === '+B') bonus = PST_MAJOR[pstIdx];
    else bonus = PST_GOLD[pstIdx];

    if (p.color === SENTE) score += val + bonus;
    else score -= val + bonus;
  }

  for (const type of HAND_ORDER) {
    const hv = HAND_VALUES[type] || 100;
    score += (state.hands.b[type] || 0) * hv;
    score -= (state.hands.w[type] || 0) * hv;
  }

  // King safety: friendly gold/silver adjacent to own king
  for (const color of [SENTE, GOTE]) {
    const ksq = findKing(state.board, color);
    if (ksq < 0) continue;
    const [kr, kc] = sqToRC(ksq);
    let shields = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = kr + dr, nc = kc + dc;
        if (nr < 0 || nr >= 9 || nc < 0 || nc >= 9) continue;
        const p = state.board[nr * 9 + nc];
        if (p && p.color === color && (p.type === 'G' || p.type === 'S' || p.type === '+P')) {
          shields++;
        }
      }
    }
    const safetyBonus = shields * 28;
    score += color === SENTE ? safetyBonus : -safetyBonus;
  }

  return state.turn === SENTE ? score : -score;
}

function orderMoves(moves) {
  return moves.sort((a, b) => {
    const sa = (a.capture ? (PIECE_VALUES[a.capture] || 100) * 10 - (PIECE_VALUES[a.piece] || 100) : 0)
      + (a.promote ? 350 : 0) + (a.drop ? 40 : 0);
    const sb = (b.capture ? (PIECE_VALUES[b.capture] || 100) * 10 - (PIECE_VALUES[b.piece] || 100) : 0)
      + (b.promote ? 350 : 0) + (b.drop ? 40 : 0);
    return sb - sa;
  });
}

function quiesce(state, alpha, beta, qDepth, deadline) {
  const standPat = evaluateStatic(state);
  if (qDepth <= 0 || Date.now() > deadline) return standPat;
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;

  const caps = orderMoves(generateLegalMoves(state, { capturesOnly: true }));
  for (const m of caps) {
    const next = applyMove(state, m);
    const score = -quiesce(next, -beta, -alpha, qDepth - 1, deadline);
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(state, depth, alpha, beta, deadline) {
  const legal = generateLegalMoves(state);
  if (legal.length === 0) {
    return -29000 - depth; // Checkmate (prefer faster mate)
  }
  if (depth <= 0 || Date.now() > deadline) {
    return quiesce(state, alpha, beta, 2, deadline);
  }
  orderMoves(legal);
  let best = -999999;
  for (const m of legal) {
    const next = applyMove(state, m);
    const score = -negamax(next, depth - 1, -beta, -alpha, deadline);
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
    if (Date.now() > deadline) break;
  }
  return best;
}

export function analyzePositionJS(state, opts = {}) {
  const { depth = 2, multiPV = 3, maxTimeMs = 450 } = opts;
  const legal = generateLegalMoves(state);
  if (legal.length === 0) {
    return { engine: 'js-fallback', evalCp: -30000, mateIn: 0, lines: [] };
  }
  orderMoves(legal);
  const deadline = Date.now() + maxTimeMs;
  const scored = [];

  // Limit candidate breadth at deeper ply so browser stays buttery responsive
  const capCount = depth >= 3 ? Math.min(legal.length, 28) : legal.length;
  for (let i = 0; i < capCount; i++) {
    const m = legal[i];
    const next = applyMove(state, m);
    const score = -negamax(next, Math.max(0, depth - 1), -999999, 999999, deadline);
    scored.push({ move: m, score });
    if (Date.now() > deadline && scored.length >= Math.min(multiPV, legal.length)) break;
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, multiPV).map((item, idx) => {
    const isMate = Math.abs(item.score) > 25000;
    const mateIn = isMate ? (item.score > 0 ? 1 : -1) : null;
    // Convert side-to-move score into Sente POV for consistency
    const senteCp = state.turn === SENTE ? item.score : -item.score;
    return {
      rank: idx + 1,
      usi: item.move.usi,
      kif: moveToKif(state, item.move, null),
      scoreCp: senteCp,
      sideScoreCp: item.score,
      mateIn,
      reason: describeMoveTactics(state, item.move, item.score, mateIn),
      pv: [item.move.usi],
    };
  });

  return {
    engine: 'js-fallback',
    evalCp: top[0]?.scoreCp ?? 0,
    mateIn: top[0]?.mateIn ?? null,
    lines: top,
  };
}

export function chooseMoveJS(state, levelConfig, historyUsi = []) {
  const legal = generateLegalMoves(state);
  if (legal.length === 0) return null;

  const ep = levelConfig.engineParams || {};
  // Use opening book naturally for Lv >= 12
  if (levelConfig.level >= 12 && historyUsi.length <= 4) {
    const key = historyUsi.join(' ');
    const book = OPENING_BOOK[key];
    if (book && book.length > 0 && Math.random() < 0.75) {
      const pickUsi = book[Math.floor(Math.random() * book.length)];
      const found = legal.find((m) => m.usi === pickUsi);
      if (found) {
        return {
          usi: found.usi,
          evalCp: 0,
          mateIn: null,
          engine: 'js-book',
        };
      }
    }
  }

  // Beginner blunder chance (Lv.1-20): occasionally play a loose legal move (avoiding instant self-mate if possible)
  if ((ep.blunderChance || 0) > 0 && Math.random() < ep.blunderChance) {
    const pick = legal[Math.floor(Math.random() * legal.length)];
    return { usi: pick.usi, evalCp: 0, mateIn: null, engine: 'js-beginner' };
  }

  const res = analyzePositionJS(state, {
    depth: ep.jsDepth || 2,
    multiPV: Math.min(8, legal.length),
    maxTimeMs: Math.min(600, ep.movetimeMs || 350),
  });

  if (!res.lines.length) {
    return { usi: legal[0].usi, evalCp: 0, mateIn: null, engine: 'js-fallback' };
  }

  const noise = ep.jsNoise || 0;
  if (noise > 0 && res.lines.length > 1) {
    // Softmax sample over top lines
    const best = res.lines[0].sideScoreCp;
    const weights = res.lines.map((l) => Math.exp(Math.max(-10, (l.sideScoreCp - best) / Math.max(40, noise))));
    const sum = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * sum;
    for (let i = 0; i < res.lines.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        return { usi: res.lines[i].usi, evalCp: res.lines[i].scoreCp, mateIn: res.lines[i].mateIn, engine: 'js-fallback' };
      }
    }
  }

  return {
    usi: res.lines[0].usi,
    evalCp: res.lines[0].scoreCp,
    mateIn: res.lines[0].mateIn,
    engine: 'js-fallback',
  };
}

// Fast client-side danger check: which target squares for a selected piece are hanging (undefended & attacked)?
export function assessSquareSafety(state, move) {
  const next = applyMove(state, move);
  const enemyAtk = countAttackers(next.board, move.to, next.turn);
  const friendlyDef = countAttackers(next.board, move.to, state.turn);
  const myVal = PIECE_VALUES[move.promote ? `+${move.piece}` : move.piece] || 100;
  const capVal = move.capture ? (PIECE_VALUES[move.capture] || 100) : 0;

  if (enemyAtk === 0) return 'safe';
  if (capVal >= myVal) return 'trade'; // Capturing equal or better piece
  if (friendlyDef === 0) return 'danger'; // Hanging / タダ取り!
  if (myVal >= 540 && enemyAtk > friendlyDef) return 'danger';
  return 'caution';
}
