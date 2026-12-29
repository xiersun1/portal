// Always-On AI Shogi Coach, Tactical Radar, 3-Stage Socratic Hints & Growth Profile Engine
// Zero dependencies beyond ./shogi-rules.js and ./dojo-data.js — works identically in Browser & Node.js.

import {
  SENTE, GOTE, opp, HAND_ORDER, PIECE_KANJI, PIECE_KANJI_KIF, PIECE_VALUES,
  generateLegalMoves, applyMove, isInCheck, findKing, sqToRC, rcToSq, sqToJapanese,
  promoteType, unpromote, countAttackers, moveToKif, describeMoveTactics,
} from './shogi-rules.js';
import { OPENING_LESSONS, TSUMESHOGI_PUZZLES } from './dojo-data.js';

export const COACH_STATS_KEY = 'shogi_coach_stats_v1';

const GOLD_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, 0]];
const SILVER_STEPS = [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 1]];
const KING_STEPS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

const GRADE_SCORE = { best: 100, good: 80, inaccuracy: 45, mistake: 15, blunder: 0 };

export function getLevelTier(level = 1) {
  if (level <= 20) return 'beginner';
  if (level <= 60) return 'standard';
  return 'pro';
}

// Convert Shogi coordinate (file 1..9, rank 1..9) from a player's perspective to board sq (0..80)
function relSq(file, rank, color = SENTE) {
  const sq = (rank - 1) * 9 + (9 - file);
  return color === SENTE ? sq : 80 - sq;
}

function hasPieceAt(board, file, rank, color, type) {
  const p = board[relSq(file, rank, color)];
  return Boolean(p && p.color === color && p.type === type);
}

// ---------------------------------------------------------------- attack & tactical primitives

/** Return all squares attacked by the piece at `sq` (pseudo-legal attack reach). */
export function getPieceAttacks(board, sq) {
  const p = board[sq];
  if (!p) return [];
  const r = (sq / 9) | 0;
  const c = sq % 9;
  const dir = p.color === SENTE ? -1 : 1;
  const t = p.type;
  const out = [];

  if (t === 'P') {
    const nr = r + dir;
    if (nr >= 0 && nr < 9) out.push(nr * 9 + c);
  } else if (t === 'N') {
    const nr = r + 2 * dir;
    if (nr >= 0 && nr < 9) {
      if (c - 1 >= 0) out.push(nr * 9 + (c - 1));
      if (c + 1 < 9) out.push(nr * 9 + (c + 1));
    }
  } else if (t === 'L') {
    let nr = r + dir;
    while (nr >= 0 && nr < 9) {
      const to = nr * 9 + c;
      out.push(to);
      if (board[to]) break;
      nr += dir;
    }
  } else if (t === 'S') {
    for (const [dr, dc] of SILVER_STEPS) {
      const nr = r + dr * (-dir), nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) out.push(nr * 9 + nc);
    }
  } else if (t === 'G' || t === '+P' || t === '+L' || t === '+N' || t === '+S') {
    for (const [dr, dc] of GOLD_STEPS) {
      const nr = r + dr * (-dir), nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) out.push(nr * 9 + nc);
    }
  } else if (t === 'K') {
    for (const [dr, dc] of KING_STEPS) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) out.push(nr * 9 + nc);
    }
  } else if (t === 'B' || t === '+B') {
    for (const [dr, dc] of DIAG_DIRS) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) {
        const to = nr * 9 + nc;
        out.push(to);
        if (board[to]) break;
        nr += dr; nc += dc;
      }
    }
    if (t === '+B') {
      for (const [dr, dc] of ORTH_DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) out.push(nr * 9 + nc);
      }
    }
  } else if (t === 'R' || t === '+R') {
    for (const [dr, dc] of ORTH_DIRS) {
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) {
        const to = nr * 9 + nc;
        out.push(to);
        if (board[to]) break;
        nr += dr; nc += dc;
      }
    }
    if (t === '+R') {
      for (const [dr, dc] of DIAG_DIRS) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9) out.push(nr * 9 + nc);
      }
    }
  }
  return out;
}

/** Return sorted list (cheapest attacker first) of `byColor` pieces attacking `sq`. */
export function getAttackersList(board, sq, byColor) {
  const list = [];
  const r = (sq / 9) | 0;
  const c = sq % 9;
  const dir = byColor === SENTE ? -1 : 1;

  const pushIf = (ar, ac, pred) => {
    if (ar < 0 || ar >= 9 || ac < 0 || ac >= 9) return;
    const asq = ar * 9 + ac;
    const p = board[asq];
    if (p && p.color === byColor && pred(p.type)) {
      list.push({ sq: asq, type: p.type, val: PIECE_VALUES[p.type] || 100 });
    }
  };

  // Pawn
  pushIf(r - dir, c, (t) => t === 'P');
  // Knight
  pushIf(r - 2 * dir, c - 1, (t) => t === 'N');
  pushIf(r - 2 * dir, c + 1, (t) => t === 'N');

  // Adjacent non-ray attacks
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const ar = r + dr, ac = c + dc;
      if (ar < 0 || ar >= 9 || ac < 0 || ac >= 9) continue;
      const asq = ar * 9 + ac;
      const p = board[asq];
      if (!p || p.color !== byColor) continue;
      const t = p.type;
      const isForward = dr === -dir;
      const isOrth = dr === 0 || dc === 0;
      const isDiag = !isOrth;
      if (t === 'K') list.push({ sq: asq, type: t, val: PIECE_VALUES.K });
      else if (t === 'G' || t === '+P' || t === '+L' || t === '+N' || t === '+S') {
        if (isOrth || isForward) list.push({ sq: asq, type: t, val: PIECE_VALUES[t] });
      } else if (t === 'S') {
        if (isDiag || (isForward && dc === 0)) list.push({ sq: asq, type: t, val: PIECE_VALUES.S });
      } else if (t === '+B' && isOrth) {
        list.push({ sq: asq, type: t, val: PIECE_VALUES['+B'] });
      } else if (t === '+R' && isDiag) {
        list.push({ sq: asq, type: t, val: PIECE_VALUES['+R'] });
      }
    }
  }

  // Orthogonal rays (R, +R, L)
  for (const [dr, dc] of ORTH_DIRS) {
    let ar = r + dr, ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const asq = ar * 9 + ac;
      const p = board[asq];
      if (p) {
        if (p.color === byColor) {
          if (p.type === 'R' || p.type === '+R') list.push({ sq: asq, type: p.type, val: PIECE_VALUES[p.type] });
          else if (p.type === 'L' && dc === 0 && dr === -dir) list.push({ sq: asq, type: 'L', val: PIECE_VALUES.L });
        }
        break;
      }
      ar += dr; ac += dc;
    }
  }

  // Diagonal rays (B, +B)
  for (const [dr, dc] of DIAG_DIRS) {
    let ar = r + dr, ac = c + dc;
    while (ar >= 0 && ar < 9 && ac >= 0 && ac < 9) {
      const asq = ar * 9 + ac;
      const p = board[asq];
      if (p) {
        if (p.color === byColor && (p.type === 'B' || p.type === '+B')) {
          list.push({ sq: asq, type: p.type, val: PIECE_VALUES[p.type] });
        }
        break;
      }
      ar += dr; ac += dc;
    }
  }

  list.sort((a, b) => a.val - b.val);
  return list;
}

/** Label the mate pattern for crisp Japanese explanations. */
function classifyMateMotif(state, move) {
  const enemy = opp(state.turn);
  const ksq = findKing(state.board, enemy);
  if (ksq < 0) return '即詰み';
  const [kr, kc] = sqToRC(ksq);
  const [tr, tc] = sqToRC(move.to);
  const dir = state.turn === SENTE ? -1 : 1; // forward for attacker
  const finalType = move.promote ? promoteType(move.piece) : move.piece;

  if (finalType === 'G') {
    if (tc === kc && tr === kr - dir) return '頭金で即詰み';
    if (tr === kr && Math.abs(tc - kc) === 1) return '腹金で即詰み';
    if (Math.abs(tc - kc) === 1 && Math.abs(tr - kr) === 1) return '肩金で即詰み';
    return '金の王手で即詰み';
  }
  if (move.piece === 'P' && !move.drop) return move.promote ? 'と金で即詰み' : '突き歩詰め';
  if (finalType === '+R') return '龍の王手で即詰み';
  if (finalType === '+B') return '馬の王手で即詰み';
  if (finalType === 'N') return '桂馬の跳ね詰み';
  if (finalType === 'S') return '銀の王手で即詰み';
  return '即詰み';
}

/** Fast 1-move checkmate finder (all legal moves that check and leave enemy with 0 legal replies). */
export function findMateIn1(state, legalMoves = null) {
  const enemy = opp(state.turn);
  const enemyKingSq = findKing(state.board, enemy);
  if (enemyKingSq < 0) return [];
  const moves = legalMoves || generateLegalMoves(state);
  const mates = [];

  for (const m of moves) {
    const next = applyMove(state, m);
    if (!isInCheck(next, enemy)) continue;
    const replies = generateLegalMoves(next);
    if (replies.length === 0) {
      mates.push({
        move: m,
        usi: m.usi,
        kif: moveToKif(state, m, null),
        motif: classifyMateMotif(state, m),
      });
    }
  }
  return mates;
}

