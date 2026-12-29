// Complete, strict Japanese Shogi rules engine (SFEN / USI / Formal KIF)
// Zero dependencies — shared identically by browser UI and Node.js server.

export const SENTE = 'b';
export const GOTE = 'w';
export const opp = (color) => (color === SENTE ? GOTE : SENTE);

export const STARTPOS_SFEN = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';

export const HAND_ORDER = ['R', 'B', 'G', 'S', 'N', 'L', 'P'];
export const PROMOTABLE = new Set(['P', 'L', 'N', 'S', 'B', 'R']);

export const PIECE_KANJI = {
  P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
  '+P': 'と', '+L': '杏', '+N': '圭', '+S': '全', '+B': '馬', '+R': '龍',
};

export const PIECE_KANJI_KIF = {
  P: '歩', L: '香', N: '桂', S: '銀', G: '金', B: '角', R: '飛', K: '玉',
  '+P': 'と', '+L': '成香', '+N': '成桂', '+S': '成銀', '+B': '馬', '+R': '龍',
};

export const PIECE_READING = {
  P: 'ふひょう（歩）', L: 'きょうしゃ（香）', N: 'けいま（桂）', S: 'ぎんしょう（銀）',
  G: 'きんしょう（金）', B: 'かくぎょう（角）', R: 'ひしゃ（飛）', K: 'ぎょくしょう（玉）',
  '+P': 'ときん（と）', '+L': 'なりきょう（成香）', '+N': 'なりけい（成桂）',
  '+S': 'なりぎん（成銀）', '+B': 'りゅうま（馬）', '+R': 'りゅうおう（龍）',
};

export const PIECE_VALUES = {
  P: 100, L: 340, N: 380, S: 540, G: 600, B: 850, R: 980, K: 15000,
  '+P': 560, '+L': 580, '+N': 590, '+S': 600, '+B': 1120, '+R': 1280,
};

export const HAND_VALUES = {
  P: 115, L: 370, N: 410, S: 580, G: 640, B: 910, R: 1050,
};

const ZEN_FILES = ['', '１', '２', '３', '４', '５', '６', '７', '８', '９'];
const KANJI_RANKS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const RANK_LETTERS = 'abcdefghi';

export function rcToSq(r, c) {
  return r * 9 + c;
}
export function sqToRC(sq) {
  return [(sq / 9) | 0, sq % 9];
}
export function sqToUsi(sq) {
  const r = (sq / 9) | 0;
  const c = sq % 9;
  const file = 9 - c;
  return `${file}${RANK_LETTERS[r]}`;
}
export function usiToSq(str) {
  const file = parseInt(str[0], 10);
  const rankIdx = RANK_LETTERS.indexOf(str[1]);
  if (file < 1 || file > 9 || rankIdx < 0) return -1;
  return rankIdx * 9 + (9 - file);
}
export function sqToJapanese(sq) {
  const r = (sq / 9) | 0;
  const c = sq % 9;
  return `${ZEN_FILES[9 - c]}${KANJI_RANKS[r + 1]}`;
}

export function isPromoted(type) {
  return type.length === 2 && type[0] === '+';
}
export function unpromote(type) {
  return isPromoted(type) ? type[1] : type;
}
export function promoteType(type) {
  return PROMOTABLE.has(type) ? `+${type}` : type;
}
export function inPromoZone(color, r) {
  return color === SENTE ? r <= 2 : r >= 6;
}
export function mustPromote(color, type, toR) {
  if (type === 'P' || type === 'L') {
    return color === SENTE ? toR === 0 : toR === 8;
  }
  if (type === 'N') {
    return color === SENTE ? toR <= 1 : toR >= 7;
  }
  return false;
}
export function canDropAt(color, type, toR) {
  return !mustPromote(color, type, toR);
}

export function createEmptyHands() {
  return {
    b: { R: 0, B: 0, G: 0, S: 0, N: 0, L: 0, P: 0 },
    w: { R: 0, B: 0, G: 0, S: 0, N: 0, L: 0, P: 0 },
  };
}

