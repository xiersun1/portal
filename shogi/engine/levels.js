// Full Lv.1 - Lv.99 Shogi Progression Ladder (入門 15級 -> 永世名人・プロ超え)
// Calibrated cleanly across 10 Ranks with distinct AI playing styles, coaching presets,
// and exact NNUE engine / pure-JS parameters.

export const RANK_TIERS = [
  {
    id: 'tier1',
    min: 1, max: 10,
    title: '入門編',
    rankName: '15級〜10級',
    badge: '🌱',
    color: '#52b788',
    tagline: '駒の動かし方と「タダ取りしない」基本を身につける',
    coachingDefault: 'beginner', // full danger map + blunder undo + gentle hints
    styles: ['おだやか指導型', 'ゆっくり居飛車', 'やさしい見守り型'],
    senseiTip: 'まずは「相手の利きがあるマスに大事な駒を置かない」「タダで取れる駒を見逃さない」だけでLv.10まで勝てます！',
  },
  {
    id: 'tier2',
    min: 11, max: 20,
    title: '初級編',
    rankName: '9級〜6級',
    badge: '🎋',
    color: '#40916c',
    tagline: '飛車・角の活用と「1手詰め・3手詰め」を覚える',
    coachingDefault: 'beginner',
    styles: ['原始棒銀', '早繰り銀', '素朴な四間飛車'],
    senseiTip: '銀と歩を協力させて飛車先を突破する「棒銀」と、1手詰めを確実に見つける目を鍛えましょう。',
  },
  {
    id: 'tier3',
    min: 21, max: 35,
    title: '中級編',
    rankName: '5級〜1級',
    badge: '🏯',
    color: '#2b9348',
    tagline: '美濃囲い・矢倉・基本手筋（桂のフンドシ・割り打ちの銀）',
    coachingDefault: 'standard',
    styles: ['四間飛車・美濃', '居飛車・舟囲い', '中飛車速攻', '矢倉バランス'],
    senseiTip: '玉を囲ってから攻める習慣をつけましょう。攻めは「飛車・角・銀・桂」の4枚で組むのが王道です。',
  },
  {
    id: 'tier4',
    min: 36, max: 50,
    title: 'アマ有段',
    rankName: 'アマ初段〜二段',
    badge: '⚔️',
    color: '#3a86ff',
    tagline: '定跡の理解・駒の効率・5手詰めの終盤力',
    coachingDefault: 'standard',
    styles: ['正統派・矢倉', '角換わり腰掛け銀', 'ゴキゲン中飛車', '居飛車穴熊'],
    senseiTip: 'ここから有段者！中盤で「大駒をさばく（交換して手駒にする）」意識と、寄せの速度計算が鍵です。',
  },
  {
    id: 'tier5',
    min: 51, max: 65,
    title: '強豪アマ',
    rankName: 'アマ三段〜五段',
    badge: '🔥',
    color: '#4361ee',
    tagline: '県大会上位クラス・手厚い受けと鋭いカウンター',
    coachingDefault: 'standard',
    styles: ['相掛かり速攻', '角換わり早繰り銀', '三間飛車・石田流', '雁木右玉'],
    senseiTip: '相手の一手に対して「受けに回るか、攻め合うか」の見極め。感想戦の評価値グラフで悪手を潰しましょう。',
  },
  {
    id: 'tier6',
    min: 66, max: 75,
    title: '全国・奨励会級',
    rankName: 'アマ六段〜奨励会二段',
    badge: '🦅',
    color: '#7209b7',
    tagline: 'プロ養成機関レベル・緻密な序盤研究と詰み逃しゼロ',
    coachingDefault: 'pro',
    styles: ['最新角換わり', '相雁木・精密戦', '振り飛車穴熊', '横歩取り'],
    senseiTip: '1手の緩手（-150点）が勝敗に直結します。形勢判断を鍛え、終盤は「詰めろ」の連続で仕留めましょう。',
  },
  {
    id: 'tier7',
    min: 76, max: 84,
    title: '奨励会三段リーグ',
    rankName: '奨励会三段',
    badge: '⚡',
    color: '#b5179e',
    tagline: 'プロ四段まであと一歩・鬼の三段リーグ突破戦',
    coachingDefault: 'pro',
    styles: ['AI流・角換わり', '現代矢倉', '右四間飛車エルモ', 'ハイブリッド振り飛車'],
    senseiTip: '玉の「Z（絶対に詰まない形）」と「一手勝ちの読み切り」。ここを抜ければ晴れてプロ棋士（四段）です！',
  },
  {
    id: 'tier8',
    min: 85, max: 90,
    title: 'プロ棋士',
    rankName: 'プロ四段〜六段',
    badge: '🎖️',
    color: '#e63946',
    tagline: '日本将棋連盟プロ棋士水準（順位戦C級〜B級）',
    coachingDefault: 'pro',
    styles: ['現代居飛車AI流', '精密バランス型', '終盤の魔術師', '剛腕攻め将棋'],
    senseiTip: 'プロ棋士デビュー水準！駒得だけでなく「玉の遠さ・手番・厚み」の総合評価で競り勝つ世界です。',
  },
  {
    id: 'tier9',
    min: 91, max: 95,
    title: 'A級・タイトル挑戦者',
    rankName: 'プロ七段〜九段（A級）',
    badge: '👑',
    color: '#d97706',
    tagline: 'トップ棋士10名の聖域・タイトル戦七番勝負クラス',
    coachingDefault: 'pro',
    styles: ['A級トップ・完全バランス', '光速の寄せ', '鉄壁の受け将棋'],
    senseiTip: 'わずかな隙も逃さないトッププロ級。序盤の1手から終盤20手先の読みまで、感想戦を最大限に活かして挑みましょう。',
  },
  {
    id: 'tier10',
    min: 96, max: 99,
    title: '永世名人・竜王',
    rankName: 'タイトルホルダー〜Lv.99 永世名人',
    badge: '🐉',
    color: '#b91c1c',
    tagline: '歴史上最強クラス・Lv.99はフルNNUE探索の到達点',
    coachingDefault: 'pro',
    styles: ['八冠・完全無欠NNUE', '終盤神算鬼謀', '永世名人・極'],
    senseiTip: '人間を超えた領域への挑戦。ここまでの全98段階を制したあなたなら、歴史に残る名局を指せます！',
  },
];