/** Detect enemy 1-move mate threat (詰めろ) if the player were to pass. */
function detectMateThreatAgainstOwnKing(state, playerSide) {
  if (isInCheck(state, playerSide)) return { kingInMateThreat: false, enemyMateMoves: [] };
  const enemy = opp(playerSide);
  const ownKingSq = findKing(state.board, playerSide);
  if (ownKingSq < 0) return { kingInMateThreat: false, enemyMateMoves: [] };

  // Quick proximity gate: if enemy has no pieces in hand and no piece near own king, still allow sliding checkmates
  const passState = { ...state, turn: enemy };
  if (isInCheck(passState, enemy)) return { kingInMateThreat: false, enemyMateMoves: [] };

  const enemyLegal = generateLegalMoves(passState);
  const enemyMateMoves = [];
  for (const m of enemyLegal) {
    const next = applyMove(passState, m);
    if (!isInCheck(next, playerSide)) continue;
    if (generateLegalMoves(next).length === 0) {
      enemyMateMoves.push({ move: m, usi: m.usi, kif: moveToKif(passState, m, null) });
      if (enemyMateMoves.length >= 2) break; // knowing at least one mate threat exists is enough
    }
  }
  return { kingInMateThreat: enemyMateMoves.length > 0, enemyMateMoves };
}

/** Count safe escape squares immediately adjacent to a king. */
function countKingEscapeSquares(board, kingColor) {
  const ksq = findKing(board, kingColor);
  if (ksq < 0) return 0;
  const attacker = opp(kingColor);
  const [kr, kc] = sqToRC(ksq);
  let escapes = 0;
  for (const [dr, dc] of KING_STEPS) {
    const nr = kr + dr, nc = kc + dc;
    if (nr < 0 || nr >= 9 || nc < 0 || nc >= 9) continue;
    const nsq = nr * 9 + nc;
    const occ = board[nsq];
    if (occ && occ.color === kingColor) continue;
    // Check if square is attacked by opponent
    const savedK = board[ksq];
    board[ksq] = null;
    const attacked = countAttackers(board, nsq, attacker) > 0;
    board[ksq] = savedK;
    if (!attacked) escapes++;
  }
  return escapes;
}

/** Detect hanging friendly pieces & free/winning captures available right now. */
export function detectHangingPieces(state, playerSide = state.turn, legalMoves = null) {
  const enemy = opp(playerSide);
  const board = state.board;
  const myHanging = [];

  for (let sq = 0; sq < 81; sq++) {
    const p = board[sq];
    if (!p || p.color !== playerSide || p.type === 'K') continue;
    const enAtks = getAttackersList(board, sq, enemy);
    if (enAtks.length === 0) continue;
    const myDefs = getAttackersList(board, sq, playerSide);
    const myVal = PIECE_VALUES[p.type] || 100;
    const cheapestAtk = enAtks[0];

    // Undefended piece attacked by enemy (タダで取られそう)
    if (myDefs.length === 0) {
      // Skip minor edge-pawn tension unless worth >= 100 and not defended; still track with value
      myHanging.push({
        sq,
        type: p.type,
        name: PIECE_KANJI_KIF[p.type],
        sqJa: sqToJapanese(sq),
        val: myVal,
        netLoss: myVal,
        attackerType: cheapestAtk.type,
        attackerName: PIECE_KANJI_KIF[cheapestAtk.type],
        undefended: true,
      });
    } else if (cheapestAtk.val + 140 < myVal) {
      // Attacked by significantly cheaper piece (e.g. Pawn attacking Silver/Gold/Bishop/Rook)
      myHanging.push({
        sq,
        type: p.type,
        name: PIECE_KANJI_KIF[p.type],
        sqJa: sqToJapanese(sq),
        val: myVal,
        netLoss: myVal - cheapestAtk.val,
        attackerType: cheapestAtk.type,
        attackerName: PIECE_KANJI_KIF[cheapestAtk.type],
        undefended: false,
      });
    } else if (enAtks.length > myDefs.length && myVal >= 340 && cheapestAtk.val <= myVal + 100) {
      // Outnumbered piece
      myHanging.push({
        sq,
        type: p.type,
        name: PIECE_KANJI_KIF[p.type],
        sqJa: sqToJapanese(sq),
        val: myVal,
        netLoss: Math.round(myVal * 0.7),
        attackerType: cheapestAtk.type,
        attackerName: PIECE_KANJI_KIF[cheapestAtk.type],
        undefended: false,
      });
    }
  }
  myHanging.sort((a, b) => b.netLoss - a.netLoss || b.val - a.val);

  const freeCaptures = [];
  if (state.turn === playerSide) {
    const moves = legalMoves || generateLegalMoves(state);
    const seenDest = new Map();
    for (const m of moves) {
      if (!m.capture) continue;
      const capVal = PIECE_VALUES[m.capture] || 100;
      const moverVal = PIECE_VALUES[m.promote ? promoteType(m.piece) : m.piece] || 100;
      const next = applyMove(state, m);
      const recap = getAttackersList(next.board, m.to, enemy);
      const isFree = recap.length === 0;
      const gain = isFree ? capVal + (m.promote ? 120 : 0) : (capVal - moverVal);
      if (isFree || gain >= 160) {
        const prev = seenDest.get(m.to);
        if (!prev || gain > prev.gain) {
          seenDest.set(m.to, {
            move: m,
            usi: m.usi,
            kif: moveToKif(state, m, null),
            sq: m.to,
            sqJa: sqToJapanese(m.to),
            targetType: m.capture,
            targetName: PIECE_KANJI_KIF[m.capture],
            gain,
            isFree,
          });
        }
      }
    }
    freeCaptures.push(...seenDest.values());
    freeCaptures.sort((a, b) => (b.isFree ? 1 : 0) - (a.isFree ? 1 : 0) || b.gain - a.gain);
  }

  const enemyHanging = freeCaptures.filter((c) => c.isFree);
  return { myHanging, freeCaptures, enemyHanging };
}

/** Detect Royal Forks (王手飛車取り / 王手金取り etc.) and Double Attacks (両取り). */
export function detectRoyalForksAndForks(state, legalMoves = null) {
  const color = state.turn;
  const enemy = opp(color);
  const moves = legalMoves || generateLegalMoves(state);
  const royalForks = [];
  const forks = [];

  for (const m of moves) {
    const finalType = m.promote ? promoteType(m.piece) : m.piece;
    // Focus on pieces capable of real multi-target forks (skip plain P/L unless promoted)
    if (finalType === 'P' || finalType === 'L' || finalType === 'K') continue;
    const moverVal = PIECE_VALUES[finalType] || 380;

    const next = applyMove(state, m);
    const attackedSqs = getPieceAttacks(next.board, m.to);
    let checksKing = false;
    const highTargets = [];

    for (const asq of attackedSqs) {
      const target = next.board[asq];
      if (!target || target.color !== enemy) continue;
      if (target.type === 'K') {
        checksKing = true;
      } else {
        const tVal = PIECE_VALUES[target.type] || 100;
        if (tVal >= 340) {
          const tDef = countAttackers(next.board, asq, enemy);
          // Worth targeting if undefended, or strictly more valuable than forker, or >= Gold/Silver/Major
          if (tDef === 0 || tVal >= 540 || tVal > moverVal) {
            highTargets.push({ sq: asq, type: target.type, name: PIECE_KANJI_KIF[target.type], val: tVal, undefended: tDef === 0 });
          }
        }
      }
    }

    if (checksKing && highTargets.length >= 1) {
      highTargets.sort((a, b) => b.val - a.val);
      const topTarget = highTargets[0];
      // Verify via legal replies that opponent cannot simply capture the forking piece cheaply
      const replies = generateLegalMoves(next);
      const myDefs = getAttackersList(next.board, m.to, color);
      const legalCaptures = replies.filter((r) => r.to === m.to);
      const canEnemyTakeCheaply = legalCaptures.some((r) => {
        if (r.piece === 'K') return true; // If K can legally capture m.to, it was undefended!
        const capperVal = PIECE_VALUES[r.piece] || 100;
        return myDefs.length === 0 || capperVal <= moverVal + 120;
      });
      if (!canEnemyTakeCheaply) {
        const label = (topTarget.type === 'R' || topTarget.type === '+R') ? '王手飛車取り'
          : (topTarget.type === 'B' || topTarget.type === '+B') ? '王手角取り'
            : topTarget.type === 'G' ? '王手金取り'
              : topTarget.type === 'S' ? '王手銀取り' : `王手${topTarget.name}取り`;
        const entry = {
          move: m,
          usi: m.usi,
          kif: moveToKif(state, m, null),
          isRoyal: true,
          label,
          targets: highTargets,
          topTarget,
          score: 1000 + topTarget.val,
        };
        royalForks.push(entry);
        forks.push(entry);
        continue;
      }
    }

    // Standard non-royal fork (e.g., 桂馬のフンドシ attacking two pieces worth >= 540 or undefended >= 340)
    if (highTargets.length >= 2) {
      highTargets.sort((a, b) => b.val - a.val);
      const enAtks = getAttackersList(next.board, m.to, enemy);
      const myDefs = getAttackersList(next.board, m.to, color);
      const safeFork = enAtks.length === 0 || (myDefs.length > 0 && enAtks[0].val >= moverVal);
      if (safeFork && (highTargets[0].val >= 540 && highTargets[1].val >= 380)) {
        const label = finalType === 'N' ? '桂馬の両取り' : `${PIECE_KANJI_KIF[finalType]}の両取り`;
        forks.push({
          move: m,
          usi: m.usi,
          kif: moveToKif(state, m, null),
          isRoyal: false,
          label,
          targets: highTargets.slice(0, 2),
          topTarget: highTargets[0],
          score: highTargets[0].val + highTargets[1].val,
        });
      }
    }
  }

  royalForks.sort((a, b) => b.score - a.score);
  forks.sort((a, b) => b.score - a.score);
  return { royalForks, forks };
}