export function parseSfen(sfen = STARTPOS_SFEN) {
  const parts = sfen.trim().split(/\s+/);
  const boardStr = parts[0];
  const turn = parts[1] === 'w' ? GOTE : SENTE;
  const handStr = parts[2] || '-';
  const ply = parseInt(parts[3] || '1', 10) || 1;

  const board = new Array(81).fill(null);
  const rows = boardStr.split('/');
  if (rows.length !== 9) throw new Error(`Invalid SFEN rows: ${sfen}`);

  for (let r = 0; r < 9; r++) {
    let c = 0;
    const rowStr = rows[r];
    for (let i = 0; i < rowStr.length; i++) {
      const ch = rowStr[i];
      if (ch >= '1' && ch <= '9') {
        c += parseInt(ch, 10);
      } else if (ch === '+') {
        i++;
        const next = rowStr[i];
        const color = next === next.toUpperCase() ? SENTE : GOTE;
        board[r * 9 + c] = { color, type: `+${next.toUpperCase()}` };
        c++;
      } else {
        const color = ch === ch.toUpperCase() ? SENTE : GOTE;
        board[r * 9 + c] = { color, type: ch.toUpperCase() };
        c++;
      }
    }
    if (c !== 9) throw new Error(`Invalid SFEN row ${r}: ${rowStr}`);
  }

  const hands = createEmptyHands();
  if (handStr !== '-') {
    let countBuf = '';
    for (let i = 0; i < handStr.length; i++) {
      const ch = handStr[i];
      if (ch >= '0' && ch <= '9') {
        countBuf += ch;
      } else {
        const count = countBuf ? parseInt(countBuf, 10) : 1;
        countBuf = '';
        const color = ch === ch.toUpperCase() ? SENTE : GOTE;
        const type = ch.toUpperCase();
        if (hands[color][type] !== undefined) {
          hands[color][type] += count;
        }
      }
    }
  }

  return { board, hands, turn, ply };
}

export function cloneState(state) {
  return {
    board: state.board.map((p) => (p ? { color: p.color, type: p.type } : null)),
    hands: {
      b: { ...state.hands.b },
      w: { ...state.hands.w },
    },
    turn: state.turn,
    ply: state.ply,
  };
}

export function stateToSfen(state, includePly = true) {
  const rows = [];
  for (let r = 0; r < 9; r++) {
    let empty = 0;
    let row = '';
    for (let c = 0; c < 9; c++) {
      const p = state.board[r * 9 + c];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) { row += empty; empty = 0; }
        const base = unpromote(p.type);
        const ch = p.color === SENTE ? base : base.toLowerCase();
        row += isPromoted(p.type) ? `+${ch}` : ch;
      }
    }
    if (empty > 0) row += empty;
    rows.push(row);
  }

  let handStr = '';
  for (const color of [SENTE, GOTE]) {
    for (const type of HAND_ORDER) {
      const cnt = state.hands[color][type] || 0;
      if (cnt > 0) {
        const ch = color === SENTE ? type : type.toLowerCase();
        handStr += (cnt > 1 ? String(cnt) : '') + ch;
      }
    }
  }
  if (!handStr) handStr = '-';

  const core = `${rows.join('/')} ${state.turn} ${handStr}`;
  return includePly ? `${core} ${state.ply}` : core;
}

export function positionKey(state) {
  return stateToSfen(state, false);
}