const SPECIFIC_TITLES = {
  1: '入門の番人・はじめの一歩',
  5: '歩の達人見習い',
  10: '入門卒業試験官（10級）',
  15: '原始棒銀の使い手',
  20: '初級卒業試験官（6級）',
  25: '美濃囲いの守り手',
  30: '手筋道場の師範代',
  35: '級位卒業・初段昇段試験官',
  40: '正統矢倉の剣士',
  45: '振り飛車の捌き手',
  50: 'アマ二段・道場の主',
  55: '相掛かりの速攻師',
  60: 'アマ四段・県代表クラス',
  65: 'アマ五段・全国大会常連',
  70: '奨励会初段・若き俊英',
  75: '奨励会二段・鬼門の番人',
  80: '三段リーグ筆頭・プロ目前',
  84: '四段昇段決定戦（プロ入り試験）',
  85: '新四段・プロ棋士デビュー戦',
  88: '順位戦B級・実力派プロ六段',
  90: '順位戦B級1組・鬼の棲家',
  92: '順位戦A級・トップ八段',
  95: 'タイトル挑戦者・九段',
  96: '棋聖・王位級',
  97: '王座・棋王級',
  98: '名人・竜王級',
  99: '【最終試練】永世名人・神域NNUE',
};

export function getTierForLevel(level) {
  const lv = Math.max(1, Math.min(99, Math.round(level)));
  return RANK_TIERS.find((t) => lv >= t.min && lv <= t.max) || RANK_TIERS[0];
}