/** Detect safe promotion opportunities. */
function detectPromotions(state, legalMoves) {
  const enemy = opp(state.turn);
  const promos = [];
  for (const m of legalMoves) {
    if (!m.promote) continue;
    const next = applyMove(state, m);
    const enAtks = getAttackersList(next.board, m.to, enemy);
    const myDefs = getAttackersList(next.board, m.to, state.turn);
    const promotedType = promoteType(m.piece);
    const promotedVal = PIECE_VALUES[promotedType] || 560;
    const capVal = m.capture ? (PIECE_VALUES[m.capture] || 100) : 0;
    if (enAtks.length === 0 || (myDefs.length >= enAtks.length && enAtks[0].val >= promotedVal - 200) || capVal >= promotedVal - 150) {
      promos.push({
        move: m,
        usi: m.usi,
        kif: moveToKif(state, m, null),
        promotedType,
        promotedName: PIECE_KANJI_KIF[promotedType],
        priority: (m.piece === 'R' || m.piece === 'B') ? 900 : (m.piece === 'P' ? 500 : 400),
      });
    }
  }
  promos.sort((a, b) => b.priority - a.priority);
  return promos;
}

/** Detect castle completion %, sitting king (居玉), Bishop diagonal, Rook pawn advance. */
export function detectCastles(state, playerSide = SENTE) {
  const board = state.board;
  const ksq = findKing(board, playerSide);
  const homeKingSq = relSq(5, 9, playerSide);
  const isSittingKing = ksq === homeKingSq;

  // Bishop diagonal open (7g empty or pawn at 7f for Sente)
  const bishopPawnSq = relSq(7, 7, playerSide);
  const bishopPawnP = board[bishopPawnSq];
  const bishopDiagonalOpen = !(bishopPawnP && bishopPawnP.color === playerSide && bishopPawnP.type === 'P');

  // Rook pawn advanced (2g pawn moved forward, or rook swung to files 5..8)
  const rookPawnSq = relSq(2, 7, playerSide);
  const rookPawnP = board[rookPawnSq];
  const rookHomeSq = relSq(2, 8, playerSide);
  const rookAtHome = Boolean(board[rookHomeSq] && board[rookHomeSq].color === playerSide && board[rookHomeSq].type === 'R');
  const rookPawnAdvanced = !(rookPawnP && rookPawnP.color === playerSide && rookPawnP.type === 'P') || !rookAtHome;

  // King shields (friendly G, S, +P adjacent to own king)
  let kingShields = 0;
  if (ksq >= 0) {
    const [kr, kc] = sqToRC(ksq);
    for (const [dr, dc] of KING_STEPS) {
      const nr = kr + dr, nc = kc + dc;
      if (nr < 0 || nr >= 9 || nc < 0 || nc >= 9) continue;
      const p = board[nr * 9 + nc];
      if (p && p.color === playerSide && (p.type === 'G' || p.type === 'S' || p.type === '+P')) {
        kingShields++;
      }
    }
  }

  // Evaluate canonical Japanese castles (all start at 0% on startpos!)
  // 1. 美濃囲い (Mino): K@2h (or 3h/4h), S@3h, G@5h, G@4i (counted once building started)
  let mino = 0;
  const minoKing = hasPieceAt(board, 2, 8, playerSide, 'K') ? 35
    : hasPieceAt(board, 3, 8, playerSide, 'K') ? 22
      : hasPieceAt(board, 4, 8, playerSide, 'K') ? 10 : 0;
  const minoSilver = hasPieceAt(board, 3, 8, playerSide, 'S') ? 25 : 0;
  const minoGold58 = hasPieceAt(board, 5, 8, playerSide, 'G') ? 25 : 0;
  const minoStarted = minoKing > 0 || minoSilver > 0;
  const minoGold49 = (minoStarted && (hasPieceAt(board, 4, 9, playerSide, 'G') || hasPieceAt(board, 4, 8, playerSide, 'G'))) ? 15 : 0;
  // Bonus if rook swung away from 2h while building Mino
  const minoRook = (!rookAtHome && minoStarted && minoKing < 35) ? 10 : 0;
  mino = Math.min(100, minoKing + minoSilver + minoGold58 + minoGold49 + minoRook);

  // 2. 舟囲い (Funagakoi): K@7h (or 6h/7i), G@5h, S@6h, G@6i (counted once K moves left)
  let funa = 0;
  const funaKing = hasPieceAt(board, 7, 8, playerSide, 'K') ? 35
    : hasPieceAt(board, 6, 8, playerSide, 'K') ? 18
      : hasPieceAt(board, 7, 9, playerSide, 'K') ? 22 : 0;
  const funaGold58 = hasPieceAt(board, 5, 8, playerSide, 'G') ? 25 : 0;
  const funaSilver68 = (hasPieceAt(board, 6, 8, playerSide, 'S') || hasPieceAt(board, 7, 7, playerSide, 'S')) ? 25 : 0;
  const funaGold69 = (funaKing > 0 && hasPieceAt(board, 6, 9, playerSide, 'G')) ? 15 : 0;
  funa = Math.min(100, funaKing + funaGold58 + funaSilver68 + funaGold69);

  // 3. 矢倉 (Yagura): G@7h, S@7g, G@6g, K@8h (or 7i/6i)
  let yagura = 0;
  const yagGold78 = hasPieceAt(board, 7, 8, playerSide, 'G') ? 20 : 0;
  const yagSilver77 = hasPieceAt(board, 7, 7, playerSide, 'S') ? 25 : (hasPieceAt(board, 6, 8, playerSide, 'S') ? 10 : 0);
  const yagGold67 = hasPieceAt(board, 6, 7, playerSide, 'G') ? 25 : ((yagGold78 > 0 || yagSilver77 >= 25) && hasPieceAt(board, 5, 8, playerSide, 'G') ? 10 : 0);
  const yagKing = hasPieceAt(board, 8, 8, playerSide, 'K') ? 30
    : hasPieceAt(board, 7, 9, playerSide, 'K') ? 20
      : hasPieceAt(board, 6, 9, playerSide, 'K') ? 10 : 0;
  yagura = Math.min(100, yagGold78 + yagSilver77 + yagGold67 + yagKing);

  // 4. 穴熊 (Anaguma): K@9i or 1i, L@9h or 1h, S@8h or 2h, G@7h/7i or 3h/3i
  let anaLeft = 0;
  if (hasPieceAt(board, 9, 9, playerSide, 'K')) anaLeft += 40;
  if (hasPieceAt(board, 9, 8, playerSide, 'L')) anaLeft += 20;
  if (hasPieceAt(board, 8, 8, playerSide, 'S') || hasPieceAt(board, 8, 8, playerSide, 'G')) anaLeft += 20;
  if (hasPieceAt(board, 7, 8, playerSide, 'G') || hasPieceAt(board, 7, 9, playerSide, 'G')) anaLeft += 20;

  let anaRight = 0;
  if (hasPieceAt(board, 1, 9, playerSide, 'K')) anaRight += 40;
  if (hasPieceAt(board, 1, 8, playerSide, 'L')) anaRight += 20;
  if (hasPieceAt(board, 2, 8, playerSide, 'S') || hasPieceAt(board, 2, 8, playerSide, 'G')) anaRight += 20;
  if (hasPieceAt(board, 3, 8, playerSide, 'G') || hasPieceAt(board, 3, 9, playerSide, 'G')) anaRight += 20;
  // Require King or Lance moved for Anaguma to avoid counting accidental 7h Gold alone
  const anaguma = Math.max(
    (hasPieceAt(board, 9, 9, playerSide, 'K') || hasPieceAt(board, 9, 8, playerSide, 'L')) ? anaLeft : 0,
    (hasPieceAt(board, 1, 9, playerSide, 'K') || hasPieceAt(board, 1, 8, playerSide, 'L')) ? anaRight : 0,
  );

  const castles = [
    { id: 'mino', name: '美濃囲い', pct: mino, lessonId: 'lesson-mino' },
    { id: 'funagakoi', name: '舟囲い', pct: funa, lessonId: 'lesson-funagakoi' },
    { id: 'yagura', name: '矢倉', pct: yagura, lessonId: 'lesson-yagura' },
    { id: 'anaguma', name: '穴熊', pct: anaguma, lessonId: 'lesson-funagakoi' },
  ].sort((a, b) => b.pct - a.pct);

  const bestCastle = castles[0].pct >= 25 ? castles[0] : null;
  return { castles, bestCastle, kingShields, isSittingKing, bishopDiagonalOpen, rookPawnAdvanced };
}