// Step and sliding movement vectors relative to Sente (dr = -1 is forward)
// Multiply dr by dir = (color === SENTE ? -1 : 1)
const GOLD_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, 0]];
const SILVER_STEPS = [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function findKing(board, color) {
  for (let sq = 0; sq < 81; sq++) {
    const p = board[sq];
    if (p && p.color === color && p.type === 'K') return sq;
  }
  return -1;
}

export function isSquareAttacked(board, sq, byColor) {
  const r = (sq / 9) | 0;
  const c = sq % 9;
  // Direction FROM attacker to target is `dir = (byColor === SENTE ? -1 : 1)`.
  // So attacker is located at (r - dir*dr_step, c - dc_step).
  const dir = byColor === SENTE ? -1 : 1;

  // 1. Pawn attack (attacker sits 1 square behind target relative to attacker's forward)
  const pr = r - dir;
  if (pr >= 0 && pr < 9) {
    const p = board[pr * 9 + c];
    if (p && p.color === byColor && p.type === 'P') return true;
  }

  // 2. Knight attack
  const nr = r - 2 * dir;
  if (nr >= 0 && nr < 9) {
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (nc >= 0 && nc < 9) {
        const p = board[nr * 9 + nc];
        if (p && p.color === byColor && p.type === 'N') return true;
      }
    }
  }

  // 3. Adjacent 8 squares (K, G, S, +P/+L/+N/+S, +B, +R)
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const ar = r + dr;
      const ac = c + dc;
      if (ar < 0 || ar >= 9 || ac < 0 || ac >= 9) continue;
      const p = board[ar * 9 + ac];
      if (!p || p.color !== byColor) continue;
      const t = p.type;
      if (t === 'K') return true;
      // Vector from attacker (ar,ac) to target (r,c) is (-dr, -dc).
      // Forward for attacker means (-dr === dir), i.e., dr === -dir.
      const isForward = dr === -dir;
      const isBackward = dr === dir;
      const isOrth = dr === 0 || dc === 0;
      const isDiag = !isOrth;

      if (t === 'G' || t === '+P' || t === '+L' || t === '+N' || t === '+S') {
        if (isOrth || isForward) return true;
      } else if (t === 'S') {
        if (isDiag || (isForward && dc === 0)) return true;
      } else if (t === '+B') {
        return true; // 1-step any dir (diag slides + orth steps)
      } else if (t === '+R') {
        return true; // 1-step any dir (orth slides + diag steps)
      }
      // Note: R, B, L handled in sliding checks below (including distance 1)
    }
  }

  // 4. Orthogonal rays: R, +R, and L (only when attacker sits behind target along -dir)
  for (const [dr, dc] of ORTH_DIRS) {
    let ar = r + dr;
    let ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const p = board[ar * 9 + ac];
      if (p) {
        if (p.color === byColor) {
          if (p.type === 'R' || p.type === '+R') return true;
          if (p.type === 'L' && dc === 0 && dr === -dir) return true;
        }
        break;
      }
      ar += dr;
      ac += dc;
    }
  }

  // 5. Diagonal rays: B, +B
  for (const [dr, dc] of DIAG_DIRS) {
    let ar = r + dr;
    let ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const p = board[ar * 9 + ac];
      if (p) {
        if (p.color === byColor && (p.type === 'B' || p.type === '+B')) return true;
        break;
      }
      ar += dr;
      ac += dc;
    }
  }

  return false;
}

export function isInCheck(state, color = state.turn) {
  const ksq = findKing(state.board, color);
  if (ksq < 0) return false;
  return isSquareAttacked(state.board, ksq, opp(color));
}

export function getAttackedSquares(board, byColor) {
  const set = new Set();
  for (let sq = 0; sq < 81; sq++) {
    if (isSquareAttacked(board, sq, byColor)) set.add(sq);
  }
  return set;
}

