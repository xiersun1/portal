// ============================================================================
// 深夜ケバブ伝説 〜MIDNIGHT KEBAB LEGEND〜
// Game Data: Ingredients, Customers, Upgrades, Stall Tiers, Market Events
// ============================================================================

window.KEBAB_DATA = (function () {
  const SAVE_KEY = 'midnight_kebab_legend_v1';

  const STALL_TIERS = [
    {
      id: 0,
      name: '軽トラ屋台',
      en: 'KEI-TRUCK STALL',
      rent: 600,
      priceBonus: 0,
      maxCustomers: 3,
      spawnRate: 1.0,
      badgeColor: '#ff9436',
      desc: '路地裏の小さな軽トラ屋台。ここから伝説が始まる！'
    },
    {
      id: 1,
      name: '渋谷路地裏人気店',
      en: 'SHIBUYA ALLEY HIT SHOP',
      rent: 1200,
      priceBonus: 160,
      maxCustomers: 3,
      spawnRate: 1.25,
      badgeColor: '#00e5ff',
      desc: '行列のできるネオン路地裏スタンド。噂を聞きつけた常連が殺到！'
    },
    {
      id: 2,
      name: 'ネオン2階建てケバブ御殿！',
      en: 'NEON 2F KEBAB PALACE',
      rent: 2200,
      priceBonus: 340,
      maxCustomers: 3,
      spawnRate: 1.5,
      badgeColor: '#ff2a85',
      desc: '東京深夜のランドマーク！2階席まで超満員の伝説ケバブ宮殿！'
    }
  ];

  // Stockable raw ingredients (market fluctuates daily)
  const STOCK_ITEMS = [
    { id: 'meat',    name: 'ケバブ肉塊',     icon: '🥩', unit: '切', basePrice: 45,  pack: 10, startStock: 28, minRec: 20, color: '#c85a24' },
    { id: 'pita',    name: 'ピタパン',       icon: '🫓', unit: '枚', basePrice: 35,  pack: 10, startStock: 16, minRec: 12, color: '#e6b873' },
    { id: 'lavash',  name: 'ラップ生地',     icon: '🌯', unit: '枚', basePrice: 35,  pack: 10, startStock: 16, minRec: 12, color: '#f2d399' },
    { id: 'cabbage', name: 'シャキキャベツ', icon: '🥬', unit: '盛', basePrice: 18,  pack: 15, startStock: 24, minRec: 16, color: '#5ad167' },
    { id: 'tomato',  name: '完熟トマト',     icon: '🍅', unit: '切', basePrice: 22,  pack: 12, startStock: 18, minRec: 12, color: '#f04343' },
    { id: 'pickles', name: 'ピクルス',       icon: '🥒', unit: '切', basePrice: 20,  pack: 12, startStock: 18, minRec: 12, color: '#78b833' },
    { id: 'fries',   name: '冷凍ポテト',     icon: '🍟', unit: '食', basePrice: 40,  pack: 10, startStock: 18, minRec: 14, color: '#f5be2c' },
    { id: 'sauce',   name: '秘伝ソース類',   icon: '🧴', unit: '回', basePrice: 15,  pack: 20, startStock: 30, minRec: 20, color: '#ff7043' },
    { id: 'drink',   name: 'ドリンク原液',   icon: '🥤', unit: '杯', basePrice: 45,  pack: 10, startStock: 18, minRec: 14, color: '#38c8ff' },
    { id: 'cheese',  name: '濃厚チェダー',   icon: '🧀', unit: '盛', basePrice: 110, pack: 8,  startStock: 0,  minRec: 8,  color: '#ffca28', reqUpgrade: 'vip_cheese' },
    { id: 'wagyu',   name: 'A5和牛＆トリュフ', icon: '🍄', unit: '盛', basePrice: 180, pack: 6, startStock: 0,  minRec: 6,  color: '#b388ff', reqUpgrade: 'vip_wagyu' }
  ];

  // Toppings that go on the assembly mat
  const TOPPINGS = [
    { id: 'cabbage', name: 'キャベツ',   short: 'キャベ', icon: '🥬', stockId: 'cabbage', color: '#63db6f', key: '3' },
    { id: 'tomato',  name: 'トマト',     short: 'トマト', icon: '🍅', stockId: 'tomato',  color: '#ff4b4b', key: '4' },
    { id: 'pickles', name: 'ピクルス',   short: 'ピクル', icon: '🥒', stockId: 'pickles', color: '#84cc16', key: '5' },
    { id: 'fries',   name: 'インポテト', short: 'ポテト', icon: '🍟', stockId: 'fries_tray', color: '#fbbf24', key: '6' },
    { id: 'cheese',  name: 'チーズ滝',   short: 'チーズ', icon: '🧀', stockId: 'cheese',  color: '#ffd54f', key: '7', reqUpgrade: 'vip_cheese' },
    { id: 'wagyu',   name: '黒トリュフ', short: '和牛🍄', icon: '🍄', stockId: 'wagyu',   color: '#c084fc', key: '8', reqUpgrade: 'vip_wagyu' }
  ];

  const SAUCES = [
    { id: 'garlic',  name: '秘伝ガーリック', short: 'ガーリック', icon: '🧄', color: '#fff4d4', accent: '#e7d29b', key: 'Q' },
    { id: 'chili',   name: '激辛チリ',       short: '激辛チリ',   icon: '🌶️', color: '#ff2e2e', accent: '#ff7043', key: 'W' },
    { id: 'yogurt',  name: '爽やかヨーグルト', short: 'ヨーグルト', icon: '🥛', color: '#e6f9ff', accent: '#7ce0ff', key: 'E' }
  ];

  const SIDES = [
    { id: 'fries', name: 'ポテト',     icon: '🍟', price: 320, color: '#fbbf24' },
    { id: 'cola',  name: 'コーラ',     icon: '🥤', price: 280, color: '#ef4444' },
    { id: 'ayran', name: 'アイラン',   icon: '🥛', price: 300, color: '#bae6fd' }
  ];

  // Daily Wholesale Market News Fluctuations
  const MARKET_EVENTS = [
    {
      headline: '📉 豊洲市場でキャベツ大豊作！キャベツ 40% OFF！',
      mods: { cabbage: 0.6, tomato: 1.15 }
    },
    {
      headline: '🥩 週末お肉フェスタ！ケバブ肉塊 25% OFF！',
      mods: { meat: 0.75, drink: 1.1 }
    },
    {
      headline: '🌶️ 中東スパイス直輸入便到着！秘伝ソース 35% OFF！',
      mods: { sauce: 0.65, pickles: 0.8, pita: 1.1 }
    },
    {
      headline: '🍟 ジャガイモ豊作デー！冷凍ポテト＆ドリンク 30% OFF！',
      mods: { fries: 0.7, drink: 0.75, tomato: 1.2 }
    },
    {
      headline: '📈 猛暑の影響でトマトやや高騰(+30%)…ピタパンは特価(-25%)！',
      mods: { tomato: 1.3, pita: 0.75, lavash: 0.8 }
    },
    {
      headline: '🧀 高級食材オークション！チーズ＆和牛トリュフ 25% OFF！',
      mods: { cheese: 0.75, wagyu: 0.75, meat: 0.9 }
    },
    {
      headline: '✨ 商店街ナイトセール！全食材ちょっぴりお買い得(-10%)！',
      mods: { meat: 0.9, pita: 0.9, lavash: 0.9, cabbage: 0.9, tomato: 0.9, pickles: 0.9, fries: 0.9, sauce: 0.9, drink: 0.9 }
    }
  ];

  // 18 Visible Stall Upgrades!
  const UPGRADES = [
    // --- 調理設備 (COOKING) ---
    {
      id: 'electric_slicer',
      cat: 'cooking',
      name: '電動ケバブスライサー',
      icon: '⚡🔪',
      price: 1400,
      desc: '回転電動刃を装備！肉の削ぎ速度が2.5倍になり、自動で少しずつ削ぎ落とす！',
      short: '削ぎ速度2.5x + 自動削ぎ'
    },
    {
      id: 'jumbo_tray',
      cat: 'cooking',
      name: '保温特大ミートトレー',
      icon: '🍲',
      price: 1200,
      desc: '肉トレー容量が12→24に倍増！アツアツ保温で全ケバブのチップ+10%！',
      short: '肉トレー24切 + チップ+10%'
    },
    {
      id: 'double_spit',
      cat: 'cooking',
      name: 'ダブル回転グリル',
      icon: '🔥🍖',
      price: 3200,
      desc: '2本目の黄金チキン＆ビーフ串が出現！1回の削ぎ収穫量2倍＆基本売価+¥100！',
      short: '2本目の串出現 + 売価+¥100'
    },
    {
      id: 'dual_panini',
      cat: 'cooking',
      name: '大型パニーニプレス',
      icon: '🥪🔥',
      price: 2200,
      desc: 'グリルが2枠に増設！焼き速度+35%＆焦げにくくカリッと黄金ゾーン拡大！',
      short: 'グリル2枠 + 高速＆焦げ防止'
    },
    {
      id: 'auto_drinks',
      cat: 'cooking',
      name: '自動ドリンクサーバー',
      icon: '🥤⚡',
      price: 2000,
      desc: 'コーラとトルコ・アイランを0.2秒で自動補充！手元の待ち時間ゼロ！',
      short: 'ドリンク常時自動満タン'
    },
    {
      id: 'auto_fryer',
      cat: 'cooking',
      name: 'ターボ自動フライヤー',
      icon: '🍟⚡',
      price: 2400,
      desc: 'ポテトが減ると自動で揚げてホカホカ補充！揚げ時間も半分に！',
      short: 'ポテト自動補充 + 2倍速'
    },
    {
      id: 'serving_counter',
      cat: 'cooking',
      name: '拡張お渡しトレー',
      icon: '🍱',
      price: 1600,
      desc: '完成ケバブを同時に3本まで保温ストック可能！ラッシュ時の作り置きに最強！',
      short: 'お渡し枠 2→3本'
    },
    {
      id: 'secret_spice',
      cat: 'cooking',
      name: '秘伝イスタンブール調合スパイス',
      icon: '✨🌶️',
      price: 2800,
      desc: '香ばしい特製スパイス瓶を設置。全ケバブ売価+¥180＆お客さんの満足度UP！',
      short: '全ケバブ売価+¥180'
    },
    {
      id: 'premium_sauces',
      cat: 'cooking',
      name: 'プレミアムソース棚',
      icon: '🧴✨',
      price: 1900,
      desc: '特製ノズルボトルに刷新！ソース演出が豪華になりソース付きチップ+15%！',
      short: 'ソース付きチップ+15%'
    },

    // --- 店舗改装 & 装飾 (STALL) ---
    {
      id: 'neon_sign',
      cat: 'stall',
      name: '巨大ネオン看板',
      icon: '🌃',
      price: 2600,
      desc: '屋台屋根にド派手な『深夜KEBAB』ネオンを設置！集客+25%＆VIP出現率UP！',
      short: '集客+25% + VIP率UP'
    },
    {
      id: 'turkish_lamps',
      cat: 'stall',
      name: 'トルコ・モザイクランプ',
      icon: '🏮',
      price: 1800,
      desc: '幻想的なモザイクランプを吊るし雰囲気抜群！全客の待ち時間(忍耐)+25%！',
      short: 'お客さんの忍耐+25%'
    },
    {
      id: 'security_cam',
      cat: 'stall',
      name: '防犯カメラ＆番犬ロボ',
      icon: '🚨🤖',
      price: 2100,
      desc: '食い逃げ泥棒を自動ロックオン！動きが遅くなり撃退ボーナスが2倍(¥600)！',
      short: '泥棒スロー化 + 報奨金2倍'
    },
    {
      id: 'stall_tier_1',
      cat: 'stall',
      name: '屋台改装：渋谷路地裏人気店',
      icon: '🏪✨',
      price: 5800,
      desc: '軽トラ屋台から本格的な渋谷路地裏スタンドへ大改装！全品+¥160＆豪華背景！',
      short: '店舗Lv.2改装 + 全品+¥160'
    },
    {
      id: 'stall_tier_2',
      cat: 'stall',
      name: '屋台改装：ネオン2階建てケバブ御殿',
      icon: '🏯🌃',
      price: 14500,
      reqUpgrade: 'stall_tier_1',
      desc: '夢の2階建てサイバー東京ケバブ宮殿が完成！全品+¥340＆究極の看板演出！',
      short: '店舗Lv.3御殿 + 全品+¥340'
    },

    // --- アルバイト店員 (STAFF) ---
    {
      id: 'staff_hasan',
      cat: 'staff',
      name: 'アルバイト：ハサン君（焼き場）',
      icon: '👨‍🍳',
      price: 4200,
      desc: '頼れるトルコ人バイトのハサン君が店頭に参戦！自動でケバブ肉を削いで補充！',
      short: '自動で肉を削ぎ補充'
    },
    {
      id: 'staff_mina',
      cat: 'staff',
      name: 'アルバイト：ミナちゃん（接客）',
      icon: '👩‍🎤',
      price: 4800,
      desc: '明るい深夜バイトのミナちゃんが店頭に参戦！サイド注文のドリンクを自動提供＆笑顔で忍耐回復！',
      short: 'ドリンク自動配膳 + 忍耐UP'
    },

    // --- VIPメニュー (VIP) ---
    {
      id: 'vip_cheese',
      cat: 'vip',
      name: 'VIPメニュー：チーズ滝ケバブ',
      icon: '🧀🌊',
      price: 3600,
      desc: 'とろ〜り濃厚チェダー鍋を導入！SNS映え抜群の『チーズ滝ケバブ』(売価+¥550)解禁！',
      short: 'チーズ滝解禁(売価+¥550)'
    },
    {
      id: 'vip_wagyu',
      cat: 'vip',
      name: 'VIPメニュー：和牛トリュフケバブ',
      icon: '🥩🍄',
      price: 6800,
      desc: 'A5黒毛和牛と黒トリュフの背徳メニュー解禁！1本¥1,800超えの超富裕層注文が出現！',
      short: '和牛トリュフ解禁(売価+¥950)'
    }
  ];

  // Expressive Customer Archetypes
  const CUSTOMERS = [
    {
      id: 'salaryman',
      name: 'サラリーマン',
      en: 'Tokyo Salaryman',
      patience: 34,
      tipMult: 1.0,
      weight: 26,
      hairColor: '#1f2430',
      skinColor: '#f5cfa8',
      outfitColor: '#2c3b57',
      accentColor: '#d94848', // loosened red tie
      style: 'salaryman',
      prefBread: ['pita', 'lavash'],
      prefSauce: ['garlic', 'yogurt'],
      prefSideChance: 0.45,
      prefDrink: 'cola',
      doubleMeatChance: 0.2,
      happyLines: ['残業の疲れが吹っ飛ぶ〜！', 'ガーリック最高！明日も頑張れる！', 'これぞ深夜のオアシス！'],
      okLines: ['うむ、まあまあ美味いな。', 'ちょっと違うけど腹減ったしOK！'],
      angryLines: ['終電逃すって！もういい！', '遅すぎるぞ〜！']
    },
    {
      id: 'gyaru',
      name: '深夜ギャル',
      en: 'Midnight Gyaru',
      patience: 31,
      tipMult: 1.2,
      weight: 22,
      hairColor: '#f6c453',
      skinColor: '#ebb58a',
      outfitColor: '#ff4da6',
      accentColor: '#00f0ff',
      style: 'gyaru',
      prefBread: ['lavash'],
      prefSauce: ['yogurt', 'garlic'],
      prefSideChance: 0.55,
      prefDrink: 'cola',
      doubleMeatChance: 0.15,
      happyLines: ['ヤバ！マジ神ウマなんだけど💖', '映えすぎ〜！友達にも教えよ！', 'アゲ〜！また絶対来るし！'],
      okLines: ['ん〜ちょい惜しいけどアリ！', 'ま、深夜だしOKっしょ！'],
      angryLines: ['待たせすぎ〜萎えたし💢', 'もう他の店行くわ〜']
    },
    {
      id: 'student',
      name: '留学生',
      en: 'Exchange Student',
      patience: 36,
      tipMult: 1.15,
      weight: 20,
      hairColor: '#4b3123',
      skinColor: '#dfa980',
      outfitColor: '#1d9a6c',
      accentColor: '#ffd166',
      style: 'student',
      prefBread: ['pita', 'lavash'],
      prefSauce: ['yogurt', 'garlic', 'chili'],
      prefSideChance: 0.5,
      prefDrink: 'ayran',
      doubleMeatChance: 0.25,
      happyLines: ['本場イスタンブールの味だ！', 'アイランと最高に合う〜！', 'テシェッキュル！超おいしい！'],
      okLines: ['オイシイ！でも少しだけ惜しい！', 'アリガトウ、マタキマス！'],
      angryLines: ['オナカペコペコダヨ…バイバイ…', 'チョット遅イスギルヨ！']
    },
    {
      id: 'macho',
      name: '大食いマッチョ',
      en: 'Hungry Gym Bro',
      patience: 32,
      tipMult: 1.35,
      weight: 16,
      hairColor: '#1a1a1a',
      skinColor: '#d99968',
      outfitColor: '#ff6b1a',
      accentColor: '#ffe600',
      style: 'macho',
      prefBread: ['pita', 'lavash'],
      prefSauce: ['garlic', 'chili'],
      prefSideChance: 0.7,
      prefDrink: 'ayran',
      doubleMeatChance: 0.92, // Almost always wants 肉増し!
      happyLines: ['ナイスバルク!! 肉増し最高ォ!!', 'タンパク質が筋肉に染み渡る!!', 'これぞ最強のトレ後メシ!!'],
      okLines: ['悪くないが、もっと気合いを頼む！', 'まあプロテイン代わりにはなるな！'],
      angryLines: ['カタボリックになるだろが!!', '筋肉が泣いてるぞ！帰る！']
    },
    {
      id: 'spicy',
      name: '辛党マニア',
      en: 'Spice Hunter',
      patience: 30,
      tipMult: 1.3,
      weight: 14,
      hairColor: '#c9184a',
      skinColor: '#f3c6a5',
      outfitColor: '#1f1624',
      accentColor: '#ff2e2e',
      style: 'spicy',
      prefBread: ['pita', 'lavash'],
      prefSauce: ['chili'],
      prefSideChance: 0.5,
      prefDrink: 'ayran',
      doubleMeatChance: 0.4,
      happyLines: ['ヒィィ〜!! 痺れる激辛ウマすぎ🔥', 'この辛さこそ生き甲斐だ!!', '汗が止まらん！リピ確定🔥'],
      okLines: ['うむ、もう少し刺激が欲しかったな…', '悪くはない、次はもっと辛く頼む！'],
      angryLines: ['待ちくたびれて冷めたわ！', '遅い！別の激辛店行くわ！']
    },
    {
      id: 'vip',
      name: 'VIPグルメ系インフルエンサー',
      en: 'VIP Food Influencer',
      isVip: true,
      patience: 29,
      tipMult: 2.3,
      weight: 10,
      hairColor: '#e0aaff',
      skinColor: '#fce0cc',
      outfitColor: '#161124',
      accentColor: '#ffd700',
      style: 'vip',
      prefBread: ['lavash', 'pita'],
      prefSauce: ['garlic', 'chili', 'yogurt'],
      prefSideChance: 0.85,
      prefDrink: 'ayran',
      doubleMeatChance: 0.65,
      happyLines: ['神ケバブ発見!! ライブ配信で大バズ確定📱✨', '100万再生いっちゃうよコレ!! 伝説認定👑'],
      okLines: ['うーん、バズるにはあと一歩かな…でも美味しい！'],
      angryLines: ['対応遅すぎ…低評価レポ確定ね💢']
    }
  ];

  // Thief config
  const THIEF = {
    id: 'thief',
    name: '食い逃げ泥棒',
    en: 'Sneaky Bandit',
    stealTime: 6.2,
    stealAmount: 420,
    bounty: 300,
    taunts: ['ヒヒッ…チップ箱いただき！', '今のうちに肉パクっちゃお…'],
    bonkLines: ['イテッ!! 許して〜!!', 'うわぁぁバレたぁ!!', 'ドゴォッ！もうしません!!']
  };

  const VIRAL_COMMENTS = [
    'うわあああ美味そう🤤',
    '渋谷のどこ？！今すぐ行く！！',
    '深夜に飯テロやめろ最高🔥',
    '肉の断面エグすぎん？🥩✨',
    '行列できてて草ｗｗ',
    'チーズ滝ヤバすぎ🧀💛',
    'ガーリックソース神🧄',
    '明日絶対食べに行く！！'
  ];

  return {
    SAVE_KEY,
    STALL_TIERS,
    STOCK_ITEMS,
    TOPPINGS,
    SAUCES,
    SIDES,
    MARKET_EVENTS,
    UPGRADES,
    CUSTOMERS,
    THIEF,
    VIRAL_COMMENTS,
    SHIFT_SECONDS: 78
  };
})();