/** Detect rook/bishop activity (promoted dragon/horse, open file, trapped major). */
function detectMajorActivity(state, playerSide, legalMoves) {
  const board = state.board;
  const promotedMajors = [];
  const trappedMajors = [];
  let openFileRook = false;

  for (let sq = 0; sq < 81; sq++) {
    const p = board[sq];
    if (!p || p.color !== playerSide) continue;
    if (p.type === '+R' || p.type === '+B') {
      promotedMajors.push({ sq, type: p.type, name: PIECE_KANJI_KIF[p.type] });
    }
    if (p.type === 'R') {
      const c = sq % 9;
      let ownPawnOnFile = false;
      for (let r = 0; r < 9; r++) {
        const fp = board[r * 9 + c];
        if (fp && fp.color === playerSide && fp.type === 'P') { ownPawnOnFile = true; break; }
      }
      if (!ownPawnOnFile) openFileRook = true;
    }
    if ((p.type === 'R' || p.type === 'B') && state.turn === playerSide) {
      const mob = legalMoves.filter((m) => !m.drop && m.from === sq).length;
      if (mob <= 1) trappedMajors.push({ sq, type: p.type, name: PIECE_KANJI_KIF[p.type] });
    }
  }
  return { promotedMajors, trappedMajors, openFileRook };
}

// ---------------------------------------------------------------- phrase generator (Lv.1-20 / 21-60 / 61-99)

function buildTurnAdvice(ctx) {
  const {
    tier, phase, moveNum, inCheck, mateIn1, kingInMateThreat, enemyKingEscapes,
    myHanging, freeCaptures, royalForks, forks, promotions, opening, majorActivity,
  } = ctx;

  const castleChip = opening.bestCastle && opening.bestCastle.pct >= 30
    ? `${opening.bestCastle.name} ${opening.bestCastle.pct}%`
    : null;

  // Priority 1: Immediate 1-move checkmate!
  if (mateIn1.length > 0) {
    const line = tier === 'beginner'
      ? 'いま「1手詰め」があります！見つけてみよう'
      : tier === 'standard'
        ? '1手詰めの決め手があります。逃げ道を塞ぐ王手を探しましょう'
        : '即詰みあり。最短の寄せを読み切りましょう';
    return {
      kind: 'mateIn1', tone: 'gold', icon: 'spark', badge: '1手詰め',
      castleChip, line,
      detail: tier === 'beginner'
        ? '王手をかけて相手の玉がどこにも逃げられない手を探しましょう。迷ったら「段階ヒント」をどうぞ。'
        : '相手の玉の退路を確認し、持ち駒や盤上の駒で王手をかけると即座に勝負が決まります。',
      priority: 100,
    };
  }

  // Priority 2: Currently in check
  if (inCheck) {
    return {
      kind: 'inCheck', tone: 'vermilion', icon: 'alert', badge: '王手',
      castleChip,
      line: tier === 'beginner'
        ? '王手をかけられています！玉を守りましょう'
        : '王手がかかっています。最善の受けを選びましょう',
      detail: '玉を逃げる・王手した駒を取る・間に駒を打つ、の3つから安全な手を選びます。',
      priority: 95,
    };
  }

  // Priority 3: Own king in 1-move mate threat (詰めろ!)
  if (kingInMateThreat) {
    return {
      kind: 'tsumero', tone: 'vermilion', icon: 'alert', badge: '詰めろ警告',
      castleChip,
      line: tier === 'beginner'
        ? '危険！次に詰まされる恐れがあります。玉を守ろう'
        : tier === 'standard'
          ? '自玉に詰めろがかかっています。受けか逆転の王手が必要です'
          : '自玉詰めろ。受けの要所か王手ラッシュの見極めどころ',
      detail: 'このまま攻め合うと次の相手の1手で詰まされます。玉の逃げ道を広げるか、狙われている急所を受けましょう。',
      priority: 90,
    };
  }

  // Priority 4: Royal Fork opportunity (王手飛車取り等)
  if (royalForks.length > 0) {
    const rf = royalForks[0];
    return {
      kind: 'royalFork', tone: 'gold', icon: 'target', badge: rf.label,
      castleChip,
      line: tier === 'beginner'
        ? `必殺チャンス！「${rf.label}」が狙えます`
        : tier === 'standard'
          ? `${rf.label}の筋があります。急所を見逃さずに`
          : `${rf.label}あり。一気に優勢を築ける局面です`,
      detail: '王手をかけながら相手の重要な駒を同時に狙う強力な手筋が盤面に隠れています。',
      priority: 85,
    };
  }

  // Priority 5: Significant hanging piece of ours (value >= 340)
  const majorHang = myHanging.find((h) => h.netLoss >= 340);
  if (majorHang) {
    return {
      kind: 'myHanging', tone: 'vermilion', icon: 'alert', badge: '浮き駒注意',
      castleChip,
      line: tier === 'beginner'
        ? `${majorHang.sqJa}の「${majorHang.name}」がタダで取られそうです`
        : tier === 'standard'
          ? `${majorHang.sqJa}の${majorHang.name}に当たり（${majorHang.attackerName}の狙い）`
          : `${majorHang.sqJa}${majorHang.name}が浮き駒。逃げるか反撃の手抜きか判断`,
      detail: majorHang.undefended
        ? `味方の紐がついていません。${majorHang.name}を安全なマスへ逃がすか、別の駒で支えましょう。`
        : `相手の${majorHang.attackerName}に狙われて駒損の恐れがあります。`,
      priority: 80,
    };
  }

  // Priority 6: Free capture of enemy piece!
  const topCap = freeCaptures.find((c) => c.isFree && c.gain >= 100) || freeCaptures.find((c) => c.gain >= 220);
  if (topCap && (topCap.gain >= 300 || phase !== 'opening')) {
    return {
      kind: 'freeCapture', tone: 'green', icon: 'target', badge: topCap.isFree ? 'タダ取り' : '駒得チャンス',
      castleChip,
      line: tier === 'beginner'
        ? `相手の${topCap.sqJa}「${topCap.targetName}」が${topCap.isFree ? 'タダで' : 'お得に'}取れます！`
        : tier === 'standard'
          ? `${topCap.sqJa}の${topCap.targetName}を${topCap.isFree ? 'タダ取り' : '駒得で捕獲'}できる好機`
          : `${topCap.sqJa}${topCap.targetName}にタダ取りの筋。手厚く駒得を回収`,
      detail: topCap.isFree
        ? '相手の駒に守り（紐）がついていません。反撃に気をつけつつ確実にいただきましょう。'
        : '取り合いになってもこちらが駒得になる有利な交換です。',
      priority: 75,
    };
  }

  // Priority 7: Standard Fork (両取り)
  if (forks.length > 0) {
    const fk = forks[0];
    return {
      kind: 'fork', tone: 'gold', icon: 'target', badge: fk.label,
      castleChip,
      line: tier === 'beginner'
        ? `2つの駒を同時に狙う「${fk.label}」のチャンスです`
        : `${fk.label}の好手筋が見えています`,
      detail: '相手の大切な駒を2枚同時に狙うと、片方を確実に取ることができます。',
      priority: 70,
    };
  }

  // Priority 8: Endgame king pressure / escape count
  if (phase === 'endgame') {
    const tight = enemyKingEscapes <= 2;
    return {
      kind: 'endgame', tone: tight ? 'gold' : 'indigo', icon: 'target', badge: tight ? '寄せの好機' : '終盤戦',
      castleChip,
      line: tight
        ? (tier === 'beginner'
          ? `相手玉の逃げ道はあと${enemyKingEscapes}マス！一気に寄せよう`
          : `相手玉の退路は${enemyKingEscapes}マス。詰めろや縛りを狙う終盤です`)
        : (tier === 'beginner'
          ? '終盤です！相手の玉を端に追い詰めていきましょう'
          : '終盤戦。速度計算と玉の安全度を意識して指しましょう'),
      detail: tight
        ? '玉の逃げ道を塞ぐ「縛り」や、持ち駒の金銀を近くに打つ寄せが効果的です。'
        : '大駒の利きを相手玉に向けつつ、自玉が詰まされないよう注意しましょう。',
      priority: 65,
    };
  }

  // Priority 9: Opening guidance (moves 1..24)
  if (phase === 'opening') {
    if (moveNum === 0) {
      return {
        kind: 'openingStart', tone: 'indigo', icon: 'shield', badge: '序盤',
        castleChip,
        line: tier === 'beginner'
          ? 'まずは角道（７六歩）か飛車先（２六歩）を開けよう'
          : tier === 'standard'
            ? '初手。居飛車なら▲２六歩、角道を開けるなら▲７六歩が基本'
            : '開局。作戦に合わせて主導権を握る一手を選びましょう',
        detail: '将棋の序盤は「大駒の道を開ける → 玉を囲う → 攻めの形を作る」の3ステップが王道です。',
        priority: 60,
      };
    }

    if (!opening.bishopDiagonalOpen && moveNum <= 6) {
      return {
        kind: 'openingBishop', tone: 'indigo', icon: 'target', badge: '序盤・角道',
        castleChip,
        line: tier === 'beginner'
          ? '角の通り道（７六歩）を開けると攻撃の幅が広がります'
          : '角道を開けて大駒の働きを高めましょう',
        detail: '角はナナメに遠くまで効く大駒です。早めに道を通しておくと攻守に活躍します。',
        priority: 58,
      };
    }

    if (opening.isSittingKing && moveNum >= 6) {
      return {
        kind: 'sittingKing', tone: 'gold', icon: 'shield', badge: '居玉注意',
        castleChip,
        line: tier === 'beginner'
          ? '玉が中央のままです。右か左へ囲い始めましょう'
          : tier === 'standard'
            ? '居玉は危険です。美濃や舟囲いなど玉を囲い始めましょう'
            : '居玉のまま中盤に入ると危険。早めに玉の移動を検討',
        detail: '中央（5九）は相手の飛車や角の標的になりやすい場所です。玉を端寄りに移し金銀で囲いましょう。',
        priority: 56,
      };
    }

    if (opening.bestCastle && opening.bestCastle.pct >= 30 && opening.bestCastle.pct < 100) {
      const c = opening.bestCastle;
      return {
        kind: 'castleProgress', tone: 'indigo', icon: 'shield', badge: `${c.name} ${c.pct}%`,
        castleChip: null,
        line: tier === 'beginner'
          ? `${c.name}が${c.pct}%完成！あともう少し玉を固めよう`
          : tier === 'standard'
            ? `${c.name} ${c.pct}% — 残りの金銀を寄せて囲いを完成へ`
            : `${c.name} ${c.pct}% — 囲いの完成と仕掛けるタイミングを比較`,
        detail: `現在、玉の周囲の守り駒は${opening.kingShields}枚です。しっかり囲ってから戦うと逆転されにくくなります。`,
        priority: 54,
      };
    }

    if (opening.bestCastle && opening.bestCastle.pct === 100) {
      const c = opening.bestCastle;
      return {
        kind: 'castleDone', tone: 'green', icon: 'shield', badge: `${c.name} 完成`,
        castleChip: null,
        line: tier === 'beginner'
          ? `${c.name}が完成しました！ここからは攻めの形を作ろう`
          : `${c.name}完成。飛車・角・銀を協力させて仕掛けを狙いましょう`,
        detail: '玉が安全になったので、飛車先の突破や銀の繰り出しで主導権を握りましょう。',
        priority: 52,
      };
    }

    if (!opening.rookPawnAdvanced && moveNum <= 10) {
      return {
        kind: 'openingRook', tone: 'indigo', icon: 'target', badge: '序盤・攻め準備',
        castleChip,
        line: tier === 'beginner'
          ? '飛車の前の歩を伸ばすか、飛車を振って作戦を決めよう'
          : '飛車先の歩を伸ばして攻めの拠点を作りましょう',
        detail: '居飛車なら2筋の歩を伸ばし、振り飛車なら飛車を左へ振って美濃囲いを目指します。',
        priority: 50,
      };
    }
  }

  // Priority 10: Promotion chance in middlegame
  if (promotions.length > 0) {
    const pr = promotions[0];
    return {
      kind: 'promotion', tone: 'gold', icon: 'spark', badge: '成り込み好機',
      castleChip,
      line: tier === 'beginner'
        ? `敵陣へ「${pr.promotedName}」に成れるチャンスがあります！`
        : `${pr.promotedName}を作る成り込みの筋が有力です`,
      detail: '敵陣3段目に入ると駒がパワーアップします。特に龍・馬・と金は終盤まで大活躍します。',
      priority: 45,
    };
  }

  // Priority 11: Trapped major piece or rook/bishop activity
  if (majorActivity.trappedMajors.length > 0) {
    const tm = majorActivity.trappedMajors[0];
    return {
      kind: 'trappedMajor', tone: 'gold', icon: 'alert', badge: '大駒の活用',
      castleChip,
      line: `${tm.name}の動きが狭くなっています。道を開けて活躍させよう`,
      detail: '飛車や角が動けないままだと戦力不足になりやすいです。歩を突いて利きを通しましょう。',
      priority: 40,
    };
  }

  if (majorActivity.promotedMajors.length > 0) {
    const pm = majorActivity.promotedMajors[0];
    return {
      kind: 'activeMajor', tone: 'green', icon: 'target', badge: '中盤・攻勢',
      castleChip,
      line: tier === 'beginner'
        ? `頼もしい「${pm.name}」を中心に攻めをつなげよう`
        : `${pm.name}の利きを活かして相手の陣形を崩しましょう`,
      detail: '大駒が成れているのは大きな強みです。周りの金銀や持ち駒と協力させて攻めましょう。',
      priority: 35,
    };
  }

  // Default calm strategic guidance
  return {
    kind: 'general', tone: 'muted', icon: 'shield', badge: phase === 'opening' ? '序盤' : '中盤',
    castleChip,
    line: tier === 'beginner'
      ? '玉を守りながら、飛車・角・銀を前へ進めてみよう'
      : tier === 'standard'
        ? (majorActivity.openFileRook ? '飛車の縦筋が通っています。歩や銀を協力させて突破を狙おう' : '駒の連結を意識して、一番働きの低い駒を活用しましょう')
        : '大駒のさばきと玉形のバランスを見極めて一手を組みましょう',
    detail: '迷ったときは「段階ヒント」で3ステップの考え方を確認できます。',
    priority: 10,
  };
}