export function countAttackers(board, sq, byColor) {
  let count = 0;
  const r = (sq / 9) | 0;
  const c = sq % 9;
  const dir = byColor === SENTE ? -1 : 1;

  // Pawn
  const pr = r - dir;
  if (pr >= 0 && pr < 9) {
    const p = board[pr * 9 + c];
    if (p && p.color === byColor && p.type === 'P') count++;
  }
  // Knight
  const nr = r - 2 * dir;
  if (nr >= 0 && nr < 9) {
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (nc >= 0 && nc < 9) {
        const p = board[nr * 9 + nc];
        if (p && p.color === byColor && p.type === 'N') count++;
      }
    }
  }
  // Adjacent non-sliding (exclude R, B, L which are counted in rays, but count +B orth & +R diag)
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const ar = r + dr, ac = c + dc;
      if (ar < 0 || ar >= 9 || ac < 0 || ac >= 9) continue;
      const p = board[ar * 9 + ac];
      if (!p || p.color !== byColor) continue;
      const t = p.type;
      const isForward = dr === -dir;
      const isOrth = dr === 0 || dc === 0;
      const isDiag = !isOrth;
      if (t === 'K') count++;
      else if (t === 'G' || t === '+P' || t === '+L' || t === '+N' || t === '+S') {
        if (isOrth || isForward) count++;
      } else if (t === 'S') {
        if (isDiag || (isForward && dc === 0)) count++;
      } else if (t === '+B' && isOrth) count++;
      else if (t === '+R' && isDiag) count++;
    }
  }
  // Orthogonal rays
  for (const [dr, dc] of ORTH_DIRS) {
    let ar = r + dr, ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const p = board[ar * 9 + ac];
      if (p) {
        if (p.color === byColor) {
          if (p.type === 'R' || p.type === '+R') count++;
          else if (p.type === 'L' && dc === 0 && dr === -dir) count++;
        }
        break;
      }
      ar += dr; ac += dc;
    }
  }
  // Diagonal rays
  for (const [dr, dc] of DIAG_DIRS) {
    let ar = r + dr, ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const p = board[ar * 9 + ac];
      if (p) {
        if (p.color === byColor && (p.type === 'B' || p.type === '+B')) count++;
        break;
      }
      ar += dr; ac += dc;
    }
  }
  return count;
}

export function applyMove(state, move) {
  const next = cloneState(state);
  const color = state.turn;
  const enemy = opp(color);

  if (move.drop) {
    next.hands[color][move.drop]--;
    next.board[move.to] = { color, type: move.drop };
  } else {
    const piece = next.board[move.from];
    const target = next.board[move.to];
    if (target) {
      const base = unpromote(target.type);
      if (base !== 'K') {
        next.hands[color][base]++;
      }
    }
    next.board[move.from] = null;
    next.board[move.to] = {
      color,
      type: move.promote ? promoteType(piece.type) : piece.type,
    };
  }
  next.turn = enemy;
  next.ply = state.ply + 1;
  return next;
}

// Fast in-place check for move legality (does moving leave own king in check?)
function leavesKingSafe(state, move) {
  const color = state.turn;
  const enemy = opp(color);
  const board = state.board;

  if (move.drop) {
    board[move.to] = { color, type: move.drop };
    const ksq = findKing(board, color);
    const safe = ksq < 0 || !isSquareAttacked(board, ksq, enemy);
    board[move.to] = null;
    return safe;
  } else {
    const fromP = board[move.from];
    const toP = board[move.to];
    board[move.from] = null;
    board[move.to] = move.promote ? { color, type: promoteType(fromP.type) } : fromP;
    const ksq = fromP.type === 'K' ? move.to : findKing(board, color);
    const safe = ksq < 0 || !isSquareAttacked(board, ksq, enemy);
    board[move.from] = fromP;
    board[move.to] = toP;
    return safe;
  }
}

export function moveToUsi(move) {
  if (move.drop) {
    return `${move.drop}*${sqToUsi(move.to)}`;
  }
  return `${sqToUsi(move.from)}${sqToUsi(move.to)}${move.promote ? '+' : ''}`;
}

export function parseUsiMove(state, usi) {
  if (!usi || usi.length < 4) return null;
  if (usi[1] === '*') {
    const drop = usi[0].toUpperCase();
    const to = usiToSq(usi.slice(2, 4));
    if (to < 0) return null;
    return { from: -1, to, drop, piece: drop, promote: false, capture: null, usi: `${drop}*${sqToUsi(to)}` };
  }
  const from = usiToSq(usi.slice(0, 2));
  const to = usiToSq(usi.slice(2, 4));
  const promote = usi.endsWith('+');
  if (from < 0 || to < 0) return null;
  const p = state.board[from];
  const cap = state.board[to];
  if (!p) return null;
  return {
    from, to, drop: null, piece: p.type, promote,
    capture: cap ? cap.type : null,
    usi: `${sqToUsi(from)}${sqToUsi(to)}${promote ? '+' : ''}`,
  };
}

