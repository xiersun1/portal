// ============================================================================
// 深夜ケバブ伝説 〜MIDNIGHT KEBAB LEGEND〜
// Main Game Loop, Cooking Interaction, Customer AI, Combo/Viral, Tycoon Loop,
// LocalStorage Save/Load, Drag & Drop + Tap + Keyboard Ergonomics
// ============================================================================

(function () {
  const D = window.KEBAB_DATA;
  const Audio = window.KebabAudio;
  const Renderer = window.KebabRenderer;

  // ==================== PERSISTENT & SESSION STATE ====================
  const state = {
    mode: 'TITLE', // 'TITLE' | 'PLAYING' | 'MGMT'
    day: 1,
    cash: 2000,
    rating: 4.0,
    totalServedAllTime: 0,
    bestDayProfit: 0,
    upgrades: {},
    stock: {},
    marketEventIdx: 0,

    // Shift runtime
    shiftElapsed: 0,
    closingSoon: false,
    combo: 0,
    maxComboToday: 0,
    viralTimer: 0,
    viralFeed: [],
    viralFeedTimer: 0,

    // Daily Ledger Counters
    today: null,

    // Doner Spit
    spitAngle: 0,
    meatTray: 6,
    sliceAccum: 0,
    slicingPointer: false,
    lastSlicePt: null,
    knifeTrail: [],
    spitParticles: [],
    hasanTimer: 0,
    minaTimer: 0,
    electricAutoTimer: 0,

    // Assembly Mat
    assembly: { bread: null, meat: 0, toppings: [], sauce: null },
    wrapAnim: 0,
    matSwipeStart: null,
    matParticles: [],

    // Panini Grill slots (1 or 2 with dual_panini)
    grillSlots: [null],

    // Ready Wrapped Kebabs tray (2 or 3 with serving_counter)
    readyKebabs: [],
    selectedItem: null, // { type: 'kebab', index } | { type: 'side', id: 'fries'|'cola'|'ayran' }

    // Sides
    fryerReady: 2,
    fryerCooking: false,
    fryerProgress: 0,
    drinks: {
      cola: { ready: true, pouring: false, progress: 0 },
      ayran: { ready: true, pouring: false, progress: 0 }
    },

    // Customers & Thief
    customers: [null, null, null],
    spawnTimer: 1.0,
    thief: { active: false, xRatio: 0.5, elapsed: 0, duration: 6.2 },
    thiefCooldown: 24,
    streetParticles: [],
    lastHits: { customerHits: [], thiefHit: null },

    // Drag & Drop State
    drag: null,

    // Helpers
    getStallTier() {
      if (this.upgrades.stall_tier_2) return 2;
      if (this.upgrades.stall_tier_1) return 1;
      return 0;
    },
    getMeatTrayCap() {
      return this.upgrades.jumbo_tray ? 24 : 12;
    },
    getReadyCap() {
      return this.upgrades.serving_counter ? 3 : 2;
    },
    getGrillCap() {
      return this.upgrades.dual_panini ? 2 : 1;
    },
    getComboMultiplier() {
      if (this.combo <= 1) return 1.0;
      return Math.min(3.0, +(1.0 + (this.combo - 1) * 0.25).toFixed(2));
    },
    canQuickServeCustomer(cust) {
      if (!cust || cust.mood !== 'waiting') return false;
      if (this.selectedItem) {
        if (this.selectedItem.type === 'kebab') return !cust.order.kebabServed;
        if (this.selectedItem.type === 'side') {
          return cust.order.sides.some((s) => !s.served && s.id === this.selectedItem.id);
        }
      }
      // Or if any ready kebab or ready side matches!
      if (!cust.order.kebabServed && this.readyKebabs.length > 0) return true;
      for (const sd of cust.order.sides) {
        if (sd.served) continue;
        if (sd.id === 'fries' && this.fryerReady > 0) return true;
        if ((sd.id === 'cola' || sd.id === 'ayran') && this.drinks[sd.id].ready) return true;
      }
      return false;
    }
  };

  // Expose lightweight debug/QA handle for automated verification without breaking encapsulation
  window.__KEBAB_GAME__ = { state };

  // ==================== DOM REFERENCES ====================
  const el = {
    hudDay: document.getElementById('hudDay'),
    hudClock: document.getElementById('hudClock'),
    clockFill: document.getElementById('clockFill'),
    hudTier: document.getElementById('hudTier'),
    hudCash: document.getElementById('hudCash'),
    hudCombo: document.getElementById('hudCombo'),
    hudViral: document.getElementById('hudViral'),
    hudRating: document.getElementById('hudRating'),
    btnMute: document.getElementById('btnMute'),
    btnHelp: document.getElementById('btnHelp'),
    btnEndShift: document.getElementById('btnEndShift'),

    streetCanvas: document.getElementById('streetCanvas'),
    serveHintBanner: document.getElementById('serveHintBanner'),
    spitCanvas: document.getElementById('spitCanvas'),
    meatTrayLabel: document.getElementById('meatTrayLabel'),
    rawMeatLabel: document.getElementById('rawMeatLabel'),
    btnQuickSlice: document.getElementById('btnQuickSlice'),

    matCanvas: document.getElementById('matCanvas'),
    btnBreadPita: document.getElementById('btnBreadPita'),
    btnBreadLavash: document.getElementById('btnBreadLavash'),
    stockPita: document.getElementById('stockPita'),
    stockLavash: document.getElementById('stockLavash'),
    btnWrap: document.getElementById('btnWrap'),
    btnTrash: document.getElementById('btnTrash'),
    ingGrid: document.getElementById('ingGrid'),
    sauceRow: document.getElementById('sauceRow'),
    paniniRow: document.getElementById('paniniRow'),
    readyRow: document.getElementById('readyRow'),

    fryerStatus: document.getElementById('fryerStatus'),
    fryerBar: document.getElementById('fryerBar'),
    btnFryer: document.getElementById('btnFryer'),
    stockFries: document.getElementById('stockFries'),
    btnServeFries: document.getElementById('btnServeFries'),
    btnCola: document.getElementById('btnCola'),
    colaStatus: document.getElementById('colaStatus'),
    btnAyran: document.getElementById('btnAyran'),
    ayranStatus: document.getElementById('ayranStatus'),
    stockDrink: document.getElementById('stockDrink'),

    dragGhost: document.getElementById('dragGhost'),
    toastArea: document.getElementById('toastArea'),

    titleOverlay: document.getElementById('titleOverlay'),
    btnStartNew: document.getElementById('btnStartNew'),
    btnContinue: document.getElementById('btnContinue'),
    btnTitleHelp: document.getElementById('btnTitleHelp'),
    titleBestInfo: document.getElementById('titleBestInfo'),

    helpOverlay: document.getElementById('helpOverlay'),
    btnCloseHelp: document.getElementById('btnCloseHelp'),

    mgmtOverlay: document.getElementById('mgmtOverlay'),
    mgmtDayTitle: document.getElementById('mgmtDayTitle'),
    mgmtSubLine: document.getElementById('mgmtSubLine'),
    mgmtCashBadge: document.getElementById('mgmtCashBadge'),
    paneLedger: document.getElementById('paneLedger'),
    paneMarket: document.getElementById('paneMarket'),
    paneUpgrades: document.getElementById('paneUpgrades'),
    marketTicker: document.getElementById('marketTicker'),
    marketGrid: document.getElementById('marketGrid'),
    btnAutoRestock: document.getElementById('btnAutoRestock'),
    upgradeCats: document.getElementById('upgradeCats'),
    upgradeGrid: document.getElementById('upgradeGrid'),
    btnToMarket: document.getElementById('btnToMarket'),
    btnNextDay: document.getElementById('btnNextDay')
  };

  let activeUpgradeCat = 'all';

  // ==================== UTILITIES ====================
  function yen(n) {
    const sign = n < 0 ? '-' : '';
    return `${sign}¥${Math.abs(Math.round(n)).toLocaleString()}`;
  }

  function toast(msg, kind = '') {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.textContent = msg;
    el.toastArea.appendChild(div);
    setTimeout(() => div.remove(), 2400);
  }

  function resetStock() {
    state.stock = {};
    D.STOCK_ITEMS.forEach((it) => {
      state.stock[it.id] = it.startStock;
    });
  }

  function resetTodayLedger() {
    state.today = {
      kebabSales: 0,
      sideSales: 0,
      tips: 0,
      thiefBounty: 0,
      thiefLoss: 0,
      restockSpent: 0,
      rent: D.STALL_TIERS[state.getStallTier()].rent,
      served: 0,
      perfects: 0,
      angryLeft: 0,
      viralTriggers: 0
    };
  }

  // ==================== SAVE / LOAD (localStorage) ====================
  function saveGame() {
    try {
      const payload = {
        day: state.day,
        cash: Math.round(state.cash),
        rating: +state.rating.toFixed(2),
        totalServedAllTime: state.totalServedAllTime,
        bestDayProfit: state.bestDayProfit,
        upgrades: state.upgrades,
        stock: state.stock,
        marketEventIdx: state.marketEventIdx,
        muted: Audio.isMuted()
      };
      localStorage.setItem(D.SAVE_KEY, JSON.stringify(payload));
    } catch (e) {
      // ignore quota errors
    }
  }

  function loadSaveRaw() {
    try {
      const raw = localStorage.getItem(D.SAVE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function applySave(saved) {
    state.day = saved.day || 1;
    state.cash = typeof saved.cash === 'number' ? saved.cash : 2000;
    state.rating = typeof saved.rating === 'number' ? saved.rating : 4.0;
    state.totalServedAllTime = saved.totalServedAllTime || 0;
    state.bestDayProfit = saved.bestDayProfit || 0;
    state.upgrades = saved.upgrades || {};
    resetStock();
    if (saved.stock) {
      Object.keys(saved.stock).forEach((k) => {
        state.stock[k] = saved.stock[k];
      });
    }
    state.marketEventIdx = saved.marketEventIdx || 0;
    if (saved.muted) {
      Audio.setMuted(true);
      el.btnMute.textContent = '🔇';
    }
  }

  function refreshTitleSaveUI() {
    const saved = loadSaveRaw();
    if (saved && (saved.day > 1 || saved.totalServedAllTime > 0 || Object.keys(saved.upgrades || {}).length > 0)) {
      const tier = saved.upgrades?.stall_tier_2 ? 2 : (saved.upgrades?.stall_tier_1 ? 1 : 0);
      el.btnContinue.classList.remove('hidden');
      el.btnContinue.textContent = `📂 つづきから営業（DAY ${saved.day} / ${yen(saved.cash)}）`;
      el.titleBestInfo.classList.remove('hidden');
      el.titleBestInfo.textContent = `セーブデータ: ${D.STALL_TIERS[tier].name} • ★${(saved.rating || 4.0).toFixed(1)} • 累計提供 ${saved.totalServedAllTime || 0}食`;
    } else {
      el.btnContinue.classList.add('hidden');
      el.titleBestInfo.classList.add('hidden');
    }
  }

  // ==================== START DAY / SHIFT LOOP ====================
  function startNewGame() {
    state.day = 1;
    state.cash = 2000;
    state.rating = 4.0;
    state.totalServedAllTime = 0;
    state.bestDayProfit = 0;
    state.upgrades = {};
    resetStock();
    state.marketEventIdx = Math.floor(Math.random() * D.MARKET_EVENTS.length);
    saveGame();
    startDayShift();
  }

  function startDayShift() {
    Audio.unlock();
    Audio.startBGM();
    state.mode = 'PLAYING';
    state.shiftElapsed = 0;
    state.closingSoon = false;
    state.combo = 0;
    state.maxComboToday = 0;
    state.viralTimer = 0;
    state.viralFeed = [];
    Audio.setFever(false);

    resetTodayLedger();

    // Sync station slots with upgrades
    const grillCap = state.getGrillCap();
    state.grillSlots = new Array(grillCap).fill(null);
    state.readyKebabs = [];
    state.selectedItem = null;
    state.assembly = { bread: null, meat: 0, toppings: [], sauce: null };
    state.wrapAnim = 0;
    state.meatTray = Math.min(state.getMeatTrayCap(), Math.min(state.stock.meat, 6));
    if (state.stock.meat >= state.meatTray) {
      state.stock.meat -= state.meatTray;
    }

    state.fryerReady = Math.min(state.stock.fries, 2);
    if (state.stock.fries >= state.fryerReady) state.stock.fries -= state.fryerReady;
    state.fryerCooking = false;
    state.fryerProgress = 0;

    state.drinks.cola = { ready: state.stock.drink > 0, pouring: false, progress: 0 };
    state.drinks.ayran = { ready: state.stock.drink > 1, pouring: false, progress: 0 };
    if (state.drinks.cola.ready) state.stock.drink--;
    if (state.drinks.ayran.ready) state.stock.drink--;

    state.customers = [null, null, null];
    state.spawnTimer = 0.6;
    state.thief = { active: false, xRatio: 0.5, elapsed: 0, duration: 6.2 };
    state.thiefCooldown = 18 + Math.random() * 14;
    state.streetParticles = [];

    el.titleOverlay.classList.add('hidden');
    el.mgmtOverlay.classList.add('hidden');

    buildIngredientButtons();
    updateAllCounterUI();
    updateHUD();
    toast(`🌙 DAY ${state.day} 深夜営業スタート！`, 'good');
  }

  // ==================== BUILD DYNAMIC INGREDIENT & SAUCE BUTTONS ====================
  function buildIngredientButtons() {
    // Ingredients: Meat add + standard toppings + unlocked VIP toppings
    el.ingGrid.innerHTML = '';

    // 1) Meat button (pulls from shaved meatTray)
    const meatBtn = document.createElement('button');
    meatBtn.type = 'button';
    meatBtn.className = 'ing-btn meat-add-btn';
    meatBtn.dataset.ing = 'meat';
    meatBtn.innerHTML = `<span class="ico">🥩</span><span class="lbl">肉乗せ</span><span class="stk" id="ingStkMeat">${state.meatTray}</span>`;
    meatBtn.addEventListener('click', () => addMeatToMat());
    el.ingGrid.appendChild(meatBtn);

    D.TOPPINGS.forEach((tp) => {
      if (tp.reqUpgrade && !state.upgrades[tp.reqUpgrade]) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ing-btn${tp.reqUpgrade ? ' vip-btn' : ''}`;
      btn.dataset.ing = tp.id;
      const stk = tp.stockId === 'fries_tray' ? state.fryerReady : (state.stock[tp.stockId] || 0);
      btn.innerHTML = `<span class="ico">${tp.icon}</span><span class="lbl">${tp.short}</span><span class="stk" id="ingStk_${tp.id}">${stk}</span>`;
      btn.addEventListener('click', () => addToppingToMat(tp.id));
      el.ingGrid.appendChild(btn);
    });

    // Squeeze Sauce Bottles
    el.sauceRow.innerHTML = '';
    D.SAUCES.forEach((sc) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sauce-btn sauce-${sc.id}`;
      btn.dataset.sauce = sc.id;
      btn.innerHTML = `<span class="ico">${sc.icon}</span><span class="lbl">${sc.short.slice(0, 5)}</span>`;
      btn.addEventListener('click', () => addSauceToMat(sc.id));
      el.sauceRow.appendChild(btn);
    });
  }

  // ==================== DONER SPIT SLICING ====================
  function shaveMeat(amount = 1, x = null, y = null) {
    if (state.mode !== 'PLAYING') return;
    const cap = state.getMeatTrayCap();
    if (state.meatTray >= cap) {
      return;
    }
    if (state.stock.meat <= 0) {
      toast('🥩 ケバブ肉の在庫切れ！営業後に市場で仕入れよう', 'warn');
      Audio.sfxError();
      return;
    }
    const mult = state.upgrades.double_spit ? 2 : 1;
    const add = Math.min(amount * mult, cap - state.meatTray, state.stock.meat);
    if (add <= 0) return;

    state.meatTray += add;
    state.stock.meat -= add;
    Audio.sfxSlice();

    const rect = el.spitCanvas.getBoundingClientRect();
    const px = x != null ? x : rect.width * 0.5;
    const py = y != null ? y : rect.height * 0.42;

    for (let i = 0; i < 4 + add * 2; i++) {
      state.spitParticles.push({
        kind: 'meat',
        x: px + (Math.random() - 0.5) * 28,
        y: py + (Math.random() - 0.5) * 18,
        vx: (Math.random() - 0.5) * 80,
        vy: 30 + Math.random() * 90,
        rot: Math.random() * 6,
        vrot: (Math.random() - 0.5) * 8,
        life: 0.65,
        maxLife: 0.65
      });
    }
    for (let i = 0; i < 3; i++) {
      state.spitParticles.push({
        kind: 'spark',
        x: px,
        y: py,
        vx: (Math.random() - 0.5) * 110,
        vy: -30 - Math.random() * 60,
        life: 0.35,
        maxLife: 0.35
      });
    }
    updateAllCounterUI();
  }

  // ==================== ASSEMBLY MAT COOKING ====================
  function selectBread(breadType) {
    if (state.mode !== 'PLAYING' || state.wrapAnim > 0) return;
    Audio.unlock();
    if (state.assembly.bread) {
      toast('すでに生地がまな板に乗っています（作り直すには🗑️捨てる）');
      return;
    }
    if ((state.stock[breadType] || 0) <= 0) {
      toast(`${breadType === 'pita' ? '🫓ピタパン' : '🌯ラップ生地'}が在庫切れ！`, 'warn');
      Audio.sfxError();
      return;
    }
    state.stock[breadType]--;
    state.assembly = { bread: breadType, meat: 0, toppings: [], sauce: null };
    Audio.sfxPlop(0);
    spawnMatBurst('#f5deb3', 8);
    updateAllCounterUI();
  }

  function addMeatToMat() {
    if (state.mode !== 'PLAYING' || state.wrapAnim > 0) return;
    if (!state.assembly.bread) {
      toast('先に 🫓ピタ か 🌯ラップ を選んでください！', 'warn');
      Audio.sfxError();
      return;
    }
    if (state.assembly.meat >= 2) {
      toast('肉増し×2がマックスです！');
      return;
    }
    if (state.meatTray <= 0) {
      toast('トレーが空です！左の回転グリルで肉を削いで！', 'warn');
      Audio.sfxError();
      return;
    }
    state.meatTray--;
    state.assembly.meat++;
    Audio.sfxPlop(state.assembly.meat + 1);
    Audio.sfxSizzle(0.14);
    spawnMatBurst('#c85a24', 10);
    updateAllCounterUI();
  }

  function addToppingToMat(toppingId) {
    if (state.mode !== 'PLAYING' || state.wrapAnim > 0) return;
    if (!state.assembly.bread) {
      toast('先に 🫓ピタ か 🌯ラップ を選んでください！', 'warn');
      Audio.sfxError();
      return;
    }
    if (state.assembly.toppings.includes(toppingId)) return;
    const tp = D.TOPPINGS.find((x) => x.id === toppingId);
    if (!tp) return;

    if (tp.stockId === 'fries_tray') {
      if (state.fryerReady <= 0) {
        toast('揚げたてポテトがありません！右のフライヤーで揚げて！', 'warn');
        Audio.sfxError();
        return;
      }
      state.fryerReady--;
    } else {
      if ((state.stock[tp.stockId] || 0) <= 0) {
        toast(`${tp.icon}${tp.name}が在庫切れ！`, 'warn');
        Audio.sfxError();
        return;
      }
      state.stock[tp.stockId]--;
    }

    state.assembly.toppings.push(toppingId);
    Audio.sfxPlop(2 + state.assembly.toppings.length);
    spawnMatBurst(tp.color, 10);
    updateAllCounterUI();
  }

  function addSauceToMat(sauceId) {
    if (state.mode !== 'PLAYING' || state.wrapAnim > 0) return;
    if (!state.assembly.bread) {
      toast('先に 🫓ピタ か 🌯ラップ を選んでください！', 'warn');
      Audio.sfxError();
      return;
    }
    if (state.stock.sauce <= 0) {
      toast('🧴 ソースの在庫切れ！', 'warn');
      Audio.sfxError();
      return;
    }
    if (!state.assembly.sauce) {
      state.stock.sauce--;
    }
    state.assembly.sauce = sauceId;
    const sc = D.SAUCES.find((x) => x.id === sauceId);
    Audio.sfxSquirt();
    spawnMatBurst(sc ? sc.color : '#fff', state.upgrades.premium_sauces ? 18 : 11);
    updateAllCounterUI();
  }

  function spawnMatBurst(color, count = 10) {
    const rect = el.matCanvas.getBoundingClientRect();
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.52;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 90;
      state.matParticles.push({
        x: cx + (Math.random() - 0.5) * 30,
        y: cy + (Math.random() - 0.5) * 18,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 20,
        color,
        size: 3 + Math.random() * 4,
        life: 0.42,
        maxLife: 0.42
      });
    }
  }

  function trashAssembly() {
    if (!state.assembly.bread) return;
    state.assembly = { bread: null, meat: 0, toppings: [], sauce: null };
    Audio.sfxError();
    updateAllCounterUI();
  }

  function wrapKebab() {
    if (state.mode !== 'PLAYING' || state.wrapAnim > 0) return;
    if (!state.assembly.bread || state.assembly.meat <= 0) {
      toast('生地とお肉を乗せてから巻いてください！', 'warn');
      Audio.sfxError();
      return;
    }
    if (state.readyKebabs.length >= state.getReadyCap()) {
      toast('お渡しトレーがいっぱいです！お客さんに渡すかグリルへ！', 'warn');
      Audio.sfxError();
      return;
    }

    const finished = {
      id: Date.now() + Math.random(),
      bread: state.assembly.bread,
      meat: state.assembly.meat,
      toppings: [...state.assembly.toppings],
      sauce: state.assembly.sauce,
      grilled: false,
      burnt: false
    };
    state.readyKebabs.push(finished);
    state.selectedItem = { type: 'kebab', index: state.readyKebabs.length - 1 };
    state.assembly = { bread: null, meat: 0, toppings: [], sauce: null };
    state.wrapAnim = 0.42;
    Audio.sfxFoilWrap();
    updateAllCounterUI();
  }

  // ==================== PANINI GRILL ====================
  function moveKebabToGrill(readyIdx) {
    const kebab = state.readyKebabs[readyIdx];
    if (!kebab || kebab.grilled || kebab.burnt) return;
    const emptySlot = state.grillSlots.findIndex((s) => s === null);
    if (emptySlot === -1) {
      toast('パニーニグリルが満杯です！', 'warn');
      Audio.sfxError();
      return;
    }
    state.readyKebabs.splice(readyIdx, 1);
    if (state.selectedItem?.type === 'kebab') state.selectedItem = null;
    state.grillSlots[emptySlot] = {
      kebab,
      progress: 0,
      dinged: false
    };
    Audio.sfxSizzle(0.35);
    updateAllCounterUI();
  }

  function pullFromGrill(slotIdx) {
    const slot = state.grillSlots[slotIdx];
    if (!slot) {
      // If clicking empty grill slot while a ready kebab is selected, place it on grill!
      if (state.selectedItem?.type === 'kebab') {
        moveKebabToGrill(state.selectedItem.index);
      } else if (state.readyKebabs.length > 0) {
        const idx = state.readyKebabs.findIndex((k) => !k.grilled && !k.burnt);
        if (idx >= 0) moveKebabToGrill(idx);
      }
      return;
    }
    // Burnt -> discard!
    if (slot.progress >= 1.0) {
      state.grillSlots[slotIdx] = null;
      toast('🔥 焦げたケバブを廃棄しました！', 'warn');
      Audio.sfxError();
      updateAllCounterUI();
      return;
    }
    if (state.readyKebabs.length >= state.getReadyCap()) {
      toast('お渡しトレーに空きを作ってから取り出して！', 'warn');
      Audio.sfxError();
      return;
    }
    const k = slot.kebab;
    if (slot.progress >= 0.55) {
      k.grilled = true;
      toast('🔥 カリッと黄金パニーニ完成！チップ+30%！', 'good');
    }
    state.grillSlots[slotIdx] = null;
    state.readyKebabs.push(k);
    state.selectedItem = { type: 'kebab', index: state.readyKebabs.length - 1 };
    Audio.sfxPlop(5);
    updateAllCounterUI();
  }

  // ==================== SIDE STATIONS (FRYER & DRINKS) ====================
  function startFryer() {
    if (state.mode !== 'PLAYING' || state.fryerCooking) return;
    if (state.fryerReady >= 5) {
      toast('ポテト保温器がいっぱいです！');
      return;
    }
    if (state.stock.fries <= 0) {
      toast('🍟 冷凍ポテトの在庫切れ！', 'warn');
      Audio.sfxError();
      return;
    }
    state.stock.fries--;
    state.fryerCooking = true;
    state.fryerProgress = 0;
    Audio.sfxSizzle(0.4);
    updateAllCounterUI();
  }

  function clickDrink(drinkId) {
    if (state.mode !== 'PLAYING') return;
    const d = state.drinks[drinkId];
    if (d.ready) {
      // Toggle select or instant serve to first matching customer!
      const matchIdx = state.customers.findIndex(
        (c) => c && c.mood === 'waiting' && c.order.sides.some((s) => !s.served && s.id === drinkId)
      );
      if (state.selectedItem?.type === 'side' && state.selectedItem.id === drinkId) {
        state.selectedItem = null;
      } else if (matchIdx >= 0 && state.customers.filter((c) => c && c.mood === 'waiting' && c.order.sides.some((s) => !s.served && s.id === drinkId)).length === 1) {
        // Super smooth UX: if exactly one customer wants this drink, clicking it again OR right away serves!
        serveSideToCustomer(matchIdx, drinkId);
        return;
      } else {
        state.selectedItem = { type: 'side', id: drinkId };
      }
      updateAllCounterUI();
      return;
    }
    if (d.pouring) return;
    if (state.stock.drink <= 0) {
      toast('🥤 ドリンク原液が在庫切れ！', 'warn');
      Audio.sfxError();
      return;
    }
    state.stock.drink--;
    d.pouring = true;
    d.progress = 0;
    Audio.sfxPour();
    updateAllCounterUI();
  }

  function clickServeFries() {
    if (state.mode !== 'PLAYING') return;
    if (state.fryerReady <= 0) {
      startFryer();
      return;
    }
    const matching = state.customers
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c && c.mood === 'waiting' && c.order.sides.some((s) => !s.served && s.id === 'fries'));
    if (matching.length === 1) {
      serveSideToCustomer(matching[0].i, 'fries');
      return;
    }
    if (state.selectedItem?.type === 'side' && state.selectedItem.id === 'fries') {
      state.selectedItem = null;
    } else {
      state.selectedItem = { type: 'side', id: 'fries' };
    }
    updateAllCounterUI();
  }

  // ==================== CUSTOMER ORDER GENERATOR ====================
  function spawnCustomer() {
    const emptySlots = [];
    for (let i = 0; i < 3; i++) {
      if (!state.customers[i]) emptySlots.push(i);
    }
    if (emptySlots.length === 0) return;

    const slotIdx = emptySlots[Math.floor(Math.random() * emptySlots.length)];

    // Weighted customer archetype roll (Neon sign & Viral boost VIP frequency!)
    const pool = D.CUSTOMERS.map((c) => {
      let w = c.weight;
      if (c.isVip) {
        if (state.day === 1 && state.today.served < 2) w = 4; // Let player warm up first 2 customers
        if (state.upgrades.neon_sign) w *= 1.5;
        if (state.viralTimer > 0) w *= 0.6; // Already viral
      }
      return { c, w };
    });
    const totalW = pool.reduce((s, p) => s + p.w, 0);
    let r = Math.random() * totalW;
    let archetype = pool[0].c;
    for (const p of pool) {
      r -= p.w;
      if (r <= 0) {
        archetype = p.c;
        break;
      }
    }

    // Build Order scaled smoothly by Day & Unlocked Upgrades
    const bread = archetype.prefBread[Math.floor(Math.random() * archetype.prefBread.length)];
    const meat = Math.random() < archetype.doubleMeatChance ? 2 : 1;
    const sauce = archetype.prefSauce[Math.floor(Math.random() * archetype.prefSauce.length)];

    const baseToppings = ['cabbage', 'tomato', 'pickles'];
    if (state.day >= 2 || Math.random() < 0.25) baseToppings.push('fries');

    const wantTopCount = archetype.isVip
      ? 3
      : Math.min(3, 1 + Math.floor(Math.random() * (state.day >= 2 ? 3 : 2)));

    const shuffled = [...baseToppings].sort(() => Math.random() - 0.5);
    const toppings = shuffled.slice(0, wantTopCount);

    // VIP unlocked specialty toppings!
    if (state.upgrades.vip_cheese && (archetype.isVip || Math.random() < 0.35)) {
      if (!toppings.includes('cheese')) toppings.push('cheese');
    }
    if (state.upgrades.vip_wagyu && (archetype.isVip || Math.random() < 0.28)) {
      if (!toppings.includes('wagyu')) toppings.push('wagyu');
    }

    // Want Panini Grilled if player owns dual_panini or Day 2+
    const wantGrilled = state.upgrades.dual_panini && Math.random() < 0.35;

    // Optional Side Orders (Fries / Cola / Ayran)
    const sides = [];
    if (Math.random() < archetype.prefSideChance) {
      if (Math.random() < 0.55) {
        sides.push({ id: archetype.prefDrink, served: false });
      } else {
        sides.push({ id: 'fries', served: false });
      }
      if ((archetype.isVip || archetype.id === 'macho') && Math.random() < 0.45) {
        const second = sides[0].id === 'fries' ? archetype.prefDrink : 'fries';
        sides.push({ id: second, served: false });
      }
    }

    let maxPat = archetype.patience;
    if (state.upgrades.turkish_lamps) maxPat *= 1.25;
    if (state.upgrades.staff_mina) maxPat *= 1.15;
    if (state.day === 1) maxPat *= 1.15; // Friendly Day 1 pacing

    state.customers[slotIdx] = {
      id: Date.now() + Math.random(),
      archetype,
      patience: maxPat,
      maxPatience: maxPat,
      mood: 'waiting', // 'waiting' | 'happy' | 'ok' | 'angry'
      reactionText: null,
      leaveTimer: 0,
      slideOffset: slotIdx === 0 ? -90 : (slotIdx === 2 ? 90 : -70),
      seed: Math.random() * 10,
      kebabAccuracy: 1,
      order: {
        kebab: { bread, meat, toppings, sauce, wantGrilled },
        kebabServed: false,
        sides
      }
    };
  }

  // ==================== SERVING & SCORING ENGINE ====================
  function scoreKebabMatch(made, want) {
    let points = 0;
    let maxPoints = 0;

    // Bread (20 pts)
    maxPoints += 20;
    if (made.bread === want.bread) points += 20;
    else points += 8;

    // Meat (25 pts)
    maxPoints += 25;
    if (made.meat === want.meat) points += 25;
    else if (made.meat > want.meat) points += 22; // generous extra meat!
    else points += 12;

    // Toppings (15 pts each)
    want.toppings.forEach((t) => {
      maxPoints += 15;
      if (made.toppings.includes(t)) points += 15;
    });
    // Small penalty for unwanted extra toppings
    made.toppings.forEach((t) => {
      if (!want.toppings.includes(t)) points -= 5;
    });

    // Sauce (20 pts)
    maxPoints += 20;
    if (made.sauce === want.sauce) points += 20;
    else if (made.sauce) points += 6;

    // Grilled request
    if (want.wantGrilled) {
      maxPoints += 15;
      if (made.grilled) points += 15;
    }

    const ratio = Math.max(0.2, Math.min(1, points / Math.max(1, maxPoints)));
    const isExact =
      made.bread === want.bread &&
      made.meat >= want.meat &&
      made.sauce === want.sauce &&
      want.toppings.every((t) => made.toppings.includes(t)) &&
      (!want.wantGrilled || made.grilled);

    return { ratio, isExact };
  }

  function calculateKebabBasePrice(kebab) {
    const tierBonus = D.STALL_TIERS[state.getStallTier()].priceBonus;
    let price = 750 + tierBonus;
    if (kebab.meat >= 2) price += 250;
    price += kebab.toppings.length * 45;
    if (kebab.toppings.includes('cheese')) price += 550;
    if (kebab.toppings.includes('wagyu')) price += 950;
    if (state.upgrades.double_spit) price += 100;
    if (state.upgrades.secret_spice) price += 180;
    return price;
  }

  function serveKebabToCustomer(custIdx, readyIdx) {
    const cust = state.customers[custIdx];
    const kebab = state.readyKebabs[readyIdx];
    if (!cust || !kebab || cust.mood !== 'waiting') return false;
    if (cust.order.kebabServed) {
      toast('このお客さんはすでにケバブ受取済みです！');
      return false;
    }
    if (kebab.burnt) {
      toast('「焦げてるよ！」焦げたケバブは提供できません！', 'warn');
      Audio.sfxError();
      return false;
    }

    // Consume kebab
    state.readyKebabs.splice(readyIdx, 1);
    if (state.selectedItem?.type === 'kebab') state.selectedItem = null;

    const { ratio, isExact } = scoreKebabMatch(kebab, cust.order.kebab);
    cust.order.kebabServed = true;
    cust.kebabAccuracy = isExact ? 1.0 : ratio;
    cust.kebabCrisped = kebab.grilled;
    cust.kebabSauced = !!kebab.sauce;
    cust.kebabBasePay = Math.round(calculateKebabBasePrice(kebab) * (isExact ? 1.0 : (0.65 + ratio * 0.35)));

    // Refresh patience slightly if sides remain
    cust.patience = Math.min(cust.maxPatience, cust.patience + cust.maxPatience * 0.25);

    const hit = state.lastHits.customerHits.find((h) => h.idx === custIdx);
    const fxX = hit ? hit.rect.x + hit.rect.w * 0.5 : el.streetCanvas.getBoundingClientRect().width * (0.2 + custIdx * 0.3);
    const fxY = hit ? hit.rect.y + 42 : 90;

    // Pay kebab base immediately
    state.cash += cust.kebabBasePay;
    state.today.kebabSales += cust.kebabBasePay;
    spawnStreetCoins(fxX, fxY, 3);

    checkCustomerOrderComplete(custIdx, fxX, fxY);
    updateAllCounterUI();
    updateHUD();
    return true;
  }

  function serveSideToCustomer(custIdx, sideId) {
    const cust = state.customers[custIdx];
    if (!cust || cust.mood !== 'waiting') return false;
    const item = cust.order.sides.find((s) => !s.served && s.id === sideId);
    if (!item) {
      toast('このお客さんはそのサイドを注文していません！', 'warn');
      Audio.sfxError();
      return false;
    }

    if (sideId === 'fries') {
      if (state.fryerReady <= 0) return false;
      state.fryerReady--;
    } else {
      if (!state.drinks[sideId].ready) return false;
      state.drinks[sideId].ready = false;
      if (state.upgrades.auto_drinks && state.stock.drink > 0) {
        state.stock.drink--;
        state.drinks[sideId].pouring = true;
        state.drinks[sideId].progress = 0;
      }
    }

    if (state.selectedItem?.type === 'side' && state.selectedItem.id === sideId) {
      state.selectedItem = null;
    }

    item.served = true;
    const sideInfo = D.SIDES.find((s) => s.id === sideId);
    const pay = sideInfo ? sideInfo.price : 280;
    state.cash += pay;
    state.today.sideSales += pay;
    cust.patience = Math.min(cust.maxPatience, cust.patience + cust.maxPatience * 0.2);

    const hit = state.lastHits.customerHits.find((h) => h.idx === custIdx);
    const fxX = hit ? hit.rect.x + hit.rect.w * 0.5 : el.streetCanvas.getBoundingClientRect().width * (0.2 + custIdx * 0.3);
    const fxY = hit ? hit.rect.y + 42 : 90;

    Audio.sfxCoin(2);
    spawnStreetCoins(fxX, fxY, 2);
    spawnStreetText(fxX, fxY - 12, `+${yen(pay)}`, '#7dd3fc', 14);

    checkCustomerOrderComplete(custIdx, fxX, fxY);
    updateAllCounterUI();
    updateHUD();
    return true;
  }

  function checkCustomerOrderComplete(custIdx, fxX, fxY) {
    const cust = state.customers[custIdx];
    if (!cust) return;
    const allSidesDone = cust.order.sides.every((s) => s.served);
    if (!cust.order.kebabServed || !allSidesDone) {
      Audio.sfxCoin(2);
      return;
    }

    // FULL ORDER COMPLETED!
    const patRatio = cust.patience / cust.maxPatience;
    const isPerfect = cust.kebabAccuracy >= 0.99;

    state.today.served++;
    state.totalServedAllTime++;

    if (isPerfect) {
      state.combo++;
      state.today.perfects++;
      state.maxComboToday = Math.max(state.maxComboToday, state.combo);
    } else if (cust.kebabAccuracy >= 0.72) {
      state.combo = Math.max(1, state.combo);
    } else {
      state.combo = 0;
    }

    const comboMult = state.getComboMultiplier();
    Audio.setFever(state.combo >= 4 || state.viralTimer > 0);

    // Tip Calculation!
    let tipRate = isPerfect ? (0.22 + patRatio * 0.24) : (cust.kebabAccuracy * 0.14);
    if (cust.kebabCrisped) tipRate += 0.30; // Panini Crisp +30%!
    if (state.upgrades.jumbo_tray) tipRate += 0.10;
    if (state.upgrades.premium_sauces && cust.kebabSauced) tipRate += 0.15;
    if (state.viralTimer > 0) tipRate *= 1.65;

    const tip = Math.round((cust.kebabBasePay || 750) * tipRate * cust.archetype.tipMult * comboMult);
    state.cash += tip;
    state.today.tips += tip;

    // Rating Shift
    const ratingDelta = isPerfect ? 0.08 : (cust.kebabAccuracy >= 0.7 ? 0.02 : -0.05);
    state.rating = Math.max(1.0, Math.min(5.0, state.rating + ratingDelta));

    // Customer Reaction & VIP Viral Trigger!
    const t = cust.archetype;
    if (isPerfect) {
      cust.mood = 'happy';
      cust.reactionText = t.happyLines[Math.floor(Math.random() * t.happyLines.length)];
      Audio.sfxCoin(Math.min(6, 2 + state.combo));
      spawnStreetCoins(fxX, fxY, 5 + Math.min(state.combo, 5));
      spawnStreetText(fxX, fxY - 26, `PERFECT! +${yen(cust.kebabBasePay + tip)}`, '#fde047', 16);
      if (state.combo >= 2) {
        spawnStreetText(fxX, fxY - 48, `🔥 COMBO ×${comboMult.toFixed(2)}!`, '#ff7ac6', 14);
      }

      // VIP Influencer Viral Surge!
      if (t.isVip && patRatio >= 0.35) {
        triggerViralSurge();
      }
    } else {
      cust.mood = 'ok';
      cust.reactionText = t.okLines[Math.floor(Math.random() * t.okLines.length)];
      Audio.sfxCoin(2);
      spawnStreetText(fxX, fxY - 22, `GOOD +${yen(cust.kebabBasePay + tip)}`, '#a7f3d0', 14);
    }

    cust.leaveTimer = 1.45;
  }

  function triggerViralSurge() {
    state.viralTimer = 18;
    state.today.viralTriggers++;
    Audio.sfxViral();
    Audio.setFever(true);
    toast('📱 VIP動画が大バズり!! 18秒間 客足急増＆チップ超アップ!!', 'viral');
    // Immediately fill empty slots with excited customers!
    spawnCustomer();
    spawnCustomer();
  }

  // ==================== THIEF BONK ====================
  function bonkThief(hitRect) {
    if (!state.thief.active) return;
    state.thief.active = false;
    const bounty = state.upgrades.security_cam ? D.THIEF.bounty * 2 : D.THIEF.bounty;
    state.cash += bounty;
    state.today.thiefBounty += bounty;
    Audio.sfxBonk();

    const bx = hitRect ? hitRect.x + hitRect.w * 0.5 : el.streetCanvas.getBoundingClientRect().width * 0.5;
    const by = hitRect ? hitRect.y + 40 : 120;
    state.streetParticles.push({ kind: 'bonk', x: bx, y: by, vx: 0, vy: -15, life: 0.75, maxLife: 0.75 });
    spawnStreetCoins(bx, by, 6);
    spawnStreetText(bx, by - 36, `泥棒撃退! +${yen(bounty)}`, '#fde047', 16);
    toast(`💥 食い逃げ泥棒を撃退！報奨金 ${yen(bounty)} ゲット！`, 'good');
    updateHUD();
  }

  // ==================== STREET PARTICLES ====================
  function spawnStreetCoins(x, y, count = 4) {
    for (let i = 0; i < count; i++) {
      state.streetParticles.push({
        kind: 'coin',
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 130,
        vy: -95 - Math.random() * 90,
        seed: Math.random() * 10,
        life: 0.95,
        maxLife: 0.95
      });
    }
  }

  function spawnStreetText(x, y, text, color = '#fde047', size = 15) {
    state.streetParticles.push({
      kind: 'text',
      x,
      y,
      vx: 0,
      vy: -36,
      text,
      color,
      size,
      life: 1.35,
      maxLife: 1.35
    });
  }

  // ==================== CLICK / TAP ON STREET WINDOW ====================
  function handleStreetClick(clientX, clientY) {
    if (state.mode !== 'PLAYING') return;
    Audio.unlock();
    const rect = el.streetCanvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    // 1. Check Thief first (highest priority!)
    const th = state.lastHits.thiefHit;
    if (th && x >= th.x && x <= th.x + th.w && y >= th.y && y <= th.y + th.h) {
      bonkThief(th);
      return;
    }

    // 2. Check Customers
    for (const ch of state.lastHits.customerHits) {
      const r = ch.rect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        attemptServeCustomer(ch.idx);
        return;
      }
    }
  }

  function attemptServeCustomer(custIdx) {
    const cust = state.customers[custIdx];
    if (!cust || cust.mood !== 'waiting') return;

    // If an item is explicitly selected, try serving that first
    if (state.selectedItem) {
      if (state.selectedItem.type === 'kebab') {
        if (serveKebabToCustomer(custIdx, state.selectedItem.index)) return;
      } else if (state.selectedItem.type === 'side') {
        if (serveSideToCustomer(custIdx, state.selectedItem.id)) return;
      }
    }

    // Smart Fallback: pick best matching ready kebab if customer still needs kebab
    if (!cust.order.kebabServed && state.readyKebabs.length > 0) {
      let bestIdx = 0;
      let bestScore = -1;
      state.readyKebabs.forEach((k, idx) => {
        if (k.burnt) return;
        const sc = scoreKebabMatch(k, cust.order.kebab).ratio;
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = idx;
        }
      });
      if (bestScore >= 0) {
        serveKebabToCustomer(custIdx, bestIdx);
        return;
      }
    }

    // Smart Fallback: serve any ready side they ordered!
    for (const sd of cust.order.sides) {
      if (sd.served) continue;
      if (sd.id === 'fries' && state.fryerReady > 0) {
        serveSideToCustomer(custIdx, 'fries');
        return;
      }
      if ((sd.id === 'cola' || sd.id === 'ayran') && state.drinks[sd.id].ready) {
        serveSideToCustomer(custIdx, sd.id);
        return;
      }
    }

    toast('渡せる完成品がありません！まな板でケバブを巻くかサイドを準備しよう', 'warn');
  }

  // ==================== END-OF-DAY & MANAGEMENT MODAL ====================
  function endDayShift() {
    if (state.mode !== 'PLAYING') return;
    state.mode = 'MGMT';
    Audio.setFever(false);

    const tierInfo = D.STALL_TIERS[state.getStallTier()];
    state.today.rent = tierInfo.rent;
    state.cash -= state.today.rent;

    const gross = state.today.kebabSales + state.today.sideSales + state.today.tips + state.today.thiefBounty;
    const netProfit = gross - state.today.thiefLoss - state.today.rent;
    if (netProfit > state.bestDayProfit) state.bestDayProfit = netProfit;

    // Roll tomorrow's market fluctuation!
    state.marketEventIdx = (state.marketEventIdx + 1 + Math.floor(Math.random() * (D.MARKET_EVENTS.length - 1))) % D.MARKET_EVENTS.length;

    saveGame();
    openManagementModal('ledger');
  }

  function openManagementModal(tab = 'ledger') {
    el.toastArea.innerHTML = '';
    el.mgmtOverlay.classList.remove('hidden');
    const tierInfo = D.STALL_TIERS[state.getStallTier()];
    el.mgmtDayTitle.textContent = `🌙 DAY ${state.day} 営業終了！`;
    el.mgmtSubLine.textContent = `${tierInfo.name} • 評価 ★${state.rating.toFixed(1)}`;
    el.mgmtCashBadge.textContent = yen(state.cash);
    el.btnNextDay.textContent = `🌙 次の夜の営業へ (DAY ${state.day + 1})`;

    renderLedgerPane();
    renderMarketPane();
    renderUpgradesPane();
    switchMgmtTab(tab);
  }

  function switchMgmtTab(tab) {
    document.querySelectorAll('.mgmt-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    el.paneLedger.classList.toggle('active', tab === 'ledger');
    el.paneMarket.classList.toggle('active', tab === 'market');
    el.paneUpgrades.classList.toggle('active', tab === 'upgrades');
  }

  function renderLedgerPane() {
    const t = state.today;
    const gross = t.kebabSales + t.sideSales + t.tips + t.thiefBounty;
    const net = gross - t.thiefLoss - t.rent;
    const perfRate = t.served > 0 ? Math.round((t.perfects / t.served) * 100) : 0;

    el.paneLedger.innerHTML = `
      <div class="ledger-wrap">
        <div class="receipt-box">
          <div class="receipt-title">🧾 本日の営業日報（DAY ${state.day}）</div>
          <div class="receipt-row pos"><span>🌯 ケバブ売上</span><span>+${yen(t.kebabSales)}</span></div>
          <div class="receipt-row pos"><span>🍟 サイド・ドリンク売上</span><span>+${yen(t.sideSales)}</span></div>
          <div class="receipt-row pos"><span>✨ チップ・コンボ報酬</span><span>+${yen(t.tips)}</span></div>
          ${t.thiefBounty > 0 ? `<div class="receipt-row pos"><span>💥 泥棒撃退ボーナス</span><span>+${yen(t.thiefBounty)}</span></div>` : ''}
          ${t.thiefLoss > 0 ? `<div class="receipt-row neg"><span>🚨 泥棒盗難被害</span><span>-${yen(t.thiefLoss)}</span></div>` : ''}
          <div class="receipt-row neg"><span>🏠 屋台場所代・光熱費</span><span>-${yen(t.rent)}</span></div>
          <div class="receipt-total">
            <span>純利益（本日収支）</span>
            <span style="color:${net >= 0 ? '#059669' : '#dc2626'}">${net >= 0 ? '+' : ''}${yen(net)}</span>
          </div>
        </div>
        <div class="stats-panel">
          <div class="stat-card"><span class="k">🍽️ 提供できたお客さん</span><span class="v">${t.served}人</span></div>
          <div class="stat-card"><span class="k">🎯 完璧提供率</span><span class="v">${perfRate}%</span></div>
          <div class="stat-card"><span class="k">🔥 最大コンボ</span><span class="v">${state.maxComboToday} COMBO</span></div>
          <div class="stat-card"><span class="k">📱 SNSバズ発生回数</span><span class="v">${t.viralTriggers}回</span></div>
          <div class="stat-card"><span class="k">⭐ 現在の店舗評価</span><span class="v">★${state.rating.toFixed(1)} / 5.0</span></div>
        </div>
      </div>
    `;
  }

  function getPackPrice(item) {
    const ev = D.MARKET_EVENTS[state.marketEventIdx] || D.MARKET_EVENTS[0];
    const mod = ev.mods[item.id] || 1.0;
    return {
      mod,
      price: Math.round(item.basePrice * item.pack * mod)
    };
  }

  function renderMarketPane() {
    const ev = D.MARKET_EVENTS[state.marketEventIdx] || D.MARKET_EVENTS[0];
    el.marketTicker.textContent = ev.headline;
    el.marketGrid.innerHTML = '';

    D.STOCK_ITEMS.forEach((item) => {
      if (item.reqUpgrade && !state.upgrades[item.reqUpgrade]) return;
      const cur = state.stock[item.id] || 0;
      const { mod, price } = getPackPrice(item);
      const pct = Math.min(100, Math.round((cur / (item.minRec * 1.5)) * 100));
      const isLow = cur < item.minRec * 0.5;
      const tagClass = mod < 0.99 ? 'cheap' : (mod > 1.01 ? 'high' : 'flat');
      const tagText = mod < 0.99 ? `${Math.round((1 - mod) * 100)}% OFF!` : (mod > 1.01 ? `+${Math.round((mod - 1) * 100)}%` : '通常相場');

      const card = document.createElement('div');
      card.className = 'market-item';
      card.innerHTML = `
        <div class="market-item-head">
          <span>${item.icon} ${item.name}</span>
          <span class="price-tag ${tagClass}">${tagText}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:#cbd5e1;">
          <span>在庫: <strong style="color:${isLow ? '#fca5a5' : '#fde047'}">${cur}${item.unit}</strong></span>
          <span>推奨: ${item.minRec}${item.unit}</span>
        </div>
        <div class="stock-meter"><div class="stock-meter-fill ${isLow ? 'low' : ''}" style="width:${pct}%"></div></div>
        <button class="buy-pack-btn" type="button" ${state.cash < price ? 'disabled' : ''}>
          +${item.pack}${item.unit} 仕入れる（${yen(price)}）
        </button>
      `;
      card.querySelector('.buy-pack-btn').addEventListener('click', () => {
        if (state.cash < price) return;
        state.cash -= price;
        state.stock[item.id] = (state.stock[item.id] || 0) + item.pack;
        Audio.sfxRegister();
        saveGame();
        el.mgmtCashBadge.textContent = yen(state.cash);
        renderMarketPane();
        renderUpgradesPane();
        updateHUD();
      });
      el.marketGrid.appendChild(card);
    });
  }

  function autoRestockRecommended() {
    let boughtPacks = 0;
    let totalCost = 0;
    for (const item of D.STOCK_ITEMS) {
      if (item.reqUpgrade && !state.upgrades[item.reqUpgrade]) continue;
      while ((state.stock[item.id] || 0) < item.minRec) {
        const { price } = getPackPrice(item);
        if (state.cash < price) break;
        state.cash -= price;
        state.stock[item.id] = (state.stock[item.id] || 0) + item.pack;
        boughtPacks++;
        totalCost += price;
      }
    }
    if (boughtPacks > 0) {
      Audio.sfxRegister();
      toast(`📦 不足食材を${boughtPacks}パック一括補充しました（${yen(totalCost)}）`, 'good');
      saveGame();
      el.mgmtCashBadge.textContent = yen(state.cash);
      renderMarketPane();
      renderUpgradesPane();
      updateHUD();
    } else {
      toast('すでに推奨在庫を満たしているか、資金が不足しています');
    }
  }

  function renderUpgradesPane() {
    el.upgradeGrid.innerHTML = '';
    const ownedCount = Object.keys(state.upgrades).filter((k) => state.upgrades[k]).length;
    document.getElementById('tabUpgrades').textContent = `🏪 屋台改装(${ownedCount}/${D.UPGRADES.length})`;

    D.UPGRADES.forEach((u) => {
      if (activeUpgradeCat !== 'all' && u.cat !== activeUpgradeCat) return;
      const owned = !!state.upgrades[u.id];
      const prereqMissing = u.reqUpgrade && !state.upgrades[u.reqUpgrade];
      const canAfford = state.cash >= u.price;

      const card = document.createElement('div');
      card.className = `upg-card${owned ? ' owned' : ''}${prereqMissing ? ' locked' : ''}`;
      card.innerHTML = `
        <div>
          <div class="upg-head">
            <div class="upg-ico">${u.icon}</div>
            <div>
              <div class="upg-name">${u.name}</div>
              <div class="upg-short">${u.short}</div>
            </div>
          </div>
          <div class="upg-desc" style="margin-top:6px;">${u.desc}</div>
        </div>
        <button class="upg-buy-btn ${owned ? 'owned-btn' : ''}" type="button" ${owned || prereqMissing || !canAfford ? 'disabled' : ''}>
          ${owned ? '✅ 設置済み' : prereqMissing ? '🔒 先に前段階の改装が必要' : `🛒 購入する（${yen(u.price)}）`}
        </button>
      `;

      if (!owned && !prereqMissing) {
        card.querySelector('.upg-buy-btn').addEventListener('click', () => {
          if (state.cash < u.price) return;
          state.cash -= u.price;
          state.upgrades[u.id] = true;
          // Gift starter stock when unlocking VIP menus!
          if (u.id === 'vip_cheese') state.stock.cheese = (state.stock.cheese || 0) + 8;
          if (u.id === 'vip_wagyu') state.stock.wagyu = (state.stock.wagyu || 0) + 6;

          Audio.sfxRegister();
          toast(`✨ ${u.name} を設置しました！`, 'good');
          saveGame();
          const tierInfo = D.STALL_TIERS[state.getStallTier()];
          el.mgmtSubLine.textContent = `${tierInfo.name} • 評価 ★${state.rating.toFixed(1)}`;
          el.mgmtCashBadge.textContent = yen(state.cash);
          renderUpgradesPane();
          renderMarketPane();
          updateHUD();
        });
      }
      el.upgradeGrid.appendChild(card);
    });
  }

  // ==================== UI SYNC ====================
  function updateHUD() {
    el.hudDay.textContent = `DAY ${state.day}`;
    const frac = Math.min(1, state.shiftElapsed / D.SHIFT_SECONDS);
    // 19:00 -> 03:00 (8 hours = 480 in-game mins)
    const minsTotal = Math.floor(frac * 480);
    const hr = (19 + Math.floor(minsTotal / 60)) % 24;
    const mn = Math.floor((minsTotal % 60) / 5) * 5;
    el.hudClock.textContent = `${String(hr).padStart(2, '0')}:${String(mn).padStart(2, '0')}`;
    el.clockFill.style.width = `${(frac * 100).toFixed(1)}%`;

    const tierInfo = D.STALL_TIERS[state.getStallTier()];
    el.hudTier.textContent = tierInfo.name;
    el.hudCash.textContent = yen(state.cash);
    el.hudRating.textContent = state.rating.toFixed(1);

    if (state.combo >= 2) {
      el.hudCombo.classList.remove('hidden');
      el.hudCombo.textContent = `🔥 ${state.combo} COMBO ×${state.getComboMultiplier().toFixed(2)}`;
    } else {
      el.hudCombo.classList.add('hidden');
    }

    if (state.viralTimer > 0) {
      el.hudViral.classList.remove('hidden');
      el.hudViral.textContent = `📱 バズ拡散中 ${Math.ceil(state.viralTimer)}s`;
    } else {
      el.hudViral.classList.add('hidden');
    }
  }

  function updateAllCounterUI() {
    // Spit meta
    el.meatTrayLabel.textContent = `トレー ${state.meatTray}/${state.getMeatTrayCap()}`;
    el.rawMeatLabel.textContent = `🥩${state.stock.meat}`;

    // Bread stocks & active state
    el.stockPita.textContent = state.stock.pita;
    el.stockLavash.textContent = state.stock.lavash;
    el.btnBreadPita.classList.toggle('active', state.assembly.bread === 'pita');
    el.btnBreadLavash.classList.toggle('active', state.assembly.bread === 'lavash');
    el.btnWrap.disabled = !state.assembly.bread || state.assembly.meat <= 0 || state.wrapAnim > 0;

    // Ingredient buttons state
    const meatStkEl = document.getElementById('ingStkMeat');
    if (meatStkEl) meatStkEl.textContent = state.meatTray;
    const meatBtn = el.ingGrid.querySelector('[data-ing="meat"]');
    if (meatBtn) {
      meatBtn.classList.toggle('added', state.assembly.meat > 0);
      meatBtn.classList.toggle('out-of-stock', state.meatTray <= 0);
    }

    D.TOPPINGS.forEach((tp) => {
      const stkEl = document.getElementById(`ingStk_${tp.id}`);
      const btn = el.ingGrid.querySelector(`[data-ing="${tp.id}"]`);
      if (!stkEl || !btn) return;
      const stk = tp.stockId === 'fries_tray' ? state.fryerReady : (state.stock[tp.stockId] || 0);
      stkEl.textContent = stk;
      btn.classList.toggle('added', state.assembly.toppings.includes(tp.id));
      btn.classList.toggle('out-of-stock', stk <= 0);
    });

    // Sauce selected highlight
    el.sauceRow.querySelectorAll('.sauce-btn').forEach((b) => {
      b.classList.toggle('selected', state.assembly.sauce === b.dataset.sauce);
    });

    // Panini Grill Slots
    el.paniniRow.innerHTML = '';
    state.grillSlots.forEach((slot, idx) => {
      const div = document.createElement('div');
      div.className = 'grill-slot';
      if (!slot) {
        div.innerHTML = `<span>🔥 空きグリル</span>`;
      } else {
        const pct = Math.min(100, Math.round(slot.progress * 100));
        const isBurnt = slot.progress >= 1.0;
        const isCrisp = !isBurnt && slot.progress >= 0.55;
        div.classList.add('filled');
        if (isCrisp) div.classList.add('crisp');
        if (isBurnt) div.classList.add('burnt');
        div.innerHTML = `
          <div style="font-weight:900;font-size:10px;">${isBurnt ? '💀 焦げた!捨てる' : isCrisp ? '✨ カリ焼完成!' : '🔥 焼き中...'}</div>
          <div class="grill-bar">
            <div class="grill-bar-sweet"></div>
            <div class="grill-bar-fill" style="width:${pct}%;background:${isBurnt ? '#ef4444' : isCrisp ? '#fde047' : '#f97316'}"></div>
          </div>
        `;
      }
      div.addEventListener('click', () => pullFromGrill(idx));
      el.paniniRow.appendChild(div);
    });

    // Ready Serving Tray Slots
    el.readyRow.innerHTML = '';
    const cap = state.getReadyCap();
    for (let i = 0; i < cap; i++) {
      const k = state.readyKebabs[i];
      const div = document.createElement('div');
      div.className = 'ready-slot';
      if (!k) {
        div.innerHTML = `<span>空き</span>`;
      } else {
        const isSel = state.selectedItem?.type === 'kebab' && state.selectedItem.index === i;
        div.classList.add('filled');
        if (isSel) div.classList.add('selected');
        if (k.grilled) div.classList.add('crisped');

        const topIcons = k.toppings.map((id) => D.TOPPINGS.find((x) => x.id === id)?.icon || '').join('');
        const sauceIcon = k.sauce ? (D.SAUCES.find((x) => x.id === k.sauce)?.icon || '') : '';
        div.innerHTML = `
          <div class="ready-badges">${k.bread === 'pita' ? '🫓' : '🌯'}🥩${k.meat >= 2 ? '×2' : ''}${topIcons}${sauceIcon}</div>
          <div class="ready-sub">${k.grilled ? '🔥カリ焼+30%' : 'ホイル包済'}</div>
          ${!k.grilled ? `<button type="button" class="ready-grill-mini" title="パニーニグリルで焼く">🔥焼</button>` : ''}
        `;

        const grillBtn = div.querySelector('.ready-grill-mini');
        if (grillBtn) {
          grillBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            moveKebabToGrill(i);
          });
        }

        div.addEventListener('pointerdown', (e) => {
          if (e.target.closest('.ready-grill-mini')) return;
          beginDrag(e, { type: 'kebab', index: i }, `${k.bread === 'pita' ? '🫓' : '🌯'} 完成ケバブ`);
        });
        div.addEventListener('click', () => {
          state.selectedItem = { type: 'kebab', index: i };
          updateAllCounterUI();
        });
      }
      el.readyRow.appendChild(div);
    }

    // Fryer & Drinks
    el.fryerStatus.textContent = `準備 ${state.fryerReady}`;
    el.stockFries.textContent = state.stock.fries;
    el.fryerBar.style.width = `${state.fryerCooking ? Math.round(state.fryerProgress * 100) : 0}%`;
    el.btnFryer.disabled = state.fryerCooking || state.fryerReady >= 5;
    el.btnServeFries.classList.toggle('selected', state.selectedItem?.type === 'side' && state.selectedItem.id === 'fries');

    ['cola', 'ayran'].forEach((id) => {
      const d = state.drinks[id];
      const btn = id === 'cola' ? el.btnCola : el.btnAyran;
      const st = id === 'cola' ? el.colaStatus : el.ayranStatus;
      btn.classList.toggle('ready', d.ready);
      btn.classList.toggle('selected', state.selectedItem?.type === 'side' && state.selectedItem.id === id);
      st.textContent = d.ready ? '準備OK!' : d.pouring ? `注ぎ中 ${Math.round(d.progress * 100)}%` : 'タップで注ぐ';
    });
    el.stockDrink.textContent = state.stock.drink;

    // Show serve hint banner when player has a selected ready item
    const showHint = !!state.selectedItem && state.customers.some((c) => c && c.mood === 'waiting');
    el.serveHintBanner.classList.toggle('hidden', !showHint);
  }

  // ==================== DRAG & DROP TO CUSTOMERS ====================
  function beginDrag(e, item, label) {
    if (state.mode !== 'PLAYING') return;
    state.drag = {
      item,
      label,
      startX: e.clientX,
      startY: e.clientY,
      moved: false
    };
    state.selectedItem = item;
  }

  window.addEventListener('pointermove', (e) => {
    if (!state.drag) return;
    const dx = e.clientX - state.drag.startX;
    const dy = e.clientY - state.drag.startY;
    if (!state.drag.moved && Math.hypot(dx, dy) > 10) {
      state.drag.moved = true;
      el.dragGhost.textContent = state.drag.label;
      el.dragGhost.classList.remove('hidden');
    }
    if (state.drag.moved) {
      el.dragGhost.style.left = `${e.clientX}px`;
      el.dragGhost.style.top = `${e.clientY}px`;
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!state.drag) return;
    const drag = state.drag;
    state.drag = null;
    el.dragGhost.classList.add('hidden');
    if (!drag.moved) return;

    // Check drop on Street Canvas Customer!
    const rect = el.streetCanvas.getBoundingClientRect();
    if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      for (const ch of state.lastHits.customerHits) {
        const r = ch.rect;
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          if (drag.item.type === 'kebab') serveKebabToCustomer(ch.idx, drag.item.index);
          else if (drag.item.type === 'side') serveSideToCustomer(ch.idx, drag.item.id);
          return;
        }
      }
    }

    // Check drop on Panini Grill!
    if (drag.item.type === 'kebab') {
      const gRect = el.paniniRow.getBoundingClientRect();
      if (e.clientX >= gRect.left && e.clientX <= gRect.right && e.clientY >= gRect.top && e.clientY <= gRect.bottom) {
        moveKebabToGrill(drag.item.index);
      }
    }
  });

  // ==================== INPUT WIRING ====================
  function bindEvents() {
    // Street click/tap
    el.streetCanvas.addEventListener('pointerdown', (e) => {
      handleStreetClick(e.clientX, e.clientY);
    });

    // Spit swipe/drag/hold slicing
    el.spitCanvas.addEventListener('pointerdown', (e) => {
      if (state.mode !== 'PLAYING') return;
      Audio.unlock();
      state.slicingPointer = true;
      const rect = el.spitCanvas.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      state.lastSlicePt = pt;
      state.knifeTrail = [pt];
      shaveMeat(1, pt.x, pt.y);
    });

    window.addEventListener('pointermove', (e) => {
      if (!state.slicingPointer || state.mode !== 'PLAYING') return;
      const rect = el.spitCanvas.getBoundingClientRect();
      const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      state.knifeTrail.push(pt);
      if (state.knifeTrail.length > 10) state.knifeTrail.shift();
      if (state.lastSlicePt) {
        const dist = Math.hypot(pt.x - state.lastSlicePt.x, pt.y - state.lastSlicePt.y);
        state.sliceAccum += dist * (state.upgrades.electric_slicer ? 2.5 : 1.0);
        if (state.sliceAccum >= 44) {
          state.sliceAccum = 0;
          shaveMeat(1, pt.x, pt.y);
        }
      }
      state.lastSlicePt = pt;
    });

    window.addEventListener('pointerup', () => {
      state.slicingPointer = false;
      state.lastSlicePt = null;
    });

    el.btnQuickSlice.addEventListener('click', () => {
      Audio.unlock();
      shaveMeat(state.upgrades.electric_slicer ? 2 : 1);
    });

    // Assembly Mat swipe to wrap!
    el.matCanvas.addEventListener('pointerdown', (e) => {
      if (state.mode !== 'PLAYING') return;
      state.matSwipeStart = { x: e.clientX, y: e.clientY };
    });
    el.matCanvas.addEventListener('pointerup', (e) => {
      if (!state.matSwipeStart) return;
      const d = Math.hypot(e.clientX - state.matSwipeStart.x, e.clientY - state.matSwipeStart.y);
      state.matSwipeStart = null;
      if (d > 28 && state.assembly.bread && state.assembly.meat > 0) {
        wrapKebab();
      }
    });

    // Buttons
    el.btnBreadPita.addEventListener('click', () => selectBread('pita'));
    el.btnBreadLavash.addEventListener('click', () => selectBread('lavash'));
    el.btnWrap.addEventListener('click', () => wrapKebab());
    el.btnTrash.addEventListener('click', () => trashAssembly());

    el.btnFryer.addEventListener('click', () => startFryer());
    el.btnServeFries.addEventListener('click', () => clickServeFries());
    el.btnServeFries.addEventListener('pointerdown', (e) => {
      if (state.fryerReady > 0) beginDrag(e, { type: 'side', id: 'fries' }, '🍟 揚げたてポテト');
    });

    el.btnCola.addEventListener('click', () => clickDrink('cola'));
    el.btnCola.addEventListener('pointerdown', (e) => {
      if (state.drinks.cola.ready) beginDrag(e, { type: 'side', id: 'cola' }, '🥤 コーラ');
    });

    el.btnAyran.addEventListener('click', () => clickDrink('ayran'));
    el.btnAyran.addEventListener('pointerdown', (e) => {
      if (state.drinks.ayran.ready) beginDrag(e, { type: 'side', id: 'ayran' }, '🥛 アイラン');
    });

    // HUD Buttons
    el.btnMute.addEventListener('click', () => {
      Audio.setMuted(!Audio.isMuted());
      el.btnMute.textContent = Audio.isMuted() ? '🔇' : '🔊';
      saveGame();
    });
    el.btnHelp.addEventListener('click', () => el.helpOverlay.classList.remove('hidden'));
    el.btnTitleHelp.addEventListener('click', () => el.helpOverlay.classList.remove('hidden'));
    el.btnCloseHelp.addEventListener('click', () => el.helpOverlay.classList.add('hidden'));
    el.btnEndShift.addEventListener('click', () => {
      if (state.mode === 'PLAYING') endDayShift();
    });

    // Title Screen
    el.btnStartNew.addEventListener('click', () => startNewGame());
    el.btnContinue.addEventListener('click', () => {
      const saved = loadSaveRaw();
      if (saved) applySave(saved);
      startDayShift();
    });

    // Management Modal Tabs & Actions
    document.querySelectorAll('.mgmt-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMgmtTab(btn.dataset.tab));
    });
    el.btnToMarket.addEventListener('click', () => {
      const onMarket = el.paneMarket.classList.contains('active');
      switchMgmtTab(onMarket ? 'upgrades' : 'market');
    });
    el.btnAutoRestock.addEventListener('click', () => autoRestockRecommended());
    el.btnNextDay.addEventListener('click', () => {
      state.day++;
      saveGame();
      startDayShift();
    });

    el.upgradeCats.querySelectorAll('.cat-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        activeUpgradeCat = pill.dataset.cat;
        el.upgradeCats.querySelectorAll('.cat-pill').forEach((p) => p.classList.toggle('active', p === pill));
        renderUpgradesPane();
      });
    });

    // Desktop Speedrunner Keyboard Shortcuts!
    window.addEventListener('keydown', (e) => {
      if (state.mode !== 'PLAYING') return;
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); shaveMeat(1); }
      else if (k === '1') selectBread('pita');
      else if (k === '2') selectBread('lavash');
      else if (k === 'm') addMeatToMat();
      else if (k === '3') addToppingToMat('cabbage');
      else if (k === '4') addToppingToMat('tomato');
      else if (k === '5') addToppingToMat('pickles');
      else if (k === '6') addToppingToMat('fries');
      else if (k === '7' && state.upgrades.vip_cheese) addToppingToMat('cheese');
      else if (k === '8' && state.upgrades.vip_wagyu) addToppingToMat('wagyu');
      else if (k === 'q') addSauceToMat('garlic');
      else if (k === 'w') addSauceToMat('chili');
      else if (k === 'e') addSauceToMat('yogurt');
      else if (k === 'r') wrapKebab();
      else if (k === 'g') {
        const readyIdx = state.readyKebabs.findIndex((x) => !x.grilled && !x.burnt);
        if (readyIdx >= 0) moveKebabToGrill(readyIdx);
        else pullFromGrill(0);
      }
      else if (k === 'f') clickServeFries();
      else if (k === 'c') clickDrink('cola');
      else if (k === 'a') clickDrink('ayran');
      else if (k === 'z') attemptServeCustomer(0);
      else if (k === 'x') attemptServeCustomer(1);
      else if (k === 'v') attemptServeCustomer(2);
    });
  }

  // ==================== MAIN SIMULATION TICK ====================
  let lastTs = performance.now();
  let uiSyncAccum = 0;

  function update(dt, nowSec) {
    // Always spin spit & animate ambient steam!
    state.spitAngle += dt * (state.upgrades.electric_slicer ? 2.8 : 1.45);
    if (Math.random() < dt * 8) {
      const rect = el.spitCanvas.getBoundingClientRect();
      if (rect.width > 10) {
        state.spitParticles.push({
          kind: 'steam',
          x: rect.width * (0.3 + Math.random() * 0.4),
          y: rect.height * (0.25 + Math.random() * 0.35),
          vx: (Math.random() - 0.5) * 14,
          vy: -28 - Math.random() * 20,
          size: 4 + Math.random() * 5,
          life: 0.9,
          maxLife: 0.9
        });
      }
    }

    // Fade knife trail
    if (!state.slicingPointer && state.knifeTrail.length > 0) {
      state.knifeTrail.shift();
    }

    // Update Spit Particles
    for (let i = state.spitParticles.length - 1; i >= 0; i--) {
      const p = state.spitParticles[i];
      p.life -= dt;
      if (p.life <= 0) { state.spitParticles.splice(i, 1); continue; }
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.kind === 'meat') {
        p.vy += 260 * dt;
        p.rot += p.vrot * dt;
      }
    }

    // Update Mat Particles & Wrap Anim
    if (state.wrapAnim > 0) {
      state.wrapAnim = Math.max(0, state.wrapAnim - dt);
      if (state.wrapAnim === 0) updateAllCounterUI();
    }
    for (let i = state.matParticles.length - 1; i >= 0; i--) {
      const p = state.matParticles[i];
      p.life -= dt;
      if (p.life <= 0) { state.matParticles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
    }

    // Update Street Particles
    for (let i = state.streetParticles.length - 1; i >= 0; i--) {
      const p = state.streetParticles[i];
      p.life -= dt;
      if (p.life <= 0) { state.streetParticles.splice(i, 1); continue; }
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.kind === 'coin') p.vy += 320 * dt;
    }

    if (state.mode !== 'PLAYING') return;

    // --- SHIFT CLOCK ---
    state.shiftElapsed += dt;
    if (state.shiftElapsed >= D.SHIFT_SECONDS) {
      endDayShift();
      return;
    }

    // --- HOLD-TO-SLICE CONTINUOUSLY ---
    if (state.slicingPointer) {
      state.sliceAccum += dt * (state.upgrades.electric_slicer ? 135 : 58);
      if (state.sliceAccum >= 44) {
        state.sliceAccum = 0;
        shaveMeat(1);
      }
    }

    // --- UPGRADE AUTOMATION & STAFF HELPERS ---
    if (state.upgrades.electric_slicer) {
      state.electricAutoTimer += dt;
      if (state.electricAutoTimer >= 4.2 && state.meatTray < state.getMeatTrayCap() && state.stock.meat > 0) {
        state.electricAutoTimer = 0;
        shaveMeat(1);
      }
    }
    if (state.upgrades.staff_hasan) {
      state.hasanTimer += dt;
      if (state.hasanTimer >= 2.8 && state.meatTray < state.getMeatTrayCap() && state.stock.meat > 0) {
        state.hasanTimer = 0;
        shaveMeat(1);
      }
    }
    if (state.upgrades.staff_mina) {
      state.minaTimer += dt;
      if (state.minaTimer >= 4.0) {
        state.minaTimer = 0;
        // Mina auto-serves ready drinks to any waiting customer who ordered them!
        for (let i = 0; i < 3; i++) {
          const c = state.customers[i];
          if (!c || c.mood !== 'waiting') continue;
          const wantDrink = c.order.sides.find((s) => !s.served && (s.id === 'cola' || s.id === 'ayran'));
          if (wantDrink && state.drinks[wantDrink.id].ready) {
            serveSideToCustomer(i, wantDrink.id);
            break;
          }
        }
      }
    }

    // --- PANINI GRILL PROGRESSION ---
    let grillChanged = false;
    const grillSpeed = state.upgrades.dual_panini ? 0.18 : 0.14;
    state.grillSlots.forEach((slot) => {
      if (!slot) return;
      const prev = slot.progress;
      slot.progress += dt * grillSpeed;
      if (!slot.dinged && slot.progress >= 0.55) {
        slot.dinged = true;
        Audio.sfxGrillDing();
      }
      if (prev < 1.0 && slot.progress >= 1.0) {
        Audio.sfxError();
        toast('🔥 パニーニが焦げてしまった！タップで廃棄！', 'warn');
      }
      grillChanged = true;
    });

    // --- FRYER PROGRESSION & AUTO-FRYER ---
    if (state.fryerCooking) {
      const frySpeed = state.upgrades.auto_fryer ? 0.52 : 0.28;
      state.fryerProgress += dt * frySpeed;
      if (state.fryerProgress >= 1) {
        state.fryerCooking = false;
        state.fryerProgress = 0;
        state.fryerReady = Math.min(5, state.fryerReady + 2);
        Audio.sfxGrillDing();
        updateAllCounterUI();
      } else {
        el.fryerBar.style.width = `${Math.round(state.fryerProgress * 100)}%`;
      }
    } else if (state.upgrades.auto_fryer && state.fryerReady <= 1 && state.stock.fries > 0) {
      startFryer();
    }

    // --- DRINKS POURING & AUTO-DISPENSER ---
    ['cola', 'ayran'].forEach((id) => {
      const d = state.drinks[id];
      if (d.pouring) {
        const spd = state.upgrades.auto_drinks ? 3.5 : 1.05;
        d.progress += dt * spd;
        if (d.progress >= 1) {
          d.pouring = false;
          d.ready = true;
          d.progress = 0;
          updateAllCounterUI();
        }
      } else if (state.upgrades.auto_drinks && !d.ready && state.stock.drink > 0) {
        state.stock.drink--;
        d.pouring = true;
        d.progress = 0;
      }
    });

    // --- VIRAL RUSH TIMER & LIVESTREAM COMMENTS ---
    if (state.viralTimer > 0) {
      state.viralTimer = Math.max(0, state.viralTimer - dt);
      if (state.viralTimer === 0) {
        Audio.setFever(state.combo >= 4);
      }
      state.viralFeedTimer -= dt;
      if (state.viralFeedTimer <= 0) {
        state.viralFeedTimer = 0.85;
        const rect = el.streetCanvas.getBoundingClientRect();
        state.viralFeed.push({
          text: D.VIRAL_COMMENTS[Math.floor(Math.random() * D.VIRAL_COMMENTS.length)],
          y: rect.height - 28,
          life: 3.1
        });
      }
    }
    for (let i = state.viralFeed.length - 1; i >= 0; i--) {
      const f = state.viralFeed[i];
      f.life -= dt;
      f.y -= 34 * dt;
      if (f.life <= 0) state.viralFeed.splice(i, 1);
    }

    // --- CUSTOMER SPAWNING & PATIENCE ---
    const tierCfg = D.STALL_TIERS[state.getStallTier()];
    const activeCount = state.customers.filter(Boolean).length;
    const spawnMult = tierCfg.spawnRate * (state.upgrades.neon_sign ? 1.25 : 1) * (state.viralTimer > 0 ? 1.9 : 1);
    state.spawnTimer -= dt * spawnMult;
    if (state.spawnTimer <= 0 && activeCount < 3) {
      spawnCustomer();
      state.spawnTimer = Math.max(2.2, 6.2 - state.day * 0.35 + Math.random() * 2.2);
    }

    for (let i = 0; i < 3; i++) {
      const c = state.customers[i];
      if (!c) continue;
      if (Math.abs(c.slideOffset) > 0.5) {
        c.slideOffset *= Math.pow(0.04, dt);
      } else {
        c.slideOffset = 0;
      }

      if (c.mood === 'waiting') {
        c.patience -= dt;
        if (c.patience <= 0) {
          c.mood = 'angry';
          c.reactionText = c.archetype.angryLines[Math.floor(Math.random() * c.archetype.angryLines.length)];
          c.leaveTimer = 1.4;
          state.combo = 0;
          state.today.angryLeft++;
          state.rating = Math.max(1.0, state.rating - 0.14);
          Audio.sfxError();
          Audio.setFever(state.viralTimer > 0);
        }
      } else {
        c.leaveTimer -= dt;
        if (c.leaveTimer <= 0) {
          state.customers[i] = null;
          if (state.customers.every((x) => !x)) state.spawnTimer = Math.min(state.spawnTimer, 0.7);
        }
      }
    }

    // --- SNEAKY THIEF AI ---
    if (!state.thief.active) {
      state.thiefCooldown -= dt;
      if (state.thiefCooldown <= 0 && state.shiftElapsed > 14 && state.shiftElapsed < D.SHIFT_SECONDS - 10) {
        state.thief.active = true;
        state.thief.xRatio = 0.25 + Math.random() * 0.5;
        state.thief.elapsed = 0;
        state.thief.duration = state.upgrades.security_cam ? D.THIEF.stealTime * 1.45 : D.THIEF.stealTime;
        state.thiefCooldown = 24 + Math.random() * 18;
        toast('🚨 食い逃げ泥棒が出現！タップで撃退しろ！', 'warn');
        Audio.sfxError();
      }
    } else {
      state.thief.elapsed += dt;
      if (state.thief.elapsed >= state.thief.duration) {
        state.thief.active = false;
        const stolen = Math.min(Math.max(0, state.cash), D.THIEF.stealAmount);
        state.cash -= stolen;
        state.today.thiefLoss += stolen;
        Audio.sfxError();
        toast(`😱 泥棒にチップ箱から ${yen(stolen)} 盗まれた！`, 'warn');
      }
    }

    // Periodic UI refresh for grill progress / HUD clock
    uiSyncAccum += dt;
    if (uiSyncAccum >= 0.12) {
      uiSyncAccum = 0;
      updateHUD();
      if (grillChanged) updateAllCounterUI();
    }
  }

  function frame(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    const nowSec = ts / 1000;

    update(dt, nowSec);

    state.lastHits = Renderer.renderStreet(el.streetCanvas, state, nowSec);
    Renderer.renderSpit(el.spitCanvas, state, nowSec);
    Renderer.renderMat(el.matCanvas, state, nowSec);

    requestAnimationFrame(frame);
  }

  // ==================== BOOT ====================
  function init() {
    resetStock();
    resetTodayLedger();
    buildIngredientButtons();
    bindEvents();
    refreshTitleSaveUI();
    updateHUD();
    updateAllCounterUI();
    requestAnimationFrame(frame);
  }

  init();
})();