// ---------------------------------------------------------------- main fast board analyzer (<10ms)

export function analyzeBoardForCoach(state, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const playerSide = opts.playerSide || state.turn;
  const level = opts.level || 1;
  const tier = getLevelTier(level);
  const moveNum = opts.plyCount != null ? opts.plyCount : Math.max(0, (state.ply || 1) - 1);
  const legalMoves = opts.legalMoves || (state.turn === playerSide ? generateLegalMoves(state) : []);

  const inCheck = isInCheck(state, playerSide);
  const mateIn1 = state.turn === playerSide ? findMateIn1(state, legalMoves) : [];
  const { kingInMateThreat, enemyMateMoves } = detectMateThreatAgainstOwnKing(state, playerSide);
  const { myHanging, freeCaptures, enemyHanging } = detectHangingPieces(state, playerSide, legalMoves);
  const { royalForks, forks } = state.turn === playerSide ? detectRoyalForksAndForks(state, legalMoves) : { royalForks: [], forks: [] };
  const promotions = state.turn === playerSide ? detectPromotions(state, legalMoves) : [];
  const opening = detectCastles(state, playerSide);
  const majorActivity = detectMajorActivity(state, playerSide, legalMoves);
  const enemyKingEscapes = countKingEscapeSquares(state.board, opp(playerSide));

  // Count non-king pieces on board & promotions to determine true game phase
  let boardPieces = 0;
  let promotedCount = 0;
  for (let sq = 0; sq < 81; sq++) {
    const p = state.board[sq];
    if (p && p.type !== 'K') {
      boardPieces++;
      if (p.type.startsWith('+')) promotedCount++;
    }
  }
  let handTotal = 0;
  for (const t of HAND_ORDER) handTotal += (state.hands.b[t] || 0) + (state.hands.w[t] || 0);

  let phase = 'middlegame';
  if (mateIn1.length > 0 || kingInMateThreat || boardPieces <= 20 || moveNum >= 65 || (enemyKingEscapes <= 2 && handTotal >= 4)) {
    phase = 'endgame';
  } else if (moveNum < 24 && promotedCount === 0 && handTotal <= 3) {
    phase = 'opening';
  }

  const advice = buildTurnAdvice({
    tier, phase, moveNum, inCheck, mateIn1, kingInMateThreat, enemyKingEscapes,
    myHanging, freeCaptures, royalForks, forks, promotions, opening, majorActivity,
  });

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    phase,
    levelTier: tier,
    moveNum,
    inCheck,
    mateIn1,
    kingInMateThreat,
    enemyMateMoves,
    enemyKingEscapes,
    myHanging,
    freeCaptures,
    enemyHanging,
    royalForks,
    forks,
    promotions,
    opening,
    majorActivity,
    advice,
    nnueEnriched: false,
    elapsedMs: Number((t1 - t0).toFixed(2)),
  };
}

/** Merge asynchronous NNUE top-line evaluation without spoiling the move! */
export function mergeNnueIntoCoach(analysis, nnueRes, state, opts = {}) {
  if (!analysis || !nnueRes || !nnueRes.lines?.length) return analysis;
  const playerSide = opts.playerSide || state.turn;
  const tier = analysis.levelTier || getLevelTier(opts.level || 1);
  const top = nnueRes.lines[0];
  // side-to-move mateIn (positive means player to move forces mate!)
  const sideMate = top.mateIn ?? (nnueRes.mateIn != null ? (playerSide === SENTE ? nnueRes.mateIn : -nnueRes.mateIn) : null);

  let advice = { ...analysis.advice };
  if (sideMate != null && sideMate > 0 && analysis.mateIn1.length === 0 && sideMate <= 9) {
    const plies = Math.max(3, sideMate * 2 - 1);
    advice = {
      ...advice,
      kind: 'nnueMate',
      tone: 'gold',
      icon: 'spark',
      badge: `${plies}手詰め筋`,
      line: tier === 'beginner'
        ? `相手玉に詰め筋（${plies}手以内）があります！王手を続けてみよう`
        : `${plies}手以内の詰み筋あり。王手で一気に寄せ切れます`,
      detail: 'NNUE解析が強制詰みを発見しました。ヒントを使うと段階的に手がかりを確認できます。',
      priority: 98,
    };
  } else if (sideMate != null && sideMate < 0 && !analysis.kingInMateThreat && !analysis.inCheck) {
    advice = {
      ...advice,
      kind: 'nnueMateThreat',
      tone: 'vermilion',
      icon: 'alert',
      badge: '自玉危険',
      line: tier === 'beginner'
        ? '自玉が危ない局面です。玉の守りを最優先で考えよう'
        : '自玉に詰み筋あり。最善の受けか先手を取る一手が必要です',
      detail: '相手から厳しい寄せが迫っています。玉の逃げ道や合駒の余地を確認しましょう。',
      priority: 92,
    };
  }

  return {
    ...analysis,
    advice,
    nnueEnriched: true,
    nnueTop: top,
  };
}