export function generateLegalMoves(state, opts = {}) {
  const { skipUchifuzume = false, capturesOnly = false } = opts;
  const color = state.turn;
  const enemy = opp(color);
  const dir = color === SENTE ? -1 : 1;
  const board = state.board;
  const moves = [];

  const pushBoardMove = (from, to, pType) => {
    const target = board[to];
    if (target && target.color === color) return;
    if (capturesOnly && !target && !inPromoZone(color, (to / 9) | 0)) return;

    const fromR = (from / 9) | 0;
    const toR = (to / 9) | 0;
    const cap = target ? target.type : null;
    const canPromo = PROMOTABLE.has(pType) && (inPromoZone(color, fromR) || inPromoZone(color, toR));
    const forced = mustPromote(color, pType, toR);

    if (canPromo) {
      const m = { from, to, drop: null, piece: pType, promote: true, capture: cap };
      if (leavesKingSafe(state, m)) {
        m.usi = moveToUsi(m);
        moves.push(m);
      }
    }
    if (!forced) {
      const m = { from, to, drop: null, piece: pType, promote: false, capture: cap };
      if (leavesKingSafe(state, m)) {
        m.usi = moveToUsi(m);
        moves.push(m);
      }
    }
  };

  // 1. Board moves
  for (let sq = 0; sq < 81; sq++) {
    const p = board[sq];
    if (!p || p.color !== color) continue;
    const r = (sq / 9) | 0;
    const c = sq % 9;
    const t = p.type;

    if (t === 'P') {
      const nr = r + dir;
      if (nr >= 0 && nr < 9) pushBoardMove(sq, nr * 9 + c, t);
    } else if (t === 'N') {
      const nr = r + 2 * dir;
      if (nr >= 0 && nr < 9) {
        if (c - 1 >= 0) pushBoardMove(sq, nr * 9 + (c - 1), t);
        if (c + 1 < 9) pushBoardMove(sq, nr * 9 + (c + 1), t);
      }
    } else if (t === 'L') {
      let nr = r + dir;
      while (nr >= 0 && nr < 9) {
        const to = nr * 9 + c;
        const occ = board[to];
        if (!occ || occ.color !== color) pushBoardMove(sq, to, t);
        if (occ) break;
        nr += dir;
      }
    } else if (t === 'S') {
      for (const [dr, dc] of SILVER_STEPS) {
        const nr = r + dr * (-dir), nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) pushBoardMove(sq, nr * 9 + nc, t);
      }
    } else if (t === 'G' || t === '+P' || t === '+L' || t === '+N' || t === '+S') {
      for (const [dr, dc] of GOLD_STEPS) {
        const nr = r + dr * (-dir), nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) pushBoardMove(sq, nr * 9 + nc, t);
      }
    } else if (t === 'K') {
      for (const [dr, dc] of KING_STEPS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) pushBoardMove(sq, nr * 9 + nc, t);
      }
    } else if (t === 'B' || t === '+B') {
      for (const [dr, dc] of DIAG_DIRS) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) {
          const to = nr * 9 + nc;
          const occ = board[to];
          if (!occ || occ.color !== color) pushBoardMove(sq, to, t);
          if (occ) break;
          nr += dr; nc += dc;
        }
      }
      if (t === '+B') {
        for (const [dr, dc] of ORTH_DIRS) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) pushBoardMove(sq, nr * 9 + nc, t);
        }
      }
    } else if (t === 'R' || t === '+R') {
      for (const [dr, dc] of ORTH_DIRS) {
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) {
          const to = nr * 9 + nc;
          const occ = board[to];
          if (!occ || occ.color !== color) pushBoardMove(sq, to, t);
          if (occ) break;
          nr += dr; nc += dc;
        }
      }
      if (t === '+R') {
        for (const [dr, dc] of DIAG_DIRS) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) pushBoardMove(sq, nr * 9 + nc, t);
        }
      }
    }
  }

  // 2. Drops (skipped when capturesOnly)
  if (!capturesOnly) {
    const hand = state.hands[color];
    // Precompute files with unpromoted friendly pawns (for Nifu check)
    const pawnFiles = new Uint8Array(9);
    if (hand.P > 0) {
      for (let sq = 0; sq < 81; sq++) {
        const p = board[sq];
        if (p && p.color === color && p.type === 'P') pawnFiles[sq % 9] = 1;
      }
    }

    const enemyKingSq = findKing(board, enemy);
    const enemyKingFrontSq = enemyKingSq >= 0
      ? ((((enemyKingSq / 9) | 0) - dir) >= 0 && (((enemyKingSq / 9) | 0) - dir) < 9
        ? ((((enemyKingSq / 9) | 0) - dir) * 9 + (enemyKingSq % 9))
        : -1)
      : -1;

    for (const type of HAND_ORDER) {
      if ((hand[type] || 0) <= 0) continue;
      for (let sq = 0; sq < 81; sq++) {
        if (board[sq] !== null) continue;
        const r = (sq / 9) | 0;
        const c = sq % 9;
        if (!canDropAt(color, type, r)) continue;
        if (type === 'P' && pawnFiles[c]) continue; // Nifu!

        const m = { from: -1, to: sq, drop: type, piece: type, promote: false, capture: null };
        if (!leavesKingSafe(state, m)) continue;

        // Uchifuzume (drop-pawn checkmate) check!
        if (!skipUchifuzume && type === 'P' && sq === enemyKingFrontSq) {
          const nextState = applyMove(state, m);
          const replies = generateLegalMoves(nextState, { skipUchifuzume: true });
          if (replies.length === 0) continue; // Illegal uchifuzume!
        }

        m.usi = moveToUsi(m);
        moves.push(m);
      }
    }
  }

  return moves;
}