// Compute exact Elo estimate and engine configuration for any Lv. 1..99
export function getLevelConfig(level) {
  const lv = Math.max(1, Math.min(99, Math.round(level)));
  const tier = getTierForLevel(lv);
  const style = tier.styles[(lv - tier.min) % tier.styles.length];

  // Smooth Elo curve: Lv.1 (~250) -> Lv.35 (~1400 初段) -> Lv.70 (~2200 奨励会) -> Lv.85 (~2650 プロ四段) -> Lv.99 (~3300+ 名人超え)
  let elo;
  if (lv <= 10) elo = Math.round(250 + (lv - 1) * 65);                 // 250 .. 835
  else if (lv <= 35) elo = Math.round(850 + (lv - 10) * 24);           // 874 .. 1450
  else if (lv <= 65) elo = Math.round(1470 + (lv - 35) * 23);          // 1493 .. 2160
  else if (lv <= 85) elo = Math.round(2180 + (lv - 65) * 25);          // 2205 .. 2680
  else elo = Math.round(2700 + (lv - 85) * 45);                        // 2745 .. 3330

  // Exact rank label per level
  let subRank = tier.rankName;
  if (lv <= 10) subRank = `${16 - lv}級`;                               // 15級 .. 6級? Wait: 1->15級, 10->6級? Let's map smoothly 15級..1級 over Lv.1..35
  if (lv <= 35) {
    const kyu = Math.max(1, Math.round(15 - ((lv - 1) / 34) * 14));
    subRank = `${kyu}級`;
  } else if (lv <= 65) {
    const dan = Math.min(5, 1 + Math.floor((lv - 36) / 6));
    subRank = `アマ${['', '初', '二', '三', '四', '五'][dan]}段`;
  } else if (lv <= 75) {
    subRank = lv <= 70 ? 'アマ六段 / 奨励会初段' : '奨励会二段';
  } else if (lv <= 84) {
    subRank = '奨励会三段';
  } else if (lv <= 90) {
    const pd = lv <= 86 ? '四段' : lv <= 88 ? '五段' : '六段';
    subRank = `プロ${pd}`;
  } else if (lv <= 95) {
    const pd = lv <= 92 ? '七段' : lv <= 94 ? '八段' : '九段';
    subRank = `プロ${pd}（A級）`;
  } else if (lv <= 98) {
    subRank = ['タイトル保持者', '二冠・王位級', '竜王・名人級'][lv - 96];
  } else {
    subRank = '永世名人・竜王（Lv.99）';
  }

  // Calibration for Fairy-Stockfish NNUE (USI) + JS fallback
  // Low levels use MultiPV sampling with blunder probability so Lv.1 truly plays like a beginner!
  let engineParams;
  if (lv <= 10) {
    // Beginner zone: pick from top 6-10 moves with heavy softmax noise + occasional random legal move
    const t = (lv - 1) / 9; // 0..1
    engineParams = {
      mode: 'multipv_sample',
      skillLevel: -20,
      multiPV: Math.round(9 - t * 3),       // 9 -> 6
      nodes: Math.round(250 + t * 550),     // 250 -> 800
      movetimeMs: 220,
      temperatureCp: Math.round(420 - t * 180), // 420 -> 240
      blunderChance: Number((0.42 - t * 0.22).toFixed(2)), // 42% -> 20%
      missMateChance: Number((0.75 - t * 0.45).toFixed(2)),
      jsDepth: 1,
      jsNoise: Math.round(360 - t * 140),
    };
  } else if (lv <= 25) {
    const t = (lv - 11) / 14;
    engineParams = {
      mode: 'multipv_sample',
      skillLevel: Math.round(-18 + t * 10), // -18 -> -8
      multiPV: 5,
      nodes: Math.round(900 + t * 2600),    // 900 -> 3,500
      movetimeMs: 280,
      temperatureCp: Math.round(210 - t * 110), // 210 -> 100
      blunderChance: Number((0.16 - t * 0.12).toFixed(2)),
      missMateChance: Number((0.25 - t * 0.20).toFixed(2)),
      jsDepth: 2,
      jsNoise: Math.round(180 - t * 100),
    };
  } else if (lv <= 45) {
    const t = (lv - 26) / 19;
    engineParams = {
      mode: 'multipv_sample',
      skillLevel: Math.round(-6 + t * 11),  // -6 -> +5
      multiPV: 3,
      nodes: Math.round(4500 + t * 18000),  // 4.5k -> 22.5k
      movetimeMs: 380,
      temperatureCp: Math.round(85 - t * 55), // 85 -> 30
      blunderChance: 0,
      missMateChance: 0,
      jsDepth: 2,
      jsNoise: Math.round(70 - t * 45),
    };
  } else if (lv <= 70) {
    const t = (lv - 46) / 24;
    engineParams = {
      mode: 'direct',
      skillLevel: Math.round(6 + t * 8),    // 6 -> 14
      multiPV: 1,
      nodes: Math.round(28000 + t * 220000), // 28k -> 248k
      movetimeMs: Math.round(450 + t * 550),
      temperatureCp: 0,
      blunderChance: 0,
      missMateChance: 0,
      jsDepth: 3,
      jsNoise: Math.round(20 - t * 15),
    };
  } else if (lv <= 85) {
    const t = (lv - 71) / 14;
    engineParams = {
      mode: 'direct',
      skillLevel: Math.round(15 + t * 3),   // 15 -> 18
      multiPV: 1,
      nodes: Math.round(300000 + t * 900000), // 300k -> 1.2M
      movetimeMs: Math.round(1000 + t * 800),
      temperatureCp: 0,
      blunderChance: 0,
      missMateChance: 0,
      jsDepth: 3,
      jsNoise: 0,
    };
  } else if (lv <= 95) {
    const t = (lv - 86) / 9;
    engineParams = {
      mode: 'direct',
      skillLevel: Math.round(18 + t * 2),   // 18 -> 20
      multiPV: 1,
      nodes: Math.round(1400000 + t * 2200000), // 1.4M -> 3.6M
      movetimeMs: Math.round(1800 + t * 1200),
      temperatureCp: 0,
      blunderChance: 0,
      missMateChance: 0,
      jsDepth: 4,
      jsNoise: 0,
    };
  } else {
    // Lv.96-99: FULL UNRESTRICTED NNUE PRO/SUPERHUMAN!
    const t = (lv - 96) / 3;
    engineParams = {
      mode: 'full_pro',
      skillLevel: 20,
      multiPV: 1,
      nodes: 0, // unlimited nodes within movetime
      movetimeMs: Math.round(3000 + t * 2500), // 3.0s -> 5.5s full AVX2/BMI2 NNUE!
      temperatureCp: 0,
      blunderChance: 0,
      missMateChance: 0,
      jsDepth: 4,
      jsNoise: 0,
    };
  }

  return {
    level: lv,
    tierId: tier.id,
    tierTitle: tier.title,
    badge: tier.badge,
    color: tier.color,
    subRank,
    elo,
    style,
    name: SPECIFIC_TITLES[lv] || `Lv.${lv} ${tier.title}（${style}）`,
    coachingDefault: tier.coachingDefault,
    senseiTip: tier.senseiTip,
    isMilestone: Boolean(SPECIFIC_TITLES[lv]),
    engineParams,
  };
}