// ---------------------------------------------------------------- 3-Stage Socratic Hint Engine

function describeMoveDirection(state, move) {
  const next = applyMove(state, move);
  const enemy = opp(state.turn);
  const givesCheck = isInCheck(next, enemy);
  const isMate = givesCheck && generateLegalMoves(next).length === 0;
  const cap = move.capture ? PIECE_KANJI_KIF[move.capture] : null;
  const pieceName = PIECE_KANJI_KIF[move.piece];

  if (isMate) {
    return {
      badge: '1手詰め',
      stage1: '「1手詰め」が隠れています。相手玉の逃げ道を塞ぐ王手を探してみよう',
      stage1Detail: move.drop ? 'ヒント：持ち駒を使った王手が決め手になります。' : 'ヒント：盤上の駒を動かす王手が決め手になります。',
      stage2Detail: `${classifyMateMotif(state, move)}になるマスを探してみましょう。`,
      stage3Reason: classifyMateMotif(state, move),
    };
  }
  if (givesCheck) {
    return {
      badge: '王手の好手',
      stage1: '厳しい「王手」の筋が隠れています。相手玉の近くをよく見よう',
      stage1Detail: move.drop ? 'ヒント：持ち駒から王手をかける手が有力です。' : 'ヒント：盤上の駒で王手をかける手が有力です。',
      stage2Detail: '相手玉に王手がかかるマスを狙ってみましょう。',
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  if (cap) {
    const recap = countAttackers(next.board, move.to, enemy);
    const free = recap === 0;
    return {
      badge: free ? 'タダ取り' : '駒得の狙い',
      stage1: free ? '相手の駒を「タダ取り」できる手が隠れています' : '有利に駒を取れるチャンスが隠れています',
      stage1Detail: `ヒント：相手の${cap}の守りが薄くなっています。`,
      stage2Detail: `相手の「${cap}」を取るマスに注目してみましょう。`,
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  if (move.promote) {
    return {
      badge: '成り込み',
      stage1: '敵陣へ「成り込む」パワーアップの好機が隠れています',
      stage1Detail: 'ヒント：上3段（敵陣）へ踏み込める駒を探してみましょう。',
      stage2Detail: `${pieceName}を敵陣へ進めて成る手が強力です。`,
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  if (move.piece === 'K') {
    return {
      badge: '玉の囲い',
      stage1: '玉を安全な位置へ移す「囲い」の手が最有力です',
      stage1Detail: 'ヒント：攻める前に玉の安全度を高めましょう。',
      stage2Detail: '玉をさらに安全なマスへ避難させましょう。',
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  if (move.piece === 'P' && (state.ply || 1) <= 16) {
    return {
      badge: '序盤の基本',
      stage1: '飛車先や角道など、攻めの準備を整える歩の手に注目',
      stage1Detail: 'ヒント：大駒の通り道を開く歩を探してみましょう。',
      stage2Detail: '大駒の働きを良くする歩の突き出しです。',
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  if (move.drop) {
    return {
      badge: '持ち駒の好打',
      stage1: '持ち駒を急所に打ち込む好手が隠れています',
      stage1Detail: 'ヒント：盤上の空きマスに持ち駒を打つ手を探してみましょう。',
      stage2Detail: '相手の弱点や味方の支えになるマスへ打ち込みましょう。',
      stage3Reason: describeMoveTactics(state, move),
    };
  }
  return {
    badge: '最善の筋',
    stage1: '駒の働きを一気に高める好手が隠れています',
    stage1Detail: 'ヒント：攻めと守りのバランスが最も良くなる駒を探してみましょう。',
    stage2Detail: `${pieceName}の利きが最大になるマスを考えてみましょう。`,
    stage3Reason: describeMoveTactics(state, move),
  };
}

/**
 * Build progressive 3-stage Socratic teaching hint.
 * Stage 1: Tactical badge & directional awareness (no piece/square revealed)
 * Stage 2: Highlight ONLY the source piece (board sq or hand type) with gold pulse ring
 * Stage 3: Full numbered MultiPV arrows + crisp Japanese strategic reason
 */
export function buildProgressiveHint(state, lines = [], analysis = null, stage = 1, level = 1) {
  const legal = generateLegalMoves(state);
  let topLine = lines[0] || null;
  let topMove = topLine ? legal.find((m) => m.usi === topLine.usi) : null;

  // Fallback to fast tactical scan if NNUE lines not yet available
  if (!topMove) {
    const fast = analysis || analyzeBoardForCoach(state, { level, legalMoves: legal });
    if (fast.mateIn1[0]) topMove = fast.mateIn1[0].move;
    else if (fast.royalForks[0]) topMove = fast.royalForks[0].move;
    else if (fast.freeCaptures[0]) topMove = fast.freeCaptures[0].move;
    else topMove = legal[0] || null;
    if (topMove) {
      topLine = {
        usi: topMove.usi,
        kif: moveToKif(state, topMove, null),
        reason: describeMoveTactics(state, topMove),
        scoreCp: 0,
        mateIn: fast.mateIn1[0] ? 1 : null,
      };
    }
  }
  if (!topMove || !topLine) return null;

  const dir = describeMoveDirection(state, topMove);
  const pieceName = PIECE_KANJI_KIF[topMove.piece];

  // Override Stage 1 badge/wording if royal fork was spotted on topMove
  const isRoyalFork = analysis?.royalForks?.some((rf) => rf.usi === topMove.usi);
  const badge = isRoyalFork ? analysis.royalForks[0].label : dir.badge;
  const s1Line = isRoyalFork ? `「${badge}」の必殺手筋が隠れています！` : dir.stage1;
  const s3Reason = isRoyalFork ? `${badge}の必殺手筋！` : (topLine.reason || dir.stage3Reason);

  if (stage === 1) {
    return {
      stage: 1,
      badge: `ヒント 1/3・${badge}`,
      line: s1Line,
      detail: dir.stage1Detail,
      highlightSq: -1,
      highlightHand: null,
      showArrows: false,
      showCandidates: false,
      topMove: { ...topLine, reason: s3Reason },
    };
  }

  if (stage === 2) {
    return {
      stage: 2,
      badge: `ヒント 2/3・${pieceName}`,
      line: topMove.drop
        ? `光っている持ち駒の「${pieceName}」を打ってみよう`
        : `光っている「${pieceName}」を動かしてみよう`,
      detail: dir.stage2Detail,
      highlightSq: topMove.drop ? -1 : topMove.from,
      highlightHand: topMove.drop || null,
      showArrows: false,
      showCandidates: false,
      topMove: { ...topLine, reason: s3Reason },
    };
  }

  // Stage 3: Full MultiPV arrows + crisp reason
  return {
    stage: 3,
    badge: `正解 3/3・${badge}`,
    line: `<strong>${topLine.kif}</strong> — ${s3Reason}`,
    detail: '盤面の番号付き矢印か下の候補を押すと、そのまま指せます。',
    highlightSq: -1,
    highlightHand: null,
    showArrows: true,
    showCandidates: true,
    topMove: { ...topLine, reason: s3Reason },
  };
}

// ---------------------------------------------------------------- Pre-Move Piece Selection Micro-Tip

const SAFETY_RANK = { mate: 6, capture: 5, trade: 4, safe: 3, caution: 2, danger: 1 };

/**
 * Classify every legal target square for a selected piece/hand & return a calm 1-line micro-tip.
 */
export function inspectSelectedPieceMoves(state, legalMovesForPiece, opts = {}) {
  const { showDanger = true, coachOn = true } = opts;
  const enemy = opp(state.turn);
  const targetClasses = new Map();

  let bestMate = null;
  let bestCapture = null;
  let worstDanger = null;
  let hasSafePromo = false;

  for (const m of legalMovesForPiece) {
    const next = applyMove(state, m);
    const givesCheck = isInCheck(next, enemy);
    const isMate = givesCheck && generateLegalMoves(next).length === 0;
    const enAtks = getAttackersList(next.board, m.to, enemy);
    const myDefs = getAttackersList(next.board, m.to, state.turn);
    const myVal = PIECE_VALUES[m.promote ? promoteType(m.piece) : m.piece] || 100;
    const capVal = m.capture ? (PIECE_VALUES[m.capture] || 100) : 0;

    let cls = 'safe';
    if (coachOn && isMate) {
      cls = 'mate';
      if (!bestMate) bestMate = m;
    } else if (coachOn && m.capture && (enAtks.length === 0 || capVal >= myVal + 180)) {
      cls = 'capture';
      if (!bestCapture || capVal > (PIECE_VALUES[bestCapture.capture] || 0)) bestCapture = m;
    } else if (showDanger && enAtks.length > 0) {
      if (capVal >= myVal) cls = 'trade';
      else if (myDefs.length === 0 || (myVal >= 540 && enAtks.length > myDefs.length) || enAtks[0].val + 140 < myVal) {
        cls = 'danger';
        if (!worstDanger) worstDanger = { move: m, attacker: enAtks[0] };
      } else {
        cls = 'caution';
      }
    }

    if (m.promote && cls !== 'danger') hasSafePromo = true;

    const prev = targetClasses.get(m.to);
    if (!prev || SAFETY_RANK[cls] > SAFETY_RANK[prev]) {
      targetClasses.set(m.to, cls);
    }
  }

  let tip = null;
  if (coachOn) {
    if (bestMate) {
      tip = {
        tone: 'gold', icon: 'spark', badge: '詰みチャンス',
        line: '金色のマスは王手・即詰みの決め手です！',
        detail: `${sqToJapanese(bestMate.to)}へ動かせば相手の玉は逃げられません。`,
      };
    } else if (bestCapture) {
      const capName = PIECE_KANJI_KIF[bestCapture.capture];
      tip = {
        tone: 'green', icon: 'target', badge: 'タダ取り',
        line: `緑のマスで相手の「${capName}」をお得に取れます`,
        detail: '反撃がないか確認して、確実に駒得をいただきましょう。',
      };
    } else if (worstDanger && showDanger) {
      const atkName = PIECE_KANJI_KIF[worstDanger.attacker.type];
      tip = {
        tone: 'vermilion', icon: 'alert', badge: '危険マス',
        line: `赤いマスは相手の「${atkName}」にタダで取られます`,
        detail: '別の安全なマスを選ぶか、先に味方の駒で支えてから進みましょう。',
      };
    } else if (hasSafePromo) {
      tip = {
        tone: 'gold', icon: 'spark', badge: '成りチャンス',
        line: '敵陣に入ると成ってパワーアップできます',
        detail: '成れるときは特別な理由がない限り「成る」のが基本です。',
      };
    }
  }

  return { targetClasses, tip };
}

// ---------------------------------------------------------------- Instant Move Grading & Mistake Classifier

export function classifyPlayerMoveMistake(stateBefore, movePlayed, preAnalysis, gradeInfo = {}) {
  const { grade = 'good', cpDrop = 0, bestUsi = null, bestKif = '', bestReason = '' } = gradeInfo;
  const phase = preAnalysis?.phase || 'middlegame';
  const score = GRADE_SCORE[grade] ?? 80;
  const isError = ['inaccuracy', 'mistake', 'blunder'].includes(grade) || cpDrop >= 150;
  const enemy = opp(stateBefore.turn);

  let mistakeType = null;
  let whyLine = '';

  const after = applyMove(stateBefore, movePlayed);
  const movedFinalType = movePlayed.promote ? promoteType(movePlayed.piece) : movePlayed.piece;
  const movedVal = PIECE_VALUES[movedFinalType] || 100;
  const enAtksDest = getAttackersList(after.board, movePlayed.to, enemy);
  const myDefsDest = getAttackersList(after.board, movePlayed.to, stateBefore.turn);
  const capVal = movePlayed.capture ? (PIECE_VALUES[movePlayed.capture] || 100) : 0;

  if (preAnalysis?.mateIn1?.length > 0 && !preAnalysis.mateIn1.some((m) => m.usi === movePlayed.usi)) {
    mistakeType = 'missedMate';
    const mateKif = preAnalysis.mateIn1[0].kif;
    whyLine = `1手詰めを見逃しました（${mateKif}で即詰み）`;
  } else if (isError) {
    // 1. Did the player leave king in mate threat or ignore king safety?
    const postThreat = detectMateThreatAgainstOwnKing(after, stateBefore.turn);
    if (preAnalysis?.kingInMateThreat && postThreat.kingInMateThreat) {
      mistakeType = 'kingUnsafe';
      whyLine = '自玉への詰めろが解けていません。玉を守る手が急務でした';
    } else if (
      enAtksDest.length > 0 && capVal < movedVal &&
      (myDefsDest.length === 0 || enAtksDest[0].val + 140 < movedVal) &&
      movedVal >= 200
    ) {
      // 2. Moved piece directly onto a hanging square
      mistakeType = 'hangingPiece';
      const atkName = PIECE_KANJI_KIF[enAtksDest[0].type];
      whyLine = `${PIECE_KANJI_KIF[movedFinalType]}が相手の${atkName}に取られる位置です`;
    } else if (preAnalysis?.myHanging?.some((h) => h.netLoss >= 340)) {
      // Ignored an already hanging piece
      const stillHang = detectHangingPieces(after, stateBefore.turn, []).myHanging.find((h) => h.netLoss >= 340);
      if (stillHang) {
        mistakeType = 'hangingPiece';
        whyLine = `${stillHang.sqJa}の${stillHang.name}が狙われたままになっています`;
      }
    }

    if (!mistakeType && preAnalysis?.freeCaptures?.some((c) => c.gain >= 300) && !movePlayed.capture) {
      mistakeType = 'missedCapture';
      const missed = preAnalysis.freeCaptures[0];
      whyLine = `${missed.sqJa}の${missed.targetName}をタダ取りできる好機でした`;
    }

    if (!mistakeType && (preAnalysis?.opening?.isSittingKing && (preAnalysis.moveNum >= 10 || cpDrop >= 220))) {
      mistakeType = 'kingUnsafe';
      whyLine = '玉の守りが薄いままです。囲いを意識すると安定します';
    }
  }

  if (!whyLine) {
    if (grade === 'best') whyLine = bestReason || '狙いの通った正確な一手です';
    else if (grade === 'good') whyLine = bestKif && bestUsi !== movePlayed.usi ? `十分よい手（${bestKif}も有力）` : '流れの良い好手です';
    else if (bestKif) whyLine = `師匠の第一感は ${bestKif}${bestReason ? `（${bestReason}）` : ''}`;
    else whyLine = '別のもっと働きの大きい手がありました';
  }

  const gradeJaShort = {
    best: '最善',
    good: '好手',
    inaccuracy: '疑問',
    mistake: '悪手',
    blunder: '悪手',
  }[grade] || '好手';

  const castleSample = preAnalysis?.opening
    ? Math.min(100, Math.max(
      preAnalysis.opening.bestCastle?.pct || 0,
      preAnalysis.opening.isSittingKing ? (preAnalysis.moveNum >= 10 ? 25 : 55) : 50 + preAnalysis.opening.kingShields * 14,
    ))
    : null;

  return {
    phase,
    grade,
    gradeJa: gradeJaShort,
    score,
    cpDrop: Math.round(cpDrop),
    mistakeType,
    whyLine,
    castleSample,
  };
}

// ---------------------------------------------------------------- Persistent Coach Stats & Growth Radar

export function createEmptyCoachStats() {
  return {
    version: 1,
    totalMoves: 0,
    grades: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    phases: {
      opening: { moves: 0, scoreSum: 0 },
      middlegame: { moves: 0, scoreSum: 0 },
      endgame: { moves: 0, scoreSum: 0 },
    },
    mistakes: {
      hangingPiece: 0,
      missedCapture: 0,
      missedMate: 0,
      kingUnsafe: 0,
    },
    castleScoreSum: 0,
    castleSamples: 0,
    recentGrades: [],
    updatedAt: null,
  };
}

export function loadCoachStats(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  const base = createEmptyCoachStats();
  if (!storage) return base;
  try {
    const raw = storage.getItem(COACH_STATS_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    return {
      ...base,
      ...parsed,
      grades: { ...base.grades, ...(parsed.grades || {}) },
      phases: {
        opening: { ...base.phases.opening, ...(parsed.phases?.opening || {}) },
        middlegame: { ...base.phases.middlegame, ...(parsed.phases?.middlegame || {}) },
        endgame: { ...base.phases.endgame, ...(parsed.phases?.endgame || {}) },
      },
      mistakes: { ...base.mistakes, ...(parsed.mistakes || {}) },
      recentGrades: Array.isArray(parsed.recentGrades) ? parsed.recentGrades.slice(-30) : [],
    };
  } catch {
    return base;
  }
}

export function saveCoachStats(stats, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return;
  try {
    storage.setItem(COACH_STATS_KEY, JSON.stringify(stats));
  } catch {}
}

export function recordMoveStats(stats, evalResult) {
  const s = stats || createEmptyCoachStats();
  const phase = s.phases[evalResult.phase] ? evalResult.phase : 'middlegame';
  const grade = s.grades[evalResult.grade] !== undefined ? evalResult.grade : 'good';
  const score = typeof evalResult.score === 'number' ? evalResult.score : (GRADE_SCORE[grade] ?? 80);

  s.totalMoves++;
  s.grades[grade]++;
  s.phases[phase].moves++;
  s.phases[phase].scoreSum += score;

  if (evalResult.mistakeType && s.mistakes[evalResult.mistakeType] !== undefined) {
    s.mistakes[evalResult.mistakeType]++;
  }
  if (typeof evalResult.castleSample === 'number') {
    s.castleScoreSum += evalResult.castleSample;
    s.castleSamples++;
  }
  s.recentGrades.push(score);
  if (s.recentGrades.length > 30) s.recentGrades.splice(0, s.recentGrades.length - 30);
  s.updatedAt = Date.now();
  return s;
}

const clampAxis = (v) => Math.max(10, Math.min(100, Math.round(v)));

function pickFirstUnsolved(ids, solvedSet) {
  return ids.find((id) => !solvedSet.has(id)) || ids[0];
}

function findDojoMeta(dojoMode, id) {
  const list = dojoMode === 'tsume' ? TSUMESHOGI_PUZZLES : OPENING_LESSONS;
  const item = list.find((x) => x.id === id) || list[0];
  return {
    id: item.id,
    title: item.title.split(/\s*—\s*/)[0],
    badge: dojoMode === 'tsume' ? `${item.movesToMate}手詰め` : item.category,
  };
}

/**
 * Compute the 4-axis Growth Radar profile + personalized 1-tap Dojo recommendation.
 * Axes: 序盤力 (opening), 戦術眼 (tactics), 終盤詰み (endgame), 玉の守り (defense) — 0..100.
 */
export function computeGrowthProfile(stats = createEmptyCoachStats(), solvedDojo = [], playerLevel = 1) {
  const solvedSet = new Set(solvedDojo || []);
  const total = stats.totalMoves || 0;
  const recent = stats.recentGrades || [];
  const recentAccuracy = recent.length
    ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length)
    : null;

  const solvedTsumeCount = TSUMESHOGI_PUZZLES.filter((p) => solvedSet.has(p.id)).length;
  const solvedOpeningCount = OPENING_LESSONS.filter((l) => solvedSet.has(l.id)).length;

  let axes;
  if (total === 0) {
    axes = {
      opening: Math.min(100, 50 + solvedOpeningCount * 4),
      tactics: 50,
      endgame: Math.min(100, 50 + solvedTsumeCount * 2),
      defense: Math.min(100, 50 + (solvedSet.has('lesson-mino') ? 6 : 0) + (solvedSet.has('lesson-funagakoi') ? 6 : 0)),
    };
  } else {
    const overall = recentAccuracy ?? 60;
    const blend = (phaseObj, prior = overall, priorWeight = 3) => {
      const n = phaseObj?.moves || 0;
      return (prior * priorWeight + (phaseObj?.scoreSum || 0)) / (priorWeight + n);
    };

    const mHang = stats.mistakes?.hangingPiece || 0;
    const mCap = stats.mistakes?.missedCapture || 0;
    const mMate = stats.mistakes?.missedMate || 0;
    const mKing = stats.mistakes?.kingUnsafe || 0;
    const denom = Math.max(4, total);

    const openingRaw = blend(stats.phases?.opening, overall, 3) + solvedOpeningCount * 2 - (mKing / denom) * 20;
    const tacticsRaw = blend(stats.phases?.middlegame, overall, 3) - ((mHang * 2.2 + mCap * 1.6) / denom) * 55;
    const endgameRaw = blend(stats.phases?.endgame, overall, 3) + solvedTsumeCount * 1.5 - ((mMate * 3.0) / denom) * 75;
    const castleAvg = stats.castleSamples > 0 ? stats.castleScoreSum / stats.castleSamples : overall;
    const defenseRaw = (castleAvg * 0.55 + overall * 0.45) + solvedOpeningCount * 1.5 - ((mKing * 2.8) / denom) * 70;

    axes = {
      opening: clampAxis(openingRaw),
      tactics: clampAxis(tacticsRaw),
      endgame: clampAxis(endgameRaw),
      defense: clampAxis(defenseRaw),
    };
  }

  const axisList = [
    { key: 'opening', label: '序盤力', value: axes.opening },
    { key: 'tactics', label: '戦術眼', value: axes.tactics },
    { key: 'endgame', label: '終盤詰み', value: axes.endgame },
    { key: 'defense', label: '玉の守り', value: axes.defense },
  ];

  // Determine #1 weakness combining lowest axis score & explicit mistake counts
  const m = stats.mistakes || {};
  let weakest = axisList.reduce((min, cur) => (cur.value < min.value ? cur : min), axisList[0]);

  if (total === 0) {
    // Gentle onboarding order for brand new players: 1-move mate first, then Mino castle
    weakest = solvedSet.has('tsume-1-01') ? axisList[3] : axisList[2];
  } else if (m.missedMate > 0 && axes.endgame <= weakest.value + 6) {
    weakest = axisList[2];
  } else if (m.kingUnsafe > 0 && axes.defense <= weakest.value + 6) {
    weakest = axisList[3];
  } else if ((m.hangingPiece + m.missedCapture) > 0 && axes.tactics <= weakest.value + 6) {
    weakest = axisList[1];
  }

  // Pick exact matching dojo-data.js drill!
  let dojoMode = 'tsume';
  let itemId = 'tsume-1-01';
  let reason = '';

  if (weakest.key === 'endgame') {
    dojoMode = 'tsume';
    const pool = playerLevel <= 20
      ? ['tsume-1-01', 'tsume-1-02', 'tsume-1-03', 'tsume-1-04', 'tsume-1-05', 'tsume-1-06', 'tsume-1-07', 'tsume-1-08']
      : playerLevel <= 50
        ? ['tsume-3-01', 'tsume-3-02', 'tsume-3-03', 'tsume-3-04', 'tsume-3-05', 'tsume-1-01']
        : ['tsume-5-01', 'tsume-5-02', 'tsume-3-04', 'tsume-3-05'];
    itemId = pickFirstUnsolved(pool, solvedSet);
    reason = m.missedMate > 0
      ? '詰み逃しを防ぐ終盤トレーニング'
      : '1手ずつ確実に仕留める終盤力を鍛えよう';
  } else if (weakest.key === 'defense') {
    dojoMode = 'opening';
    const pool = playerLevel <= 25
      ? ['lesson-mino', 'lesson-funagakoi', 'lesson-yagura']
      : ['lesson-yagura', 'lesson-mino', 'lesson-funagakoi'];
    itemId = pickFirstUnsolved(pool, solvedSet);
    reason = m.kingUnsafe > 0
      ? '玉の薄さを解消する基本囲いドリル'
      : '玉を固めて逆転されにくい形を覚えよう';
  } else if (weakest.key === 'opening') {
    dojoMode = 'opening';
    const pool = playerLevel <= 20
      ? ['lesson-bogin', 'lesson-mino', 'lesson-funagakoi']
      : playerLevel <= 55
        ? ['lesson-funagakoi', 'lesson-yagura', 'lesson-bogin']
        : ['lesson-kakugawari', 'lesson-yagura', 'lesson-mino'];
    itemId = pickFirstUnsolved(pool, solvedSet);
    reason = '序盤の駒組みと攻めの形を身につけよう';
  } else {
    // tactics (hangingPiece / missedCapture)
    dojoMode = 'tsume';
    const pool = ['tsume-1-05', 'tsume-1-07', 'tsume-1-06', 'tsume-3-01', 'tsume-3-03', 'tsume-1-01'];
    itemId = pickFirstUnsolved(pool, solvedSet);
    reason = (m.hangingPiece || 0) >= (m.missedCapture || 0) && m.hangingPiece > 0
      ? '駒の利きを見落とさない戦術眼トレーニング'
      : 'タダ取りと鋭い手筋を見抜く特訓';
  }

  const meta = findDojoMeta(dojoMode, itemId);
  return {
    axes,
    axisList,
    recentAccuracy,
    totalMoves: total,
    hasData: total > 0,
    weakestAxis: weakest,
    recommendation: {
      dojoMode,
      itemId: meta.id,
      title: meta.title,
      badge: meta.badge,
      reason,
      axisKey: weakest.key,
      axisLabel: weakest.label,
    },
  };
}

/** Generate clean, minimal Apple-grade SVG markup for the 4-axis Radar Chart. */
export function renderGrowthRadarSvg(axes) {
  const cx = 110;
  const cy = 93;
  const R = 62;
  const vals = [
    Math.max(0, Math.min(100, axes?.opening ?? 50)) / 100,  // top
    Math.max(0, Math.min(100, axes?.tactics ?? 50)) / 100,  // right
    Math.max(0, Math.min(100, axes?.endgame ?? 50)) / 100,  // bottom
    Math.max(0, Math.min(100, axes?.defense ?? 50)) / 100,  // left
  ];
  const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const ring = (scale) => dirs.map(([dx, dy]) => `${(cx + dx * R * scale).toFixed(1)},${(cy + dy * R * scale).toFixed(1)}`).join(' ');
  const pts = dirs.map(([dx, dy], i) => [cx + dx * R * vals[i], cy + dy * R * vals[i]]);
  const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  return `<svg class="radar-svg" viewBox="0 0 220 186" role="img" aria-label="成長レーダー 序盤力${axes.opening} 戦術眼${axes.tactics} 終盤詰み${axes.endgame} 玉の守り${axes.defense}">
    <polygon points="${ring(1)}" class="radar-ring-outer" stroke-width="1"/>
    <polygon points="${ring(0.66)}" class="radar-ring" fill="none" stroke-width="1"/>
    <polygon points="${ring(0.33)}" class="radar-ring" fill="none" stroke-width="1"/>
    <line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" class="radar-axis" stroke-width="1"/>
    <line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" class="radar-axis" stroke-width="1"/>
    <polygon points="${poly}" class="radar-area" stroke-width="2" stroke-linejoin="round"/>
    ${pts.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" class="radar-dot" stroke-width="1.6"/>`).join('')}
    <text x="${cx}" y="18" text-anchor="middle" class="radar-lbl">序盤力</text>
    <text x="182" y="${cy + 4}" text-anchor="start" class="radar-lbl">戦術眼</text>
    <text x="${cx}" y="176" text-anchor="middle" class="radar-lbl">終盤詰み</text>
    <text x="38" y="${cy + 4}" text-anchor="end" class="radar-lbl">玉の守り</text>
  </svg>`;
}