// Formal Japanese KIF move notation (e.g. ▲７六歩, △同　銀, ▲２二角成, ▲５五銀右, ▲４五歩打)
export function moveToKif(state, move, prevMove = null) {
  const mark = state.turn === SENTE ? '▲' : '△';
  const sameDest = prevMove && prevMove.to === move.to;
  const dest = sameDest ? '同　' : sqToJapanese(move.to);
  const pieceLabel = PIECE_KANJI_KIF[move.piece] || move.piece;

  const allLegal = generateLegalMoves(state);
  const sameToSameType = allLegal.filter(
    (m) => m.to === move.to && m.piece === move.piece
  );

  // Deduplicate by source (promote vs non-promote share same from)
  const boardSources = [];
  const seenFrom = new Set();
  for (const m of sameToSameType) {
    if (!m.drop && !seenFrom.has(m.from)) {
      seenFrom.add(m.from);
      boardSources.push(m);
    }
  }

  let disambig = '';
  if (move.drop) {
    if (boardSources.length > 0) disambig = '打';
  } else if (boardSources.length > 1) {
    const color = state.turn;
    const dir = color === SENTE ? -1 : 1; // forward dr
    const [tr, tc] = sqToRC(move.to);
    const [fr, fc] = sqToRC(move.from);

    // Relative movement from mover's perspective:
    // relFileDiff > 0 means piece came from mover's RIGHT; < 0 means mover's LEFT
    const relX = (c) => (color === SENTE ? c - tc : tc - c);
    const relY = (r) => (r - tr) * (-dir); // >0: came from behind (上), 0: side (寄), <0: came from front (引)

    const myX = relX(fc);
    const myY = relY(fr);

    const verticalWord = (y, pieceType) => {
      if (y > 0) return '上';
      if (y === 0) return '寄';
      return '引';
    };

    // For R, B, +R, +B: special rule (上/引/寄 or 右/左)
    const isMajor = move.piece === 'R' || move.piece === 'B' || move.piece === '+R' || move.piece === '+B';
    const others = boardSources.filter((m) => m.from !== move.from);
    const otherXs = others.map((m) => relX(sqToRC(m.from)[1]));
    const otherYs = others.map((m) => relY(sqToRC(m.from)[0]));

    const myVert = verticalWord(myY, move.piece);
    const sameVertOthers = others.filter((m) => verticalWord(relY(sqToRC(m.from)[0]), move.piece) === myVert);

    if (sameVertOthers.length === 0) {
      // Vertical motion alone uniquely identifies it
      if (myY > 0 && myX === 0 && !isMajor && others.some((m) => relY(sqToRC(m.from)[0]) > 0)) {
        disambig = '直';
      } else {
        disambig = myVert;
      }
    } else {
      // Need horizontal disambiguation (右 / 左 / 直)
      let horiz = '';
      if (!isMajor && myX === 0 && myY > 0) {
        horiz = '直';
      } else if (myX > 0 || (myX === 0 && otherXs.every((x) => x < myX))) {
        horiz = '右';
      } else if (myX < 0 || (myX === 0 && otherXs.every((x) => x > myX))) {
        horiz = '左';
      } else {
        horiz = myX >= 0 ? '右' : '左';
      }

      // Check if horiz alone uniquely distinguishes among ALL boardSources
      const sameHorizOthers = others.filter((m) => {
        const ox = relX(sqToRC(m.from)[1]);
        const oy = relY(sqToRC(m.from)[0]);
        if (horiz === '直') return ox === 0 && oy > 0;
        if (horiz === '右') return ox > 0;
        return ox < 0;
      });
      disambig = sameHorizOthers.length === 0 ? horiz : (horiz === '直' ? '直' : `${horiz}${myVert}`);
    }
  }

  let promoSuffix = '';
  if (!move.drop) {
    const canPromo = PROMOTABLE.has(move.piece) &&
      (inPromoZone(state.turn, (move.from / 9) | 0) || inPromoZone(state.turn, (move.to / 9) | 0));
    const forced = mustPromote(state.turn, move.piece, (move.to / 9) | 0);
    if (move.promote) promoSuffix = '成';
    else if (canPromo && !forced) promoSuffix = '不成';
  }

  return `${mark}${dest}${pieceLabel}${disambig}${promoSuffix}`;
}

// Official 27-point Nyugyoku (入玉宣言法) check
export function checkNyugyokuDeclaration(state, color = state.turn) {
  if (isInCheck(state, color)) return { eligible: false, points: 0, count: 0 };
  const ksq = findKing(state.board, color);
  if (ksq < 0 || !inPromoZone(color, (ksq / 9) | 0)) {
    return { eligible: false, points: 0, count: 0 };
  }
  let count = 0;
  let points = 0;
  for (let sq = 0; sq < 81; sq++) {
    const r = (sq / 9) | 0;
    if (!inPromoZone(color, r)) continue;
    const p = state.board[sq];
    if (p && p.color === color && p.type !== 'K') {
      count++;
      const base = unpromote(p.type);
      points += (base === 'R' || base === 'B') ? 5 : 1;
    }
  }
  for (const type of HAND_ORDER) {
    const n = state.hands[color][type] || 0;
    if (n > 0) {
      points += ((type === 'R' || type === 'B') ? 5 : 1) * n;
    }
  }
  const required = color === SENTE ? 28 : 27;
  return { eligible: count >= 10 && points >= required, points, count, required };
}

// Check game termination including Checkmate, Sennichite (4-fold), Perpetual Check foul
export function evaluateGameStatus(state, historyKeys = [], historyChecks = []) {
  const legal = generateLegalMoves(state);
  if (legal.length === 0) {
    const winner = opp(state.turn);
    return {
      over: true,
      result: winner === SENTE ? 'sente_win' : 'gote_win',
      reason: isInCheck(state, state.turn) ? '詰み' : '合法手なし（詰み扱い）',
      winner,
    };
  }

  // Sennichite check (current key appears 4 times total)
  const curKey = positionKey(state);
  const occurrences = [];
  for (let i = 0; i < historyKeys.length; i++) {
    if (historyKeys[i] === curKey) occurrences.push(i);
  }
  if (occurrences.length >= 4) {
    const firstIdx = occurrences[0];
    const lastIdx = occurrences[occurrences.length - 1];
    // Check if either side gave consecutive check on all their moves in [firstIdx+1 .. lastIdx]
    // historyChecks[i] = true if move leading into historyKeys[i] gave check
    let senteAlwaysChecked = true;
    let goteAlwaysChecked = true;
    let senteMoves = 0;
    let goteMoves = 0;
    for (let i = firstIdx + 1; i <= lastIdx; i++) {
      // Move leading into index i was made by the opposite of state at i.
      // If startpos is index 0 (Sente to move), odd indices i are after Sente's move!
      const moverIsSente = (i % 2) === 1;
      const gaveCheck = Boolean(historyChecks[i]);
      if (moverIsSente) {
        senteMoves++;
        if (!gaveCheck) senteAlwaysChecked = false;
      } else {
        goteMoves++;
        if (!gaveCheck) goteAlwaysChecked = false;
      }
    }
    if (senteMoves > 0 && senteAlwaysChecked) {
      return { over: true, result: 'gote_win', reason: '連続王手の千日手（先手反則負け）', winner: GOTE };
    }
    if (goteMoves > 0 && goteAlwaysChecked) {
      return { over: true, result: 'sente_win', reason: '連続王手の千日手（後手反則負け）', winner: SENTE };
    }
    return { over: true, result: 'draw', reason: '千日手（同一局面4回・引き分け）', winner: null };
  }

  return { over: false, result: null, reason: null, winner: null };
}

// Compute simple tactical reason tag for a suggested move (used by AI Sensei hints!)
export function describeMoveTactics(state, move, scoreCp = null, mateIn = null) {
  const tags = [];
  const next = applyMove(state, move);
  const givesCheck = isInCheck(next, next.turn);
  const nextLegal = givesCheck ? generateLegalMoves(next) : null;

  if (nextLegal && nextLegal.length === 0) {
    return '即詰み！ここで勝負あり！';
  }
  if (mateIn !== null && mateIn > 0 && mateIn <= 15) {
    return `${mateIn * 2 - 1}手以内の必至・詰み筋あり！`;
  }
  if (givesCheck) tags.push('王手');

  if (move.capture) {
    const capVal = PIECE_VALUES[move.capture] || 100;
    const myVal = PIECE_VALUES[move.piece] || 100;
    const defenders = countAttackers(next.board, move.to, next.turn);
    if (defenders === 0) {
      tags.push(`${PIECE_KANJI_KIF[move.capture]}のタダ取り！`);
    } else if (capVal > myVal + 100) {
      tags.push(`${PIECE_KANJI_KIF[move.capture]}を取って駒得`);
    } else {
      tags.push(`${PIECE_KANJI_KIF[move.capture]}を取る`);
    }
  }

  if (move.promote) {
    tags.push(`${PIECE_KANJI_KIF[promoteType(move.piece)]}に成り込み！`);
  }

  if (move.drop) {
    const attackers = countAttackers(next.board, move.to, state.turn);
    const defenders = countAttackers(next.board, move.to, next.turn);
    if (move.drop === 'P' && !givesCheck) tags.push('拠点・叩きの歩');
    else if (defenders === 0 || attackers > defenders) tags.push(`好所に${PIECE_KANJI_KIF[move.drop]}打ち`);
  }

  // Opening / positional heuristics when quiet
  if (tags.length === 0) {
    const [tr, tc] = sqToRC(move.to);
    if (move.piece === 'K') tags.push('玉を安全な囲いへ');
    else if (move.piece === 'G' || move.piece === 'S') {
      const ksq = findKing(state.board, state.turn);
      const [kr, kc] = ksq >= 0 ? sqToRC(ksq) : [4, 4];
      const dist = Math.abs(tr - kr) + Math.abs(tc - kc);
      if (dist <= 2) tags.push('玉の守りを固める');
      else tags.push('攻めの銀・金を繰り出す');
    } else if (move.piece === 'P' && state.ply <= 12) {
      if (move.usi === '7g7f' || move.usi === '3c3d') tags.push('角道を開けて主導権を取る');
      else if (move.usi === '2g2f' || move.usi === '8c8d' || move.usi === '2f2e' || move.usi === '8d8e') tags.push('飛車先を伸ばして攻めの準備');
      else tags.push('陣形を整える基本の一手');
    } else if (move.piece === 'R') {
      tags.push('飛車をさばいて主導権を握る');
    } else if (move.piece === 'B') {
      tags.push('角の利きを通してにらみを利かせる');
    } else {
      tags.push('バランスを整える好手');
    }
  }

  return tags.slice(0, 2).join('・');
}
