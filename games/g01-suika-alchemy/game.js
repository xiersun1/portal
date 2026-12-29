/* ============================================================================
 * 星屑アルケミー / Starlight Merge
 * 外部ライブラリなし・通信なし。index.html を開くだけで動きます。
 *
 *  1. Core   : 物理エンジンとゲームルール（DOM に依存しない。Node からも読める）
 *  2. Audio  : WebAudio だけで鳴らすシンセ
 *  3. Art    : 玉・瓶・背景・案内役の絵（すべて Canvas で描画）
 *  4. FX     : 粒子・衝撃波・得点ポップ
 *  5. View   : 画面配置と描画ループ
 *  6. UI     : HUD・アイテム・広告デモ・スキン・メモ
 * ========================================================================== */
'use strict';

const DEV = typeof location !== 'undefined' && new URLSearchParams(location.search).get('dev') === '1';

/* ============================== 1. Core ================================== */
const Core = (() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  /* 瓶の内寸（単位はワールド座標）。y=0 が危険ライン、y=JAR.h が底。 */
  const JAR = { w: 400, h: 470, corner: 48 };
  const HOLD_Y = -48;
  const MAX_TIER = 11;
  /* 添字 = 段階 1..11 */
  const RADII = [0, 15, 20, 26, 32.5, 39.5, 47.5, 56.5, 66.5, 78, 91, 106];
  /* 合成して「できた段階」ごとの基本点 */
  const BASE = [0, 0, 10, 20, 40, 80, 150, 260, 420, 700, 1200, 2000];
  const SUPERNOVA = 5000;
  const MAX_MULT = 10; // コンボ倍率の上限

  const TICK = 1 / 120; // 1ティック
  const SUBS = 4;       // 1ティックあたりのサブステップ（60fps の1フレームで 8 回）

  /* ---------------------------------------------------------------- 物理 -- */
  const STATIC = { im: 0, iI: 0, r: 0, vx: 0, vy: 0, w: 0, dx: 0, dy: 0, touch: 0, tier: 0, id: 0, wall: true };

  class Body {
    constructor(id, tier, x, y, r) {
      this.id = id; this.tier = tier;
      this.x = this.px = x; this.y = this.py = y;
      this.a = this.pa = 0;
      this.vx = 0; this.vy = 0; this.w = 0;
      this.dx = 0; this.dy = 0;
      this.r = r; this.r0 = r; this.R = r; this.growT = 1;
      this.age = 0; this.lock = 0;
      this.reach = 0; // 合成直後だけ、同じ星へ手をのばす残り時間
      this.landed = false; this.touch = 0; this.dead = false;
      this.view = null; // 描画側が使う入れ物
      this.setMass();
    }
    setMass() {
      // 面積比そのままだと大玉が小玉を押しつぶすので、質量差は指数でゆるめる
      const m = Math.pow(this.r / 15, 1.6);
      this.im = 1 / m;
      this.iI = 1 / (0.5 * m * this.r * this.r);
    }
    growTo(R, from) {
      this.R = R; this.r0 = from; this.r = from; this.growT = 0; this.setMass();
    }
  }

  /*
   * 円どうし・円と瓶の衝突を、ソフト制約つきの逐次インパルス法で解く。
   * サブステップごとに「接触検出 → ウォームスタート → 解く → 位置更新 → 押し出し速度を除く」。
   * 最後の一手で押し出しぶんの速度を捨てるので、積み上がっても震えない。
   */
  class World {
    constructor() {
      this.bodies = [];
      this.contacts = new Map();
      this.list = [];
      this.hits = [];
      this.nextId = 10; // 1..3 は壁の接触キーに使う
      this.stamp = 0;
      this.G = 1900;
      this.gx = 0; this.gy = this.G;
      this.restitution = 0.2;
      this.muBall = 0.32; this.muWall = 0.24;
      this.rolling = 0.02;
      this.maxPush = 260;
      const h = TICK / SUBS, omega = TAU * 90, zeta = 10;
      const a1 = 2 * zeta + h * omega, a2 = h * omega * a1, a3 = 1 / (1 + a2);
      this.biasRate = omega / a1; this.massScale = a2 * a3; this.impulseScale = a3;
    }

    add(tier, x, y, r) {
      const b = new Body(this.nextId++, tier, x, y, r);
      this.bodies.push(b); // id 昇順を保つ（接触キーの前提）
      return b;
    }

    remove(b) {
      b.dead = true;
      const i = this.bodies.indexOf(b);
      if (i >= 0) this.bodies.splice(i, 1);
    }

    step() {
      const h = TICK / SUBS, bs = this.bodies;
      for (const b of bs) { b.px = b.x; b.py = b.y; b.pa = b.a; b.touch = 0; }
      for (let s = 0; s < SUBS; s++) this.substep(h);
      for (const [k, c] of this.contacts) {
        if (c.stamp !== this.stamp || c.a.dead || c.b.dead) this.contacts.delete(k);
      }
      for (const b of bs) { b.age += TICK; if (b.lock > 0) b.lock -= TICK; if (b.reach > 0) b.reach -= TICK; }
    }

    touchContact(key, a, b, nx, ny, sep, mu) {
      let c = this.contacts.get(key);
      if (!c) {
        c = { a, b, nx, ny, sep, mu, jn: 0, jt: 0, jr: 0, nm: 0, tm: 0, rm: 0, vn0: 0, bounce: false, stamp: -9 };
        this.contacts.set(key, c);
      }
      const fresh = c.stamp !== this.stamp - 1;
      c.nx = nx; c.ny = ny; c.sep = sep; c.stamp = this.stamp;
      const im = a.im + b.im;
      c.nm = 1 / im;
      c.tm = 1 / (im + a.r * a.r * a.iI + b.r * b.r * b.iI);
      c.rm = 1 / (a.iI + b.iI);
      if (fresh) {
        c.jn = c.jt = c.jr = 0;
        const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        c.vn0 = vn; c.bounce = vn < -110;
        if (vn < -70) {
          this.hits.push({ a, b, speed: -vn, nx, ny, x: a.x + nx * a.r, y: a.y + ny * a.r });
        }
      }
      a.touch++; b.touch++;
      this.list.push(c);
    }

    findContacts() {
      const bs = this.bodies, n = bs.length, M = 1.2;
      const W = JAR.w, H = JAR.h, C = JAR.corner;
      this.list.length = 0;
      for (let i = 0; i < n; i++) {
        const a = bs[i];
        for (let j = i + 1; j < n; j++) {
          const b = bs[j], rr = a.r + b.r + M;
          const dx = b.x - a.x;
          if (dx > rr || dx < -rr) continue;
          const dy = b.y - a.y;
          if (dy > rr || dy < -rr) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rr * rr) continue;
          let d = Math.sqrt(d2), nx, ny;
          if (d > 1e-4) { nx = dx / d; ny = dy / d; } else { nx = 0; ny = 1; d = 0; }
          this.touchContact(a.id * 1048576 + b.id, a, b, nx, ny, d - a.r - b.r, this.muBall);
          if (!a.landed && b.landed) a.landed = true;
          else if (!b.landed && a.landed) b.landed = true;
        }
        /* 壁。左下・右下は丸底の内側に沿わせる。 */
        const base = a.id * 1048576;
        let floor = H - a.y - a.r, left = a.x - a.r, right = W - a.x - a.r;
        if (a.r < C && a.y > H - C && (a.x < C || a.x > W - C)) {
          const cx = a.x < C ? C : W - C, ex = a.x - cx, ey = a.y - (H - C);
          const d = Math.hypot(ex, ey);
          if (d > 1e-4) {
            const sep = C - a.r - d;
            if (sep < M) {
              const nx = ex / d, ny = ey / d;
              // 平らな壁と同じキーを使い、角の出入りでも接触の記憶を保つ
              const key = ny > 0.7071 ? 1 : nx < 0 ? 2 : 3;
              this.touchContact(base + key, a, STATIC, nx, ny, sep, this.muWall);
              if (ny > 0.35) a.landed = true;
            }
            floor = left = right = 99;
          }
        }
        if (floor < M) { this.touchContact(base + 1, a, STATIC, 0, 1, floor, this.muWall); a.landed = true; }
        if (left < M) this.touchContact(base + 2, a, STATIC, -1, 0, left, this.muWall);
        if (right < M) this.touchContact(base + 3, a, STATIC, 1, 0, right, this.muWall);
      }
    }

    solve(useBias, h) {
      const list = this.list, inv = 1 / h;
      for (let i = 0; i < list.length; i++) {
        const c = list[i], a = c.a, b = c.b, nx = c.nx, ny = c.ny;
        /* 摩擦（接線 t = (-ny, nx)） */
        let vx = b.vx - a.vx, vy = b.vy - a.vy;
        const vt = -vx * ny + vy * nx - b.w * b.r - a.w * a.r;
        const mf = c.mu * c.jn;
        const jt = clamp(c.jt - c.tm * vt, -mf, mf), dt = jt - c.jt;
        c.jt = jt;
        a.vx += a.im * dt * ny; a.vy -= a.im * dt * nx; a.w -= a.iI * a.r * dt;
        b.vx -= b.im * dt * ny; b.vy += b.im * dt * nx; b.w -= b.iI * b.r * dt;
        /* 転がり抵抗 */
        const mr = this.rolling * c.jn * (b.r ? Math.min(a.r, b.r) : a.r);
        const jr = clamp(c.jr - c.rm * (b.w - a.w), -mr, mr), dr = jr - c.jr;
        c.jr = jr; a.w -= a.iI * dr; b.w += b.iI * dr;
        /* 法線 */
        vx = b.vx - a.vx; vy = b.vy - a.vy;
        const vn = vx * nx + vy * ny;
        const s = c.sep + (b.dx - a.dx) * nx + (b.dy - a.dy) * ny;
        let bias = 0, ms = 1, is = 0;
        if (s > 0) bias = s * inv;
        else if (useBias) {
          bias = Math.max(this.biasRate * s, -this.maxPush);
          ms = this.massScale; is = this.impulseScale;
        }
        const jn = Math.max(c.jn - c.nm * ms * (vn + bias) - is * c.jn, 0), dn = jn - c.jn;
        c.jn = jn;
        a.vx -= a.im * dn * nx; a.vy -= a.im * dn * ny;
        b.vx += b.im * dn * nx; b.vy += b.im * dn * ny;
      }
    }

    substep(h) {
      const bs = this.bodies, list = this.list;
      this.stamp++;
      for (const b of bs) {
        if (b.growT < 1) {
          b.growT = Math.min(1, b.growT + h / 0.2);
          const e = b.growT * b.growT * (3 - 2 * b.growT); // 出だしを急がせない（隣の小玉をはじき飛ばさないため）
          b.r = lerp(b.r0, b.R, e); b.setMass();
        } else if (b.r !== b.R) { b.r += clamp(b.R - b.r, -20 * h, 20 * h); b.setMass(); }
        b.vx += this.gx * h; b.vy += this.gy * h;
        /* 空気抵抗と、止まりかけのときだけ強めるなだめ減衰 */
        const slow = b.touch > 1 && b.vx * b.vx + b.vy * b.vy < 100;
        const kl = 1 - (slow ? 5 : 0.18) * h, ka = 1 - (slow ? 9 : 0.7) * h;
        b.vx *= kl; b.vy *= kl; b.w *= ka;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > 1700) { b.vx *= 1700 / sp; b.vy *= 1700 / sp; }
        b.dx = b.dy = 0;
      }
      this.findContacts();
      for (const c of list) { // ウォームスタート
        const a = c.a, b = c.b, jx = c.jn * c.nx - c.jt * c.ny, jy = c.jn * c.ny + c.jt * c.nx;
        a.vx -= a.im * jx; a.vy -= a.im * jy; a.w -= a.iI * (a.r * c.jt + c.jr);
        b.vx += b.im * jx; b.vy += b.im * jy; b.w += b.iI * (c.jr - b.r * c.jt);
      }
      for (let k = 0; k < 3; k++) this.solve(true, h);
      for (const b of bs) {
        b.dx = b.vx * h; b.dy = b.vy * h;
        b.x += b.dx; b.y += b.dy; b.a += b.w * h;
      }
      for (let k = 0; k < 2; k++) this.solve(false, h);
      for (const c of list) { // はね返り（ぶつかった瞬間に一度だけ）
        if (!c.bounce || c.jn <= 0) continue;
        c.bounce = false;
        const a = c.a, b = c.b;
        const vn = (b.vx - a.vx) * c.nx + (b.vy - a.vy) * c.ny;
        const j = Math.max(0, c.nm * (-this.restitution * c.vn0 - vn));
        a.vx -= a.im * j * c.nx; a.vy -= a.im * j * c.ny;
        b.vx += b.im * j * c.nx; b.vy += b.im * j * c.ny;
      }
    }

    /* 半径 r の玉を x から落としたとき、最初に触れる位置と相手（ねらい線用） */
    castDown(x, y0, r, skip) {
      const W = JAR.w, H = JAR.h, C = JAR.corner;
      let y = H - r, hit = null;
      if (r < C) {
        const cx = x < C ? C : x > W - C ? W - C : null;
        if (cx !== null) {
          const q = (C - r) * (C - r) - (x - cx) * (x - cx);
          y = H - C + Math.sqrt(Math.max(0, q));
        }
      }
      for (const b of this.bodies) {
        if (b === skip) continue;
        const rr = b.r + r, dx = b.x - x;
        if (Math.abs(dx) >= rr) continue;
        const yy = b.y - Math.sqrt(rr * rr - dx * dx);
        if (yy < y && b.y > y0) { y = Math.max(yy, y0); hit = b; }
      }
      return { y, hit };
    }
  }

  /* ---------------------------------------------------------- 錬成カード -- */
  /* text の | は、行を折り返してよい場所 */
  const RELICS = {
    gravity: { name: '月の引力', max: 3, text: '同じ星どうしが、|そっと引き合う', w: 12 },
    golden:  { name: '黄金比', max: 5, text: 'もらえるスコアが|20%ふえる', w: 10 },
    comet:   { name: '彗星の尾', max: 3, text: 'コンボがつながる時間が|0.4秒のびる', w: 9 },
    oracle:  { name: '星読みの眼', max: 1, text: '次の次に落ちる|星まで見える', w: 7 },
    hour:    { name: '砂時計の守り', max: 2, text: 'あふれてからの猶予が|1秒のびる', w: 8 },
    twin:    { name: '双子星', max: 3, text: '合成のとき12%で|2段とびあがる', w: 10 },
    tiny:    { name: '縮小の秘薬', max: 3, text: '小さな5種類の星が|5%ちぢむ', w: 9 },
    echo:    { name: 'こだま鉱石', max: 1, text: '3コンボごとに|一番小さい星が消える', w: 8 },
    shaker:  { name: '予備のコルク栓', max: 9, text: '星くずシェイクを|1回ふやす', w: 6 },
    tweezer: { name: '銀のピンセット', max: 9, text: '小玉の消去を|1回ふやす', w: 6 },
    pocket:  { name: '錬成ポケット', max: 2, text: 'ホールド交換で28%|手持ちの星が1段育つ', w: 9 },
    magnet2: { name: '大星の引力', max: 2, text: '6段以上の大きな星も|そっと引き合う', w: 8 },
  };
  /* 開始時の並びと、最初に落ちてくる順番 */
  const START = {
    empty: { row: [], queue: [] },
    first: { row: [4, 3, 2, 1, 2, 3, 4], queue: [1, 2, 1, 3, 2, 1] },
    a: { row: [3, 2, 1, 2, 3, 2, 1, 2, 3], queue: [1, 1, 2] },
    b: { row: [2, 1, 2, 3, 4, 3, 2, 1, 2], queue: [1, 1, 3] },
    c: { row: [1, 2, 3, 4, 3, 2, 1], queue: [1, 2, 1] },
  };
  const SMALL = 5;          // 「小玉」= 段階5まで（落ちてくる種類と同じ）
  const MAX_CONTINUES = 2;  // 無料1回 ＋ 広告1回
  const REACH = 38;         // 合成直後の星が同じ星を引き寄せる距離
  const BAND = 52;          // 復活で消す「1段」の高さ

  /* ---------------------------------------------------------- 1プレイ分 -- */
  class Run {
    constructor(opt = {}) {
      this.rng = opt.rng || Math.random;
      this.world = new World();
      this.ev = []; // 描画・音の側が毎フレーム取り出す出来事
      this.t = 0; this.score = 0; this.drops = 0; this.merges = 0; this.top = 0;
      this.combo = 0; this.comboT = 0; this.maxCombo = 0;
      this.relics = {}; this.lv = 0; this.xp = 0; this.need = 22; this.pending = 0;
      this.charges = { shake: 1, erase: 1, cont: 1 };
      this.continues = 0;
      this.danger = 0; this.dangerBody = null; this.over = false; this.grace = 0;
      this.cool = 0; this.shakeT = 0; this.idle = 0; this.echo = 0;
      this.pocket = 0; this.swapped = false;
      this.recent = [];
      this.queue = [];
      const start = START[opt.start] || START.empty;
      this.queue = start.queue.slice();
      while (this.queue.length < 3) this.queue.push(this.pick());
      this.seed(start.row);
    }

    has(id) { return this.relics[id] || 0; }
    get held() { return this.queue[0]; }
    get next() { return this.queue[1]; }
    get next2() { return this.queue[2]; }
    get comboWindow() { return 0.95 + 0.4 * this.has('comet'); }
    get dangerLimit() { return 2.5 + this.has('hour'); }
    radius(t) { return RADII[t] * (t <= SMALL ? 1 - 0.05 * this.has('tiny') : 1); }

    /*
     * 開始時の並び。両側が高く、まんなかが低い「谷」になっているので、
     * 最初の一粒はどこに落としても谷底へ転がり、坂を登るように連鎖する。
     */
    seed(row) {
      let x = (JAR.w - row.reduce((s, t) => s + this.radius(t) * 2, 0)) / 2;
      for (const t of row) {
        const r = this.radius(t), b = this.world.add(t, x + r, JAR.h - r, r);
        b.landed = true; b.age = 9;
        x += r * 2;
      }
    }

    pick() {
      const n = this.drops + this.queue.length;
      const w = n < 5 ? [34, 33, 24, 9, 0] : n < 14 ? [28, 27, 23, 14, 8] : [24, 24, 22, 17, 13];
      /* 瓶が混んできたら、上から届く小玉と同じ種類を少し出やすくする */
      const full = this.fill();
      if (full > 0.62 && this.rng() < 0.3) {
        const open = this.exposed().filter((b) => b.tier <= SMALL);
        if (open.length) return open[(this.rng() * open.length) | 0].tier;
      }
      let t = 1;
      for (let guard = 0; guard < 4; guard++) {
        let r = this.rng() * 100; t = 1;
        for (let i = 0; i < 5; i++) { r -= w[i]; if (r < 0) { t = i + 1; break; } }
        const q = this.recent;
        if (!(q.length >= 2 && q[q.length - 1] === t && q[q.length - 2] === t)) break;
      }
      this.recent.push(t); if (this.recent.length > 4) this.recent.shift();
      return t;
    }

    fill() {
      let top = JAR.h;
      for (const b of this.world.bodies) if (b.landed) top = Math.min(top, b.y - b.r);
      return clamp(1 - top / JAR.h, 0, 1);
    }

    exposed() {
      const out = new Set();
      for (let x = 12; x < JAR.w; x += 16) {
        const h = this.world.castDown(x, -400, 6).hit;
        if (h) out.add(h);
      }
      return [...out];
    }

    drop(x) {
      if (this.over || this.cool > 0 || this.shakeT > 0) return null;
      const t = this.queue.shift(), r = this.radius(t);
      const b = this.world.add(t, clamp(x, r + 0.5, JAR.w - r - 0.5), HOLD_Y, r);
      b.vy = 170;
      b.w = (this.rng() - 0.5) * 1.6;
      if (this.drops === 0) this.guide(b);
      this.drops++;
      this.swapped = false;
      this.queue.push(this.pick());
      this.cool = 0.32;
      this.ev.push({ k: 'drop', b });
      return b;
    }

    /* ホールド：現在の手持ち星をポケットに預ける／入れ替える（1ドロップにつき1回） */
    swapHold() {
      if (this.over || this.shakeT > 0 || this.swapped) return false;
      this.swapped = true;
      if (this.pocket === 0) {
        this.pocket = this.queue.shift();
        this.queue.push(this.pick());
      } else {
        const cur = this.queue[0];
        this.queue[0] = this.pocket;
        this.pocket = cur;
      }
      let boosted = false;
      if (this.has('pocket') && this.queue[0] < SMALL && this.rng() < 0.28 * this.has('pocket')) {
        this.queue[0]++;
        boosted = true;
      }
      this.ev.push({ k: 'hold', pocket: this.pocket, held: this.queue[0], boosted });
      return true;
    }

    /* 最初の一粒だけは、どこから落としても谷底の同じ星へ届くように投げる */
    guide(b) {
      let to = null;
      for (const q of this.world.bodies) {
        if (q !== b && q.tier === b.tier && (!to || Math.abs(q.x - b.x) < Math.abs(to.x - b.x))) to = q;
      }
      if (!to || Math.abs(to.x - b.x) > 190) return;
      const G = this.world.G, h = to.y - to.r - b.r * 0.6 - b.y;
      const t = (-b.vy + Math.sqrt(b.vy * b.vy + 2 * G * h)) / G;
      b.vx = (to.x - b.x) / t;
    }

    attract(range, force) {
      const bs = this.world.bodies, n = bs.length, bigG = this.has('magnet2');
      for (let i = 0; i < n; i++) {
        const a = bs[i];
        for (let j = i + 1; j < n; j++) {
          const b = bs[j];
          if (a.tier !== b.tier) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), gap = d - a.r - b.r;
          const hot = a.reach > 0 || b.reach > 0;
          const bigBoost = bigG > 0 && a.tier >= 6;
          const rg = Math.max(hot ? Math.max(range, REACH) : range, bigBoost ? 36 + 24 * bigG : 0);
          if (gap > rg || d < 1e-3) continue;
          const f = ((hot ? force + 800 : force) + (bigBoost ? 340 * bigG : 0)) * (1 - Math.max(0, gap) / rg) * TICK / d;
          a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
        }
      }
    }

    step() {
      if (this.over) return;
      const w = this.world;
      this.t += TICK;
      if (this.cool > 0) this.cool -= TICK;
      if (this.grace > 0) this.grace -= TICK;
      this.idle += TICK;

      if (this.shakeT > 0) {
        this.shakeT -= TICK;
        const k = clamp(this.shakeT / 0.35, 0, 1), p = this.shakeT * 26;
        w.gx = Math.sin(p) * 5200 * k;
        w.gy = w.G * (1 - 1.5 * k * Math.max(0, Math.sin(p * 0.5 + 1)));
        this.attract(70, 1100);
        for (const b of w.bodies) if (b.y - b.r < -6 && b.vy < 0) b.vy *= 0.7; // 栓より上には出さない
        if (this.shakeT <= 0) { w.gx = 0; w.gy = w.G; this.ev.push({ k: 'shakeEnd' }); }
      } else {
        const g = this.has('gravity');
        this.attract(5 + 24 * g, 240 + 420 * g);
      }

      w.step();
      for (const h of w.hits) this.ev.push({ k: 'hit', ...h });
      w.hits.length = 0;
      this.mergeAll();

      if (this.comboT > 0) {
        this.comboT -= TICK;
        if (this.comboT <= 0) { this.ev.push({ k: 'comboEnd', n: this.combo }); this.combo = 0; this.echo = 0; }
      }
      this.checkDanger();
    }

    mergeAll() {
      const pairs = [];
      for (const c of this.world.list) {
        const a = c.a, b = c.b;
        if (b.wall || a.tier !== b.tier || a.dead || b.dead) continue;
        if (a.lock > 0 || b.lock > 0 || c.sep > 0.9) continue;
        pairs.push(c);
      }
      if (!pairs.length) return;
      pairs.sort((p, q) => (q.a.y + q.b.y) - (p.a.y + p.b.y)); // 下から順に
      for (const { a, b } of pairs) {
        if (a.dead || b.dead) continue;
        this.merge(a, b);
      }
    }

    merge(a, b) {
      const w = this.world, t = a.tier;
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      this.combo = this.comboT > 0 ? this.combo + 1 : 1;
      this.comboT = this.comboWindow;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.merges++; this.idle = 0;
      w.remove(a); w.remove(b);
      const mult = Math.min(this.combo, MAX_MULT) * (1 + 0.2 * this.has('golden'));
      const from = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, r: a.r };

      if (t === MAX_TIER) {
        const gain = Math.round(SUPERNOVA * mult);
        this.score += gain;
        this.ev.push({ k: 'supernova', x, y, gain, combo: this.combo, from });
        for (const s of w.bodies.filter((q) => q.tier <= 3)) this.vanish(s, 'nova');
        this.blast(x, y, 260, 420);
        this.gainXp(20);
        return;
      }

      let nt = t + 1, twin = false;
      if (this.has('twin') && nt < MAX_TIER && this.rng() < 0.12 * this.has('twin')) { nt++; twin = true; }
      const R = this.radius(nt);
      const n = w.add(nt, clamp(x, a.r, JAR.w - a.r), Math.min(y, JAR.h - a.r), a.r);
      n.growTo(R, a.r);
      n.vx = (a.vx + b.vx) * 0.3; n.vy = (a.vy + b.vy) * 0.3 - 60; n.w = (a.w + b.w) * 0.3;
      n.a = n.pa = a.y > b.y ? a.a : b.a;
      n.landed = a.landed || b.landed;
      n.lock = 0.13; // すぐ次と合体させず、連鎖を1つずつ見せる
      n.reach = 0.6;
      this.blast(x, y, R + 20, 90, n);
      const gain = Math.round(BASE[nt] * mult);
      this.score += gain;
      const first = nt > this.top;
      if (first) this.top = nt;
      this.ev.push({ k: 'merge', b: n, tier: nt, x: n.x, y: n.y, gain, combo: this.combo, twin, first, from });
      this.gainXp(nt);
      if (this.has('echo') && ++this.echo % 3 === 0) {
        let s = null;
        for (const q of w.bodies) if (q !== n && q.tier <= SMALL && (!s || q.tier < s.tier)) s = q;
        if (s) this.vanish(s, 'echo');
      }
    }

    /* 合成の衝撃。まわりを軽く押しのけるが、次に合体できる同じ星だけは引き寄せる。 */
    blast(x, y, range, power, made) {
      for (const b of this.world.bodies) {
        if (b === made) continue;
        const dx = b.x - x, dy = b.y - y, d = Math.hypot(dx, dy) || 1, gap = d - b.r;
        if (gap > range) continue;
        const dir = made && b.tier === made.tier ? -0.7 : 1;
        const f = dir * power * (1 - Math.max(0, gap) / range) * Math.pow(b.im, 0.35) / d;
        b.vx += dx * f; b.vy += dy * f;
      }
    }

    vanish(b, why) {
      this.world.remove(b);
      this.ev.push({ k: 'vanish', b, why });
    }

    gainXp(n) {
      this.xp += n;
      while (this.xp >= this.need) {
        this.xp -= this.need; this.lv++; this.pending++;
        this.need = Math.round(22 + 11 * this.lv + 1.2 * this.lv * this.lv);
        this.ev.push({ k: 'level', lv: this.lv });
      }
    }

    draft(firstEver) {
      const pool = Object.keys(RELICS).filter((id) => this.has(id) < RELICS[id].max);
      const out = [];
      if (firstEver && pool.includes('gravity')) { out.push('gravity'); pool.splice(pool.indexOf('gravity'), 1); }
      while (out.length < 3 && pool.length) {
        let sum = 0; for (const id of pool) sum += RELICS[id].w;
        let r = this.rng() * sum, i = 0;
        for (; i < pool.length - 1; i++) { r -= RELICS[pool[i]].w; if (r < 0) break; }
        out.push(pool.splice(i, 1)[0]);
      }
      return out;
    }

    choose(id) {
      this.relics[id] = this.has(id) + 1;
      this.pending = Math.max(0, this.pending - 1);
      if (id === 'shaker') this.charges.shake++;
      if (id === 'tweezer') this.charges.erase++;
      if (id === 'tiny') for (const b of this.world.bodies) if (b.tier <= SMALL) b.R = this.radius(b.tier);
    }

    /* 危険ライン：着地した玉がラインより上にある間だけ数える。連鎖中とシェイク中は止まる。 */
    checkDanger() {
      let worst = null;
      if (this.grace <= 0) {
        for (const b of this.world.bodies) {
          if (!b.landed || b.age < 0.9 || b.y - b.r > -1) continue;
          if (!worst || b.y - b.r < worst.y - worst.r) worst = b;
        }
      }
      const hold = this.shakeT > 0 || this.combo >= 2;
      if (worst) {
        this.dangerBody = worst;
        if (!hold) this.danger += TICK;
        if (this.danger >= this.dangerLimit) {
          this.over = true;
          this.ev.push({ k: 'over', b: worst });
        }
      } else if (this.danger > 0) {
        this.danger = Math.max(0, this.danger - TICK * 3);
        if (this.danger === 0) this.dangerBody = null;
      }
    }

    /* ---- アイテム ---- */
    shake() {
      if (this.over || this.shakeT > 0 || this.charges.shake < 1 || !this.world.bodies.length) return false;
      this.charges.shake--;
      this.shakeT = 1.25;
      this.danger = 0;
      for (const b of this.world.bodies) {
        b.vy -= 260 + this.rng() * 260;
        b.vx += (this.rng() - 0.5) * 380;
        b.w += (this.rng() - 0.5) * 10;
      }
      this.ev.push({ k: 'shake' });
      return true;
    }

    erasable() { return this.world.bodies.filter((b) => b.tier <= SMALL && b.landed); }

    erase(b) {
      if (this.over || this.charges.erase < 1 || !b || b.dead || b.tier > SMALL) return false;
      this.charges.erase--;
      this.vanish(b, 'erase');
      return true;
    }

    get canContinue() { return this.continues < MAX_CONTINUES; }

    /* 復活：上から3段ぶん（中心が BAND*3 より上の玉）を、段ごとの配列で返す */
    bands() {
      const out = [[], [], []];
      for (const b of this.world.bodies) {
        const i = b.y < BAND ? 0 : b.y < BAND * 2 ? 1 : b.y < BAND * 3 ? 2 : -1;
        if (i >= 0) out[i].push(b);
      }
      return out;
    }

    revive() {
      this.continues++;
      this.over = false; this.danger = 0; this.dangerBody = null;
      this.grace = 1.5; this.cool = 0.3; this.combo = 0; this.comboT = 0;
    }
  }

  return {
    TAU, clamp, lerp, JAR, HOLD_Y, MAX_TIER, MAX_MULT, RADII, BASE, TICK, SUBS, SMALL, BAND, MAX_CONTINUES,
    RELICS, START, World, Run,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Core;

/* ============================== 2. Audio ================================= */
const Sound = (() => {
  const { clamp } = Core;
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  /* スキンごとに音階・楽器・伴奏が変わる */
  const KIT = {
    sky:     { voice: 'marimba', root: 72, scale: [0, 2, 4, 7, 9], bpm: 78, chords: [[53, 57, 60, 64], [55, 59, 62, 64], [52, 55, 59, 62], [57, 60, 64, 67]] },
    wagashi: { voice: 'koto', root: 74, scale: [0, 1, 5, 7, 8], bpm: 66, chords: [[50, 57], [50, 57], [43, 50], [45, 52]] },
    jewel:   { voice: 'glass', root: 76, scale: [0, 2, 4, 7, 9], bpm: 88, chords: [[52, 56, 59, 66], [49, 52, 56, 63], [45, 52, 56, 61], [47, 54, 57, 64]] },
    stained: { voice: 'celesta', root: 74, scale: [0, 2, 4, 7, 9], bpm: 74, chords: [[50, 57, 62, 66], [55, 59, 62, 67], [52, 55, 59, 64], [57, 61, 64, 69]] },
  };

  let ctx = null, master, sfx, music, tone, verb, white;
  let kit = KIT.sky, muted = false, musicOn = true;
  let timer = 0, nextT = 0, step = 0, walk = 5;
  let thuds = [], strings = new Map(), born = -1e9;

  /* ---- 部品 ---- */
  const env = (t, a, d, v) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    return g;
  };
  const osc = (type, f, t, a, d, v, out, f2, glide = 0.6) => {
    if (f > ctx.sampleRate * 0.42) return; // 聞こえない高さの倍音は鳴らさない
    const o = ctx.createOscillator(), g = env(t, a, d, v);
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d * glide);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + a + d + 0.03);
    return o;
  };
  const hiss = (type, f, q, t, a, d, v, out, f2) => {
    const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = env(t, a, d, v);
    s.buffer = white; s.loop = true; b.type = type; b.Q.value = q; b.frequency.setValueAtTime(f, t);
    if (f2) b.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    s.connect(b); b.connect(g); g.connect(out); s.start(t, Math.random() * 0.8); s.stop(t + a + d + 0.03);
  };
  const wet = (out, amount) => { // 響きへの送り
    const g = ctx.createGain(), s = ctx.createGain(); s.gain.value = amount;
    g.connect(out); g.connect(s); s.connect(verb); return g;
  };

  /* ---- 楽器 ---- */
  const string = (m) => { // 弦をはじく音（Karplus–Strong）
    let b = strings.get(m);
    if (b) return b;
    const sr = ctx.sampleRate, n = Math.floor(sr * 1.7), N = Math.max(2, Math.round(sr / hz(m)));
    b = ctx.createBuffer(1, n, sr); const d = b.getChannelData(0), ring = new Float32Array(N);
    let lp = 0; for (let i = 0; i < N; i++) { lp += (Math.random() * 2 - 1 - lp) * 0.72; ring[i] = lp; }
    b.tune = (hz(m) * (N - 0.48)) / sr; // 輪の長さは整数なので、ずれた分は再生速度で合わせる
    const damp = Math.pow(0.001, 1 / (hz(m) * clamp(260 / hz(m) + 1.0, 1.1, 2.6)));
    for (let i = 0, p = 0; i < n; i++) { const q = (p + 1) % N, y = ring[p]; d[i] = y * Math.min(1, (n - i) / (sr * 0.1)); ring[p] = (0.52 * ring[p] + 0.48 * ring[q]) * damp; p = q; }
    strings.set(m, b); return b;
  };
  const VOICE = {
    marimba(m, t, v, out) {
      const f = hz(m), o = wet(out, 0.3), L = clamp(520 / f, 0.35, 1.5);
      osc('sine', f, t, 0.002, 0.62 * L + 0.18, v, o);
      osc('sine', f * 3.93, t, 0.001, 0.13, v * 0.34, o);
      osc('sine', f * 9.2, t, 0.001, 0.045, v * 0.14, o);
      osc('sine', f * 2.005, t + 0.004, 0.004, 0.95, v * 0.2, o); // 水晶の余韻
      osc('triangle', f * 4.01, t + 0.01, 0.01, 0.7, v * 0.05, o);
    },
    koto(m, t, v, out) {
      const s = ctx.createBufferSource(), g = env(t, 0.001, 1.5, v * 1.5), o = wet(out, 0.26);
      s.buffer = string(m); const q = s.buffer.tune; s.playbackRate.setValueAtTime(q * 1.006, t); s.playbackRate.exponentialRampToValueAtTime(q, t + 0.07);
      s.connect(g); g.connect(o); s.start(t); s.stop(t + 1.6);
      hiss('bandpass', 2600, 1.2, t, 0.001, 0.018, v * 0.3, o);
    },
    glass(m, t, v, out) {
      const f = hz(m), o = wet(out, 0.5), c = ctx.createOscillator(), k = ctx.createOscillator(), kg = ctx.createGain(), g = env(t, 0.003, 1.35, v * 0.82);
      c.frequency.value = f; k.frequency.value = Math.min(f * 3.507, ctx.sampleRate * 0.4);
      kg.gain.setValueAtTime(f * 1.5, t); kg.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.5);
      k.connect(kg); kg.connect(c.frequency); c.connect(g); g.connect(o);
      c.start(t); k.start(t); c.stop(t + 1.45); k.stop(t + 1.45);
      osc('sine', f * 2.756, t, 0.002, 0.5, v * 0.16, o); osc('sine', f * 1.004, t, 0.01, 1.1, v * 0.2, o);
    },
    celesta(m, t, v, out) {
      const f = hz(m), o = wet(out, 0.58);
      osc('sine', f, t, 0.003, 1.15, v * 0.85, o);
      osc('triangle', f * 2, t, 0.004, 0.65, v * 0.24, o);
      osc('sine', f * 3, t, 0.002, 0.35, v * 0.11, o);
      osc('sine', f * 4.01, t, 0.001, 0.18, v * 0.08, o);
    },
  };
  const degree = (d) => { const n = kit.scale.length; return kit.root + kit.scale[((d % n) + n) % n] + 12 * Math.floor(d / n); };
  const note = (d, t, v, out = sfx) => VOICE[kit.voice](degree(d), t, v, out);

  /* ---- 起動 ---- */
  let raw = null;
  const prepare = () => { // 残響と雑音のもと。最初のタップで待たせないよう、先に計算しておく
    if (raw) return raw;
    const sr = 48000, n = Math.floor(sr * 1.8), noise = new Float32Array(sr);
    const ir = [0, 1].map(() => {
      const d = new Float32Array(n); let lp = 0;
      for (let i = 0; i < n; i++) { const k = i / n; lp += (Math.random() * 2 - 1 - lp) * (0.85 - 0.6 * k); d[i] = lp * Math.pow(1 - k, 3.2) * (i < sr * 0.012 ? 0.2 : 1); }
      return d;
    });
    for (let i = 0; i < sr; i++) noise[i] = Math.random() * 2 - 1;
    return (raw = { ir, noise });
  };
  const build = (context) => {
    ctx = context; strings = new Map(); thuds = [];
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.16;
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.85;
    /* 最後にやわらかく頭を抑える。大連鎖で音が重なっても割れない。 */
    const half = ctx.createGain(), soft = ctx.createWaveShaper(), curve = new Float32Array(2049);
    half.gain.value = 0.25;
    for (let i = 0; i < 2049; i++) { const x = (i / 1024 - 1) * 4, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.36 * Math.tanh((a - 0.6) / 0.36)); }
    soft.curve = curve;
    comp.connect(master); master.connect(half); half.connect(soft); soft.connect(ctx.destination);
    sfx = ctx.createGain(); sfx.gain.value = 0.9; sfx.connect(comp);
    tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 9000;
    music = ctx.createGain(); music.gain.value = musicOn ? 1 : 0; music.connect(tone); tone.connect(comp);
    const { ir, noise } = prepare(), sr = ctx.sampleRate, room = ctx.createBuffer(2, ir[0].length, sr);
    ir.forEach((d, c) => room.getChannelData(c).set(d));
    verb = ctx.createConvolver(); verb.buffer = room; const vg = ctx.createGain(); vg.gain.value = 0.55; verb.connect(vg); vg.connect(comp);
    white = ctx.createBuffer(1, noise.length, sr); white.getChannelData(0).set(noise);
  };
  /* ブラウザは操作の前に音を出せないので、最初のタップで起こす */
  const unlock = () => {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { build(new AC({ latencyHint: 'interactive' })); born = performance.now(); } catch (e) { ctx = null; return; }
      timer = setInterval(beat, 110);
    }
    if (ctx.state !== 'running' && ctx.state !== 'closed' && !document.hidden) ctx.resume().catch(() => {});
  };
  const ready = () => ctx && !muted && (ctx.state === 'running' || performance.now() - born < 1200);
  const now = () => ctx.currentTime + 0.004;
  const guard = (fn) => (...a) => { if (ready()) fn(...a); };

  /* ---- 効果音 ---- */
  const play = {
    /* 合成：コンボが続くほど五音音階を1段ずつ登る。大きな星ほど低い音が重なる。 */
    merge: guard((tier, combo) => {
      const t = now(), d = Math.min(combo - 1, 14), v = 0.34 + Math.min(tier, 8) * 0.018;
      note(d, t, v); note(d + 2, t + 0.055, v * 0.5);
      if (combo >= 3) note(d + 4, t + 0.11, v * 0.36);
      if (tier >= 5) note(d - 5, t, v * 0.5);
      if (tier >= 7) osc('sine', 150 - tier * 5, t, 0.004, 0.42 + tier * 0.03, 0.42, sfx, 44);
      hiss('highpass', 5200, 0.6, t, 0.004, 0.16 + tier * 0.012, 0.045, wet(sfx, 0.4));
    }),
    /* 着地：小さい玉はコツン、大きい玉はトン。同時に鳴りすぎないよう間引く。 */
    thud: guard((r, speed, wall) => {
      const t = now(); thuds = thuds.filter((q) => t - q < 0.12);
      if (thuds.length >= 4 || (thuds.length && t - thuds[thuds.length - 1] < 0.022)) return;
      thuds.push(t);
      const v = clamp(speed / 1500, 0.03, 0.5) * (wall ? 0.75 : 0.62), k = clamp(1 - (r - 15) / 110, 0.1, 1);
      if (wall) { osc('sine', 92 + 120 * k, t, 0.002, 0.13 + (1 - k) * 0.12, v, sfx, 58 + 40 * k); hiss('lowpass', 520, 0.8, t, 0.001, 0.05, v * 0.55, sfx); }
      else { osc('sine', 250 + 560 * k, t, 0.001, 0.07 + (1 - k) * 0.05, v * 0.62, sfx, 190 + 330 * k); osc('triangle', 1250 + 900 * k, t, 0.001, 0.024, v * 0.14, sfx); }
    }),
    drop: guard(() => { const t = now(); osc('sine', 620, t, 0.004, 0.11, 0.2, sfx, 290); hiss('bandpass', 1900, 1.4, t, 0.004, 0.08, 0.07, sfx, 700); }),
    /* 新しい星の発見：駆けあがる分散和音ときらめき */
    fanfare: guard((big) => {
      const t = now() + 0.1, seq = big ? [0, 2, 4, 5, 7, 9, 10] : [0, 2, 4, 5];
      seq.forEach((d, i) => note(d, t + i * 0.074, 0.27 + i * 0.012));
      const e = t + seq.length * 0.074; [5, 7, 9, 10].forEach((d, i) => note(d, e + i * 0.012, big ? 0.24 : 0.15));
      hiss('highpass', 6800, 0.5, t, 0.3, big ? 1.2 : 0.6, 0.05, wet(sfx, 0.7));
      if (big) osc('sine', hz(degree(-10)), e, 0.02, 1.3, 0.24, wet(sfx, 0.3));
    }),
    level: guard(() => { const t = now(); [4, 7, 9].forEach((d, i) => note(d, t + i * 0.09, 0.26)); }),
    pick: guard(() => { const t = now(); [5, 9, 12].forEach((d, i) => note(d, t + i * 0.05, 0.22)); hiss('highpass', 7000, 0.5, t, 0.02, 0.5, 0.05, wet(sfx, 0.7)); }),
    shake: guard(() => {
      const t = now(); hiss('bandpass', 700, 0.7, t, 0.05, 1.05, 0.13, sfx, 1500);
      for (let i = 0; i < 17; i++) { const q = t + i * 0.064 + Math.random() * 0.02, v = 0.17 * (1 - i / 21); osc('sine', 420 + Math.random() * 900, q, 0.001, 0.05, v, wet(sfx, 0.2), 300); }
    }),
    vanish: guard((i = 0) => { const t = now(); osc('sine', 620 + i * 70, t, 0.004, 0.2, 0.17, wet(sfx, 0.4), 1900 + i * 120); hiss('highpass', 4200, 0.7, t, 0.004, 0.24, 0.07, wet(sfx, 0.4)); }),
    tick: guard((k) => { const t = now(); osc('square', 760 + 520 * k, t, 0.001, 0.045, 0.045 + 0.05 * k, sfx); osc('sine', 62, t, 0.004, 0.2, 0.4 * (0.5 + 0.5 * k), sfx, 40); osc('sine', 56, t + 0.17, 0.004, 0.2, 0.24, sfx, 38); }),
    safe: guard(() => { const t = now(); note(2, t, 0.16); note(4, t + 0.07, 0.16); }),
    over: guard(() => { const t = now(); [7, 5, 4, 2, 0].forEach((d, i) => note(d - 5, t + i * 0.17, 0.26)); osc('sine', 98, t, 0.05, 1.6, 0.3, sfx, 49); }),
    record: guard(() => { const t = now(); [0, 4, 7, 5, 9, 10, 12].forEach((d, i) => note(d, t + i * 0.095, 0.26)); hiss('highpass', 6500, 0.5, t + 0.2, 0.4, 1.4, 0.06, wet(sfx, 0.7)); }),
    nova: guard(() => {
      const t = now(); osc('sine', 130, t, 0.01, 1.8, 0.7, sfx, 28, 0.9); hiss('lowpass', 2400, 0.6, t, 0.02, 1.6, 0.3, wet(sfx, 0.5), 120);
      for (let i = 0; i < 15; i++) note(i, t + 0.12 + i * 0.05, 0.2); hiss('highpass', 6000, 0.5, t, 0.5, 2, 0.08, wet(sfx, 0.8));
    }),
    reward: guard(() => { const t = now(); [0, 4, 5, 7, 9].forEach((d, i) => note(d + 2, t + i * 0.06, 0.24)); }),
    skin: guard(() => { const t = now(); [0, 1, 2, 3, 4, 5].forEach((d, i) => note(d, t + i * 0.085, 0.27)); }),
    count: guard((i) => { note(Math.min(i, 14), now(), 0.2); }),
    ui: guard(() => { const t = now(); osc('sine', 880, t, 0.001, 0.07, 0.17, sfx, 1180); }),
    no: guard(() => { const t = now(); osc('triangle', 220, t, 0.002, 0.14, 0.24, sfx, 165); }),
  };

  /* ---- 伴奏：和音は決まっていて、旋律はその場で編まれる ---- */
  const pad = (m, t, d, v) => { for (const k of [0.997, 1.003]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = hz(m) * k; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + d * 0.35); g.gain.linearRampToValueAtTime(0.0001, t + d * 1.12); o.connect(g); g.connect(music); g.connect(verb); o.start(t); o.stop(t + d * 1.15); } };
  const bar = (s, t, len) => {
    const beat8 = s % 8, ch = kit.chords[Math.floor(s / 8) % 4], r = Math.random;
    if (kit === KIT.wagashi) {
      if (s % 16 === 0) for (const m of ch) pad(m, t, len * 16, 0.02);
      const rest = Math.floor(s / 8) % 4 === 3;
      if (r() < [0.95, 0.12, 0.5, 0.35, 0.72, 0.12, 0.55, 0.2][beat8] * (rest ? 0.35 : 1)) { walk = clamp(walk + [-2, -1, -1, 1, 1, 2][(r() * 6) | 0], 0, 9); VOICE.koto(degree(walk) - 12, t, 0.085 + r() * 0.04, music); }
      if (s % 64 === 52) { osc('sine', 640, t, 0.001, 0.12, 0.11, wet(music, 0.9), 420); osc('sine', 1290, t, 0.001, 0.05, 0.05, wet(music, 0.9)); } // ししおどし
      return;
    }
    if (beat8 === 0) { for (const m of ch) pad(m, t, len * 8, 0.013); osc('sine', hz(ch[0] - 12), t, 0.03, len * 7, 0.075, music); }
    const p = kit === KIT.sky ? [0.9, 0.2, 0.55, 0.4, 0.75, 0.2, 0.6, 0.35] : kit === KIT.stained ? [0.92, 0.3, 0.65, 0.45, 0.82, 0.28, 0.68, 0.4] : [0.95, 0.6, 0.75, 0.55, 0.85, 0.6, 0.75, 0.5];
    if (r() < p[beat8]) {
      const up = kit === KIT.sky || kit === KIT.stained ? ch[(r() * 4) | 0] + (r() < 0.4 ? 24 : 12) : ch[[0, 1, 2, 3, 2, 3, 1, 2][beat8]] + 24;
      VOICE[kit.voice](up, t, (kit === KIT.jewel ? 0.032 : 0.048) * (0.7 + r() * 0.5), music);
    }
  };
  const beat = () => {
    if (!ctx || ctx.state !== 'running' || muted || !musicOn) return;
    const len = 30 / kit.bpm;
    if (nextT < ctx.currentTime) nextT = ctx.currentTime + 0.06;
    while (nextT < ctx.currentTime + 0.36) { bar(step++, nextT, len); nextT += len; }
  };

  return {
    play, unlock, prepare,
    get muted() { return muted; }, get musicOn() { return musicOn; }, get context() { return ctx; },
    setMuted(v) { muted = v; if (ctx) master.gain.setTargetAtTime(v ? 0 : 0.85, ctx.currentTime, 0.015); },
    setMusic(v) { musicOn = v; if (ctx) music.gain.setTargetAtTime(v ? 1 : 0, ctx.currentTime, 0.08); },
    setSkin(id) { if (KIT[id] !== kit) { kit = KIT[id]; step = 0; } },
    /* 広告中は 0、危険時は伴奏をこもらせる */
    duck(v) { if (ctx) music.gain.setTargetAtTime(musicOn ? v : 0, ctx.currentTime, 0.06); },
    tension(k) { if (ctx) tone.frequency.setTargetAtTime(9000 * Math.pow(0.06, clamp(k, 0, 1)), ctx.currentTime, 0.12); },
    sleep() { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); },
    _test: { build, degree, bar, KIT, VOICE, hz, use(id) { kit = KIT[id]; }, get sfx() { return sfx; } },
  };
})();

/* =============================== 3. Art ================================== */
const Art = (() => {
  const { TAU, clamp, RADII, JAR } = Core;
  const PAD = 1.34; // スプライトの余白（輪や炎が半径からはみ出すぶん）

  const makeCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
    return c;
  };
  /* 一度きりの絵は CPU で描く。GPU だと図形の種類ごとに準備が走り、初回の起動が1秒ほど止まる */
  const sketch = (c) => c.getContext('2d', { willReadFrequently: true });
  /* 毎フレーム使う絵は、描き終えたものを GPU 側へ1回だけ写しておく */
  const bake = (w, h, fn) => { const s = makeCanvas(w, h), c = makeCanvas(w, h); fn(sketch(s), s); c.getContext('2d').drawImage(s, 0, 0); s.width = s.height = 0; return c; };
  const seeded = (s) => () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const rgba = (hex, a) => { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${a})`; };
  const mix = (p, q, t) => {
    const a = rgb(p), b = rgb(q);
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * clamp(t, 0, 1)).toString(16).padStart(2, '0')).join('');
  };

  /* ---- 図形の小道具（玉の絵は半径 100 の座標で描く） ---- */
  const circle = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); };
  const dot = (g, x, y, r, c) => { g.fillStyle = c; circle(g, x, y, r); g.fill(); };
  const oval = (g, x, y, rx, ry, rot, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); g.fill(); };
  const disc = (g, r, stops, x = 0, y = 0) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    for (const [p, c] of stops) gr.addColorStop(p, c);
    g.fillStyle = gr; circle(g, x, y, r); g.fill();
  };
  const ring = (g, r, w, c) => { g.strokeStyle = c; g.lineWidth = w; circle(g, 0, 0, r); g.stroke(); };
  const clip = (g, r, fn) => { g.save(); circle(g, 0, 0, r); g.clip(); fn(); g.restore(); };
  const starPath = (g, n, R, r, rot = -Math.PI / 2, x = 0, y = 0) => {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * Math.PI) / n, q = i % 2 ? r : R;
      g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    g.closePath();
  };
  const glint = (g, x, y, s, c = '#fff', rot = 0) => { g.fillStyle = c; starPath(g, 4, s, s * 0.16, rot, x, y); g.fill(); };
  const poly = (g, pts) => { g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1])); g.closePath(); };
  const at = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  /* 別紙に描いて切り抜いてから重ねる */
  const cut = (g, size, fn) => {
    const m = g.getTransform(), k = clamp(Math.hypot(m.a, m.b) * 1.2, 0.5, 6);
    const c = makeCanvas(size * 2 * k, size * 2 * k), q = sketch(c);
    q.scale(k, k); q.translate(size, size); fn(q);
    g.drawImage(c, -size, -size, size * 2, size * 2); c.width = c.height = 0;
  };

  /* 宝石カット：中央の平面＋星形＋かさ＋ふちの小面。pal = [暗, 中, 明] */
  const gem = (g, n, pal, seed, opt = {}) => {
    const rnd = seeded(seed), step = TAU / n, T = opt.table || 52, M = opt.mid || 78, R = 99;
    const tone = (a, base) => {
      const k = base + 0.3 * Math.cos(a + 2.3) + (rnd() - 0.5) * 0.34;
      const c = k < 0.5 ? mix(pal[0], pal[1], k * 2) : mix(pal[1], pal[2], (k - 0.5) * 2);
      return opt.tint ? mix(c, opt.tint[(rnd() * opt.tint.length) | 0], opt.tintAmt || 0.28) : c;
    };
    const face = (pts, c) => {
      g.fillStyle = c; g.strokeStyle = c; g.lineWidth = 0.8;
      poly(g, pts); g.fill(); g.stroke();
    };
    dot(g, 0, 0, R, pal[0]);
    for (let i = 0; i < n; i++) {
      const a = i * step, m = a + step / 2;
      const g0 = at(a, R), g1 = at(m, R), g2 = at(a + step, R);
      face([at(m, M), g0, g1], tone(a + step * 0.25, 0.3));
      face([at(m, M), g1, g2], tone(a + step * 0.75, 0.46));
    }
    for (let i = 0; i < n; i++) {
      const a = i * step;
      face([at(a, T), at(a - step / 2, M), at(a, R), at(a + step / 2, M)], tone(a, 0.6));
    }
    for (let i = 0; i < n; i++) {
      const a = i * step;
      face([at(a, T), at(a + step, T), at(a + step / 2, M)], tone(a + step / 2, 0.8));
    }
    const tb = g.createLinearGradient(-T, -T, T, T);
    tb.addColorStop(0, mix(pal[2], '#ffffff', 0.35)); tb.addColorStop(1, mix(pal[1], pal[2], 0.45));
    g.fillStyle = tb; poly(g, Array.from({ length: n }, (_, i) => at(i * step, T))); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.34)'; g.lineWidth = opt.edge || 1.3; g.beginPath();
    for (let i = 0; i < n; i++) {
      const a = i * step, p = at(a, T), q = at(a + step, T), m = at(a + step / 2, M);
      g.moveTo(...p); g.lineTo(...q); g.lineTo(...m); g.lineTo(...p); g.moveTo(...m); g.lineTo(...at(a, R));
      g.moveTo(...m); g.lineTo(...at(a + step, R)); g.moveTo(...p); g.lineTo(...at(a, R));
    }
    g.stroke();
  };

  /* ---- 顔の基本形（段階ごとの性格） ---- */
  const FACE = [null,
    { ex: 27, ey: 0, es: 13, mouth: 'smile', mw: 9, my: 19 },
    { ex: 29, ey: -3, es: 12.5, mouth: 'cat', mw: 14, my: 15 },
    { ex: 25, ey: -4, es: 12, mouth: 'smile', mw: 10, my: 15 },
    { ex: 28, ey: -4, es: 11.5, mouth: 'cat', mw: 14, my: 14, lid: 0.34 },
    { ex: 27, ey: -6, es: 11.5, mouth: 'o', mw: 9, my: 16, lash: 1 },
    { ex: 27, ey: -4, es: 10.5, mouth: 'smile', mw: 12, my: 14, lash: 1 },
    { ex: 27, ey: -6, es: 11, mouth: 'fang', mw: 14, my: 14, brow: 0.42 },
    { ex: 25, ey: -18, es: 10, mouth: 'open', mw: 11, my: -3 },
    { ex: 27, ey: -6, es: 10.5, mouth: 'smirk', mw: 13, my: 15, lid: 0.42 },
    { ex: 24, ey: -8, es: 9.5, mouth: 'open', mw: 15, my: 8 },
    { ex: 25, ey: -8, es: 11, mouth: 'open', mw: 12, my: 11, star: 1 },
  ];

  /* ------------------------------------------------------- 🌌 夜空アルケミー */
  const sky = [null,
    { name: '星粒', c: '#ffd63a', d: '#b36a08', l: '#fff7c4', ink: '#5b3510', cheek: '#ff8b5e',
      tex(g, ol) {
        disc(g, 100, [[0, '#ffe884'], [0.62, '#ffd047'], [1, '#f3a21d']]);
        ring(g, 100 - ol / 2, ol, '#c97c10');
        g.lineJoin = 'round'; g.fillStyle = g.strokeStyle = '#fff9d8'; g.lineWidth = 20;
        starPath(g, 5, 78, 47); g.fill(); g.stroke();
      } },
    { name: '蛍石', c: '#35dba3', d: '#0a6457', l: '#ccffea', ink: '#083a38', cheek: '#ff9db0',
      tex(g, ol) {
        gem(g, 6, ['#0e9b82', '#36d9a2', '#c4ffe6'], 5, { table: 58, mid: 82, tint: ['#36d9a2', '#36d9a2', '#7fb4ff'], tintAmt: 0.3 });
        ring(g, 100 - ol / 2, ol, '#0a7667');
      } },
    { name: '三日月', c: '#7d95ff', d: '#2a378f', l: '#e2e8ff', ink: '#1b2360', cheek: '#ff9ac0', fx: 13,
      tex(g, ol) {
        disc(g, 100, [[0, '#a5b6ff'], [0.7, '#7189f6'], [1, '#4c61d6']]);
        for (const [x, y, s] of [[58, -48, 11], [74, 8, 7], [44, 62, 9], [20, -74, 6]]) glint(g, x, y, s, '#fff');
        cut(g, 100, (q) => {
          disc(q, 91, [[0, '#ffe48a'], [0.6, '#ffe48a'], [1, '#fff3bf']]);
          q.globalCompositeOperation = 'destination-out'; dot(q, 34, -8, 80, '#000');
        });
        g.globalAlpha = 0.5; dot(g, -70, 28, 7, '#e9b94f'); dot(g, -76, -12, 4.5, '#e9b94f'); g.globalAlpha = 1;
        ring(g, 100 - ol / 2, ol, '#34439f');
      } },
    { name: '琥珀玉', c: '#ff9a2b', d: '#8a3a04', l: '#ffe2a6', ink: '#5a2404', cheek: '#ff5f4a',
      tex(g, ol) {
        disc(g, 100, [[0, '#ffd173'], [0.55, '#ffa433'], [1, '#e0700f']]);
        clip(g, 100, () => {
          g.strokeStyle = 'rgba(255,232,170,.55)'; g.lineWidth = 7; g.lineCap = 'round';
          for (let i = -2; i < 4; i++) { g.beginPath(); g.moveTo(-110, i * 34 - 20); g.bezierCurveTo(-40, i * 34 - 48, 20, i * 34 + 26, 110, i * 34 - 14); g.stroke(); }
          g.save(); g.translate(52, 44); g.rotate(-0.7); // 閉じこめられた葉
          g.fillStyle = 'rgba(122,54,8,.6)'; g.beginPath(); g.moveTo(0, -34); g.quadraticCurveTo(22, 0, 0, 34); g.quadraticCurveTo(-22, 0, 0, -34); g.fill();
          g.strokeStyle = 'rgba(255,205,120,.7)'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(0, -30); g.lineTo(0, 32);
          for (let i = -1; i < 2; i++) { g.moveTo(0, i * 13 + 6); g.lineTo(10, i * 13 - 4); g.moveTo(0, i * 13 + 6); g.lineTo(-10, i * 13 - 4); }
          g.stroke(); g.restore();
          for (const [x, y, r] of [[-58, 46, 8], [-42, 62, 5], [-70, 22, 4], [44, -58, 6], [60, -40, 3.5]]) {
            dot(g, x, y, r, 'rgba(255,240,200,.55)'); dot(g, x - r * 0.3, y - r * 0.3, r * 0.4, '#fff');
          }
        });
        ring(g, 100 - ol / 2, ol, '#a94c08');
      } },
    { name: '水晶球', c: '#c78bff', d: '#552a96', l: '#f7e8ff', ink: '#41206d', cheek: '#ff86c0',
      tex(g, ol) {
        disc(g, 100, [[0, '#fbf0ff'], [0.55, '#dfbaff'], [1, '#a670f2']]);
        clip(g, 97, () => {
          const w = (c, lw, k) => { g.strokeStyle = c; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath();
            for (let i = 0; i < 46; i++) { const a = i * 0.16 + k, r = 14 + i * 1.75; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r * 0.86); } g.stroke(); };
          w('rgba(255,255,255,.7)', 13, 0); w('rgba(255,150,220,.42)', 9, 2.1); w('rgba(120,205,255,.5)', 9, 4.2);
          g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 9; g.beginPath(); g.arc(0, 0, 84, 0.35, 1.25); g.stroke();
        });
        glint(g, 56, -46, 17); glint(g, -60, 40, 11); glint(g, 30, 66, 8);
        ring(g, 100 - ol / 2, ol, '#7440c4');
      } },
    { name: '満月', c: '#ffe7a0', d: '#a37a30', l: '#fffdf0', ink: '#5b431a', cheek: '#ffa07a',
      tex(g, ol) {
        disc(g, 100, [[0, '#fffbe6'], [0.6, '#ffefbb'], [1, '#efd083']]);
        clip(g, 97, () => {
          const cr = (x, y, r) => { dot(g, x, y, r, '#ecd08a'); g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = r * 0.22; g.beginPath(); g.arc(x, y, r * 0.95, 0.2, 1.9); g.stroke(); };
          cr(-62, 46, 15); cr(58, -56, 13); cr(70, 26, 9); cr(-74, -6, 8); cr(20, 74, 11); cr(42, 60, 5); cr(-34, 74, 6);
          g.fillStyle = 'rgba(214,170,84,.62)'; // 餅つきうさぎ
          g.save(); g.translate(-20, -62); g.rotate(-0.18);
          for (const [x, y, rx, ry, a] of [[0, 8, 13, 10, 0], [-17, 13, 17, 12, 0.2], [2, -10, 4.4, 14, 0.12], [10, -8, 4.2, 13, 0.5]]) { g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fill(); }
          g.restore();
        });
        ring(g, 100 - ol / 2, ol, '#c79a45');
      } },
    { name: '紅星', c: '#ff4460', d: '#780832', l: '#ffc2ae', ink: '#470520', cheek: '#ffb08a', br: 91,
      tex(g, ol) {
        const flames = (n, len, lean, c0, c1, seed, edge) => {
          const rnd = seeded(seed), gr = g.createRadialGradient(0, 0, 84, 0, 0, 110);
          gr.addColorStop(0, c0); gr.addColorStop(1, c1);
          g.fillStyle = gr; g.lineJoin = 'round'; g.beginPath();
          for (let i = 0; i < n; i++) {
            const a = (i / n) * TAU, w = TAU / n, L = 90 + len * (0.45 + rnd() * 0.55);
            if (!i) g.moveTo(...at(a, 86));
            g.bezierCurveTo(...at(a + w * 0.1, 96), ...at(a + w * (0.35 + lean * 0.4), L - 5), ...at(a + w * (0.55 + lean), L));
            g.bezierCurveTo(...at(a + w * (0.62 + lean * 0.4), 95), ...at(a + w * 0.86, 91), ...at(a + w, 86));
          }
          g.closePath();
          if (edge) { g.strokeStyle = edge; g.lineWidth = ol; g.stroke(); }
          g.fill();
        };
        flames(15, 17, 0.3, '#ff5a3c', '#ffb45e', 5, 'rgba(150,12,48,.55)');
        flames(11, 12, 0.34, '#f02247', '#ff6a48', 9);
        disc(g, 91, [[0, '#ff9c84'], [0.5, '#ff4c5e'], [1, '#d3164a']]);
        clip(g, 91, () => {
          g.lineCap = 'round';
          for (const [c, lw, y0] of [['rgba(255,190,150,.5)', 9, -62], ['rgba(160,8,52,.35)', 8, -40], ['rgba(255,190,150,.45)', 7, 34], ['rgba(160,8,52,.35)', 10, 56], ['rgba(255,190,150,.4)', 6, 76]]) {
            g.strokeStyle = c; g.lineWidth = lw; g.beginPath(); g.moveTo(-100, y0);
            for (let x = -100; x < 100; x += 50) g.quadraticCurveTo(x + 25, y0 + ((x / 50) % 2 ? 16 : -14), x + 50, y0); g.stroke();
          }
        });
        ring(g, 91, ol * 0.8, '#9a0c3b');
      } },
    { name: '土星リング', c: '#f6ab6c', d: '#864320', l: '#ffe9c8', ink: '#4e2510', cheek: '#ff7d63', br: 88,
      tex(g, ol) {
        const TILT = -0.3;
        const loop = (from, to) => { // 輪は奥と手前に分けて描く
          g.save(); g.rotate(TILT); g.lineCap = 'butt';
          for (const [r, w, c] of [[121, 4 + ol, '#176f74'], [108, 24 + ol, '#176f74'], [121, 4, '#d9fff2'], [112, 12, '#69e0d3'], [101, 7, '#ffe9b0'], [106, 1.6, '#1f8d8b']]) {
            g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.ellipse(0, 6, r, r * 0.27, 0, from, to); g.stroke();
          }
          g.restore();
        };
        loop(Math.PI, TAU);
        disc(g, 88, [[0, '#ffd9a6'], [0.6, '#f8b173'], [1, '#e0854a']]);
        clip(g, 88, () => {
          g.rotate(TILT);
          for (const [y, h, c] of [[-74, 20, '#e58f55'], [-46, 13, '#ffe3b8'], [-26, 8, '#e9965c'], [34, 16, '#ffdfb2'], [58, 18, '#dd7f47'], [82, 14, '#ffd09a']]) {
            g.strokeStyle = c; g.globalAlpha = 0.72; g.lineWidth = h; g.beginPath(); g.ellipse(0, y - 14, 120, 16, 0, 0.1, Math.PI - 0.1); g.stroke();
          }
          g.globalAlpha = 0.8; oval(g, 46, 54, 13, 7, 0, '#c9622f'); oval(g, 45, 52, 8, 4, 0, '#ffc79a'); g.globalAlpha = 1;
        });
        ring(g, 88, ol, '#9d5227');
        loop(0, Math.PI);
      } },
    { name: '青色巨星', c: '#34bcff', d: '#0a2a94', l: '#eafcff', ink: '#08245f', cheek: '#ff8fc4', br: 95,
      tex(g, ol) {
        disc(g, 112, [[0.82, 'rgba(120,226,255,.85)'], [0.92, 'rgba(90,200,255,.35)'], [1, 'rgba(60,170,255,0)']]);
        g.fillStyle = '#8eeaff';
        for (let i = 0; i < 9; i++) { // 渦をまくように流れる炎
          const a = (i / 9) * TAU, L = i % 2 ? 0.5 : 0.66;
          g.beginPath(); g.moveTo(...at(a, 92)); g.quadraticCurveTo(...at(a + L * 0.5, 103), ...at(a + L, 106));
          g.quadraticCurveTo(...at(a + L * 0.62, 97), ...at(a + L * 0.75, 91)); g.closePath(); g.fill();
        }
        disc(g, 95, [[0, '#f0fdff'], [0.38, '#8be2ff'], [0.75, '#2f9dff'], [1, '#1454dc']]);
        clip(g, 95, () => {
          const rnd = seeded(12); g.lineCap = 'round';
          for (let i = 0; i < 26; i++) { const a = rnd() * TAU, r = 42 + rnd() * 50, s = 0.3 + rnd() * 0.7;
            g.strokeStyle = rnd() < 0.6 ? 'rgba(214,248,255,.5)' : 'rgba(10,60,190,.3)'; g.lineWidth = 3 + rnd() * 5;
            g.beginPath(); g.arc(0, 0, r, a, a + s); g.stroke(); }
        });
        glint(g, -62, 50, 13); glint(g, 66, 38, 10);
        ring(g, 95, ol, '#0f3fb4');
      } },
    { name: '太陽', c: '#ffb71c', d: '#b95200', l: '#fff6b6', ink: '#6b2c00', cheek: '#ff6b3d', br: 80,
      tex(g, ol) {
        disc(g, 101, [[0.76, 'rgba(255,190,40,.75)'], [1, 'rgba(255,160,30,.28)']]);
        g.lineJoin = 'round';
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * TAU, big = i % 2 === 0, tip = big ? 105 : 96, w = big ? 0.15 : 0.12;
          g.beginPath(); g.moveTo(...at(a - w, 78)); g.quadraticCurveTo(...at(a - 0.02, 92), ...at(a + 0.05, tip)); g.quadraticCurveTo(...at(a + 0.09, 90), ...at(a + w, 78)); g.closePath();
          g.fillStyle = big ? '#ff9d14' : '#ffd047'; g.strokeStyle = '#d96a00'; g.lineWidth = ol * 0.8; g.stroke(); g.fill();
        }
        disc(g, 80, [[0, '#fff7b8'], [0.55, '#ffd43a'], [1, '#ffa012']]);
        clip(g, 80, () => {
          g.strokeStyle = 'rgba(255,140,10,.32)'; g.lineWidth = 6; g.lineCap = 'round';
          for (const [x, y, r, a] of [[-46, 40, 16, 0.4], [50, 36, 13, 2.4], [42, -48, 12, 4], [-44, -50, 11, 5.4], [4, 60, 10, 1]]) { g.beginPath(); g.arc(x, y, r, a, a + 4); g.stroke(); }
        });
        ring(g, 80, ol, '#dd7200');
      } },
    { name: '銀河コア', c: '#b25cff', d: '#220a59', l: '#ffdcfb', ink: '#2b0f5e', cheek: '#ff6fb5',
      tex(g, ol) {
        disc(g, 100, [[0, '#fff2fd'], [0.3, '#f3a4f6'], [0.62, '#8a3fe0'], [1, '#2a1173']]);
        clip(g, 98, () => {
          const rnd = seeded(77), cols = ['#ffffff', '#ffd1f7', '#9be8ff', '#ffe59a', '#ffffff'];
          for (let arm = 0; arm < 3; arm++) {
            for (let i = 0; i < 34; i++) { const t = i / 34, a = arm * (TAU / 3) + t * 3.5, r = 32 + t * 66;
              dot(g, Math.cos(a) * r, Math.sin(a) * r, 15 * (1 - t * 0.45), i % 2 ? 'rgba(255,150,240,.13)' : 'rgba(130,210,255,.12)'); }
            for (let i = 0; i < 120; i++) { const t = Math.pow(rnd(), 0.8), a = arm * (TAU / 3) + t * 3.5 + (rnd() - 0.5) * 0.55, r = 34 + t * 64;
              dot(g, Math.cos(a) * r, Math.sin(a) * r, 0.7 + rnd() * 1.7, cols[(rnd() * 5) | 0]); }
          }
          disc(g, 58, [[0, 'rgba(255,248,255,.95)'], [0.6, 'rgba(255,205,250,.75)'], [1, 'rgba(255,170,245,0)']]);
        });
        glint(g, -66, -40, 15); glint(g, 70, 30, 17, '#ffe9a8'); glint(g, -40, 70, 11, '#a8ecff'); glint(g, 50, -66, 10);
        ring(g, 100 - ol / 2, ol, '#4a1fa6'); ring(g, 100 - ol * 1.7, ol * 0.5, 'rgba(255,214,120,.9)');
      } },
  ];

  /* ------------------------------------------------------- 🍵 和菓子スイカ */
  const wagashi = [null,
    { name: '金平糖', c: '#ff94bb', d: '#b3426f', l: '#fff0f6', ink: '#6b2643', cheek: '#ff6d92', br: 86,
      tex(g, ol) {
        const pts = Array.from({ length: 11 }, (_, i) => at((i / 11) * TAU, 80));
        for (const p of pts) dot(g, p[0], p[1], 21, '#c4517f');
        for (const p of pts) dot(g, p[0], p[1], 21 - ol * 0.75, '#ffa9c9');
        disc(g, 86, [[0, '#fff3f8'], [0.6, '#ffc3da'], [1, '#ffa3c6']]);
        for (const [x, y] of [[-50, 40], [48, 46], [0, 64], [52, -40], [-46, -48]]) dot(g, x, y, 9, 'rgba(255,255,255,.55)');
      } },
    { name: '抹茶あめ', c: '#98c845', d: '#41701a', l: '#f1fbd0', ink: '#2c4711', cheek: '#ff9a8a',
      tex(g, ol) {
        disc(g, 100, [[0, '#c9e57e'], [0.7, '#9fcd4d'], [1, '#78aa30']]);
        clip(g, 100, () => {
          g.fillStyle = 'rgba(250,255,228,.75)';
          for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; g.beginPath(); g.moveTo(0, 0);
            g.bezierCurveTo(...at(a, 40), ...at(a + 0.35, 74), ...at(a + 0.75, 104)); g.lineTo(...at(a + 1.2, 104)); g.bezierCurveTo(...at(a + 0.8, 70), ...at(a + 0.45, 40), 0, 0); g.fill(); }
          disc(g, 58, [[0, 'rgba(236,249,196,1)'], [0.75, 'rgba(226,244,176,.9)'], [1, 'rgba(226,244,176,0)']]);
        });
        ring(g, 100 - ol / 2, ol, '#5b8a22');
      } },
    { name: 'ラムネ玉', c: '#58c2f2', d: '#17639a', l: '#e6f9ff', ink: '#0e3f63', cheek: '#ff93ad',
      tex(g, ol) {
        disc(g, 100, [[0, '#dcf6ff'], [0.6, '#92dcfa'], [1, '#4db3e8']]);
        clip(g, 97, () => {
          g.lineCap = 'round';
          for (const [c, w, k] of [['rgba(255,110,130,.75)', 15, -16], ['rgba(255,255,255,.95)', 11, 2], ['rgba(40,140,215,.7)', 13, 18]]) {
            g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-96, 44 + k); g.bezierCurveTo(-34, 100 + k, 30, 24 + k, 98, 60 + k); g.stroke(); }
          for (const [x, y, r] of [[56, -54, 7], [70, -28, 4], [-66, -24, 5], [-30, -74, 4]]) { dot(g, x, y, r, 'rgba(255,255,255,.7)'); }
        });
        ring(g, 100 - ol / 2, ol, '#2583bd');
      } },
    { name: '栗きんとん', c: '#f5b52b', d: '#935c06', l: '#fff1b6', ink: '#5a3808', cheek: '#ff7f4d',
      tex(g, ol) {
        disc(g, 100, [[0, '#ffe48c'], [0.6, '#fbc53f'], [1, '#e09a18']]);
        clip(g, 100, () => { // 茶巾しぼりのひだ
          g.lineCap = 'round';
          for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU; g.strokeStyle = i % 2 ? 'rgba(176,112,8,.42)' : 'rgba(255,246,200,.75)'; g.lineWidth = i % 2 ? 5 : 8;
            g.beginPath(); g.moveTo(...at(a + 0.5, 54)); g.quadraticCurveTo(...at(a + 0.3, 76), ...at(a, 102)); g.stroke(); }
        });
        g.fillStyle = '#6b4310'; for (const [x, y, a] of [[-10, -56, 0.4], [4, -62, -0.3], [16, -55, 0.9]]) { g.beginPath(); g.ellipse(x, y, 3, 5.4, a, 0, TAU); g.fill(); }
        ring(g, 100 - ol / 2, ol, '#b37709');
      } },
    { name: 'さくら餅', c: '#ff8fb4', d: '#a83a62', l: '#ffe6ee', ink: '#6b2340', cheek: '#ff5d86',
      tex(g, ol) {
        disc(g, 100, [[0, '#ffdbe6'], [0.65, '#ffb0c9'], [1, '#f583a8']]);
        clip(g, 100, () => {
          const rnd = seeded(4);
          for (let i = 0; i < 120; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 98; oval(g, Math.cos(a) * r, Math.sin(a) * r, 5.5, 4, rnd() * 3, i % 3 ? 'rgba(255,255,255,.34)' : 'rgba(226,92,136,.2)'); }
          g.fillStyle = '#6f9c46'; g.strokeStyle = '#46702a'; g.lineWidth = ol; g.beginPath(); // 桜の葉
          g.moveTo(-106, 18); g.quadraticCurveTo(-50, 34, -20, 62); g.quadraticCurveTo(20, 30, 106, 24); g.lineTo(106, 110); g.lineTo(-106, 110); g.closePath(); g.fill(); g.stroke();
          g.strokeStyle = 'rgba(208,232,164,.75)'; g.lineWidth = 3.4; g.beginPath();
          g.moveTo(-20, 62); g.lineTo(-14, 104); for (let i = 0; i < 4; i++) { g.moveTo(-19 + i, 68 + i * 9); g.lineTo(26 + i * 13, 46 + i * 12); g.moveTo(-20 + i, 70 + i * 9); g.lineTo(-52 - i * 8, 50 + i * 12); } g.stroke();
        });
        ring(g, 100 - ol / 2, ol, '#c65580');
      } },
    { name: 'いちご大福', c: '#fff0ea', d: '#b98078', l: '#ffffff', ink: '#5c2f34', cheek: '#ff8d95', fy: 10,
      tex(g, ol) {
        disc(g, 100, [[0, '#ffffff'], [0.65, '#fff4ef'], [1, '#f3d8d2']]);
        clip(g, 97, () => {
          g.fillStyle = '#f03b55'; g.beginPath(); g.moveTo(-52, -112); g.bezierCurveTo(-54, -60, -24, -38, 0, -34); g.bezierCurveTo(24, -38, 54, -60, 52, -112); g.closePath(); g.fill();
          g.fillStyle = '#ffd98a'; for (const [x, y] of [[-26, -74], [-8, -58], [12, -72], [28, -64], [0, -86], [-34, -90], [34, -86]]) { g.beginPath(); g.ellipse(x, y, 2.4, 4, 0, 0, TAU); g.fill(); }
          g.strokeStyle = '#fff'; g.lineWidth = 10; g.beginPath(); g.moveTo(-60, -112); g.bezierCurveTo(-62, -56, -28, -28, 0, -25); g.bezierCurveTo(28, -28, 62, -56, 60, -112); g.stroke();
          g.fillStyle = '#5fa544'; for (const a of [-0.9, -0.3, 0.3, 0.9]) { g.save(); g.translate(0, -100); g.rotate(a); g.beginPath(); g.ellipse(0, 12, 7, 18, 0, 0, TAU); g.fill(); g.restore(); }
          for (const [x, y, r] of [[-62, 40, 16], [60, 48, 13], [-20, 76, 12], [40, 78, 7]]) dot(g, x, y, r, 'rgba(240,206,200,.45)');
        });
        ring(g, 100 - ol / 2, ol, '#d3a69f');
      } },
    { name: 'りんご飴', c: '#ee2643', d: '#74081b', l: '#ffc1ba', ink: '#3f0510', cheek: '#ff9b86', fy: 6,
      tex(g, ol) {
        disc(g, 100, [[0, '#ff7a72'], [0.55, '#ef2c46'], [1, '#bb0c2c']]);
        clip(g, 97, () => {
          g.strokeStyle = 'rgba(255,190,150,.35)'; g.lineWidth = 4; g.lineCap = 'round';
          for (let i = 0; i < 16; i++) { const a = -Math.PI / 2 + (i - 7.5) * 0.36; g.beginPath(); g.moveTo(...at(a, 88)); g.quadraticCurveTo(...at(a + 0.05, 74), ...at(a, 62)); g.stroke(); }
          g.fillStyle = 'rgba(120,6,28,.55)'; g.beginPath(); g.ellipse(0, -86, 30, 11, 0, 0, TAU); g.fill();
          g.strokeStyle = '#8d5a2a'; g.lineWidth = 11; g.beginPath(); g.moveTo(0, -82); g.lineTo(6, -112); g.stroke();
          g.strokeStyle = '#e8bd80'; g.lineWidth = 6; g.beginPath(); g.moveTo(0, -82); g.lineTo(6, -112); g.stroke();
          g.fillStyle = 'rgba(255,214,150,.6)'; g.beginPath(); g.moveTo(-96, 48); g.quadraticCurveTo(-60, 84, -30, 74); g.quadraticCurveTo(0, 66, 22, 82); g.quadraticCurveTo(56, 92, 96, 44); g.lineTo(96, 110); g.lineTo(-96, 110); g.fill();
        });
        ring(g, 100 - ol / 2, ol, '#8f0b24');
      } },
    { name: 'どら焼き', c: '#cb8443', d: '#643410', l: '#f9dcab', ink: '#3f200a', cheek: '#e2603a', fy: 17,
      tex(g, ol) {
        disc(g, 100, [[0, '#f0c78c'], [0.8, '#eabf80'], [1, '#d59f5c']]);
        disc(g, 84, [[0, '#dc9a55'], [0.75, '#c87f3e'], [1, '#b56a2c']]);
        clip(g, 84, () => {
          const rnd = seeded(9);
          for (let i = 0; i < 60; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 82; dot(g, Math.cos(a) * r, Math.sin(a) * r, 1.5 + rnd() * 2.6, rnd() < 0.5 ? 'rgba(110,56,14,.3)' : 'rgba(255,222,168,.32)'); }
          g.strokeStyle = 'rgba(96,46,10,.62)'; g.lineWidth = 5; g.lineJoin = 'round'; // 星の焼印
          starPath(g, 5, 15, 7, -Math.PI / 2, 0, -56); g.stroke(); circle(g, 0, -56, 21); g.lineWidth = 3.4; g.stroke();
        });
        ring(g, 100 - ol / 2, ol, '#8a5320');
      } },
    { name: 'あじさい', c: '#8a88ee', d: '#38318f', l: '#ebe8ff', ink: '#2a2566', cheek: '#ff8fc0', br: 97,
      tex(g, ol) {
        disc(g, 98, [[0, '#cfcaff'], [0.6, '#9c98f2'], [1, '#6d67d8']]);
        const rnd = seeded(21), cols = ['#aab4ff', '#c3b0ff', '#d9b4f7', '#8fa4f4', '#b7d0ff'];
        const floret = (x, y, s, c, r) => { g.save(); g.translate(x, y); g.rotate(r); g.fillStyle = c; g.strokeStyle = 'rgba(70,62,170,.4)'; g.lineWidth = 1.4;
          for (let i = 0; i < 4; i++) { g.rotate(TAU / 4); g.beginPath(); g.ellipse(0, -s * 0.58, s * 0.46, s * 0.56, 0, 0, TAU); g.fill(); g.stroke(); }
          dot(g, 0, 0, s * 0.18, '#fff7c9'); g.restore(); };
        for (let i = 0; i < 16; i++) floret(...at((i / 16) * TAU, 80), 21, cols[i % 5], rnd() * 3);
        for (let i = 0; i < 9; i++) floret(...at((i / 9) * TAU + 0.2, 55), 20, cols[(i + 2) % 5], rnd() * 3);
        disc(g, 56, [[0, '#f0eeff'], [0.68, 'rgba(226,222,255,.94)'], [1, 'rgba(212,206,255,0)']]);
        for (const [x, y] of [[-70, 46], [66, 54], [74, -36], [-52, -66]]) { g.save(); g.translate(x, y); g.rotate(0.5); g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(-5, -5, 10, 10); g.restore(); }
        ring(g, 99 - ol / 2, ol, '#4c45b0');
      } },
    { name: '夏みかん', c: '#ffa11f', d: '#a84f00', l: '#ffeab4', ink: '#5e2d00', cheek: '#ff6533', fy: 6,
      tex(g, ol) {
        disc(g, 100, [[0, '#ffd273'], [0.6, '#ffab2e'], [1, '#f08408']]);
        clip(g, 98, () => {
          const rnd = seeded(31);
          for (let i = 0; i < 150; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 96; dot(g, Math.cos(a) * r, Math.sin(a) * r, 1.6, i % 2 ? 'rgba(190,92,0,.32)' : 'rgba(255,240,190,.5)'); }
          g.fillStyle = '#4f9a3c'; g.strokeStyle = '#2f6a24'; g.lineWidth = ol * 0.8;
          for (const [a, L, w] of [[0.95, 54, 15], [-0.5, 34, 11]]) { g.save(); g.translate(0, -84); g.rotate(a); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.5, -w, L, 0); g.quadraticCurveTo(L * 0.5, w, 0, 0); g.fill(); g.stroke();
            g.strokeStyle = 'rgba(214,244,180,.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(5, 0); g.lineTo(L - 8, 0); g.stroke(); g.strokeStyle = '#2f6a24'; g.lineWidth = ol * 0.8; g.restore(); }
          dot(g, 0, -84, 9, '#3b7d2c'); dot(g, -1, -86, 4, '#9fd07c');
        });
        ring(g, 100 - ol / 2, ol, '#c96a00');
      } },
    { name: 'スイカ', c: '#3fa64f', d: '#0b4a1f', l: '#d5f6bf', ink: '#0a2c13', cheek: '#ff7a7a',
      tex(g, ol) {
        disc(g, 100, [[0, '#a6e27c'], [0.55, '#67bf56'], [1, '#2f9145']]);
        clip(g, 100, () => {
          g.strokeStyle = '#14602c'; g.lineJoin = 'round'; g.lineCap = 'round';
          for (const x of [-78, -46, 46, 78]) { const s = Math.sign(x), bow = Math.abs(x) * 0.42; g.lineWidth = 11; g.beginPath(); g.moveTo(x * 0.32, -100);
            for (let i = 0; i <= 12; i++) { const y = -96 + i * 16, k = Math.sqrt(Math.max(0, 1 - (y / 104) ** 2)); g.lineTo(s * (Math.abs(x) * 0.4 + bow * 1.45 * k) + (i % 2 ? 6 : -6), y); } g.stroke(); }
          g.lineWidth = 10; g.beginPath(); g.moveTo(0, -102); g.lineTo(5, -86); g.lineTo(-5, -72); g.lineTo(3, -60); g.stroke();
          g.beginPath(); g.moveTo(-3, 56); g.lineTo(5, 70); g.lineTo(-5, 84); g.lineTo(0, 102); g.stroke();
          disc(g, 50, [[0, 'rgba(186,234,142,.95)'], [0.7, 'rgba(170,226,128,.72)'], [1, 'rgba(160,220,120,0)']]);
        });
        ring(g, 100 - ol / 2, ol, '#0d4f24');
      } },
  ];

  /* ------------------------------------------------------- 💎 宝石クリスタル */
  const cutStone = (name, n, pal, ink, seed, opt = {}) => ({
    name, c: pal[1], d: mix(pal[0], '#000000', 0.45), l: pal[2], ink, cheek: opt.cheek || '#ff7fae', br: 99,
    tex(g, ol) { gem(g, n, pal, seed, opt); if (opt.extra) opt.extra(g); ring(g, 100 - ol / 2, ol, mix(pal[0], '#000000', 0.28)); },
  });
  const jewel = [null,
    cutStone('シトリン', 5, ['#e39a08', '#ffd52e', '#fffac2'], '#5c3b04', 3, { table: 60, mid: 84 }),
    cutStone('ペリドット', 6, ['#5a9a08', '#a4e52c', '#f3ffc4'], '#2b4706', 8, { table: 58, mid: 82 }),
    cutStone('サファイア', 8, ['#1331b4', '#3c6cff', '#cfe0ff'], '#0c1c62', 14, { table: 56 }),
    cutStone('カーネリアン', 7, ['#c23c04', '#ff7a24', '#ffe0b8'], '#5a1d02', 22, { table: 56 }),
    cutStone('アメジスト', 9, ['#5c17b8', '#a652ff', '#efd9ff'], '#33096e', 27, { table: 55 }),
    { name: 'パール', c: '#fdeef0', d: '#9d8596', l: '#ffffff', ink: '#574052', cheek: '#ff9fb8',
      tex(g, ol) {
        disc(g, 100, [[0, '#ffffff'], [0.6, '#fbf1ef'], [1, '#dccbd3']]);
        clip(g, 98, () => { // 真珠のてり
          g.lineCap = 'round';
          for (const [c, r, a, s, w] of [['rgba(255,176,206,.5)', 74, 0.3, 1.7, 26], ['rgba(166,214,255,.5)', 78, 2.3, 1.6, 24], ['rgba(190,246,214,.45)', 72, 4.2, 1.3, 22], ['rgba(255,226,170,.45)', 60, 5.5, 1, 18]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, a, a + s); g.stroke(); }
          disc(g, 66, [[0, 'rgba(255,255,255,.95)'], [0.6, 'rgba(255,252,250,.8)'], [1, 'rgba(255,250,248,0)']]);
        });
        ring(g, 100 - ol / 2, ol, '#b79fae');
      } },
    cutStone('ルビー', 10, ['#94042f', '#f01c50', '#ffc2cc'], '#48021a', 33, { table: 54, cheek: '#ffd0a8' }),
    { name: 'タイガーアイ', c: '#c98a2b', d: '#4a2606', l: '#ffe39a', ink: '#3a1d05', cheek: '#ff7a4a', fy: 13,
      tex(g, ol) {
        disc(g, 100, [[0, '#e9b04a'], [0.6, '#c17f24'], [1, '#7d460d']]);
        clip(g, 98, () => {
          const cols = ['#8a4f10', '#ffd879', '#a6641a', '#f3bd52', '#6b3a0a', '#ffe7a4', '#9c5a14', '#e0a138'];
          cols.forEach((c, i) => { const y = -84 + i * 24; g.strokeStyle = c; g.globalAlpha = 0.72; g.lineWidth = i % 2 ? 9 : 13; g.beginPath(); g.moveTo(-110, y + 16); g.bezierCurveTo(-50, y - 26, 30, y + 34, 110, y - 10); g.stroke(); });
          g.globalAlpha = 1;
          disc(g, 58, [[0, 'rgba(255,226,140,.95)'], [0.65, 'rgba(248,204,104,.8)'], [1, 'rgba(240,190,90,0)']]);
        });
        ring(g, 100 - ol / 2, ol, '#5c3108');
      } },
    cutStone('アクアマリン', 12, ['#0a86a6', '#35d3ea', '#e2fdff'], '#063c52', 41, { table: 54, mid: 80 }),
    cutStone('トパーズ', 14, ['#d86a00', '#ffb41a', '#fff3b4'], '#5e2c00', 46, { table: 52, mid: 80, cheek: '#ff6a3a' }),
    cutStone('ダイヤモンド', 16, ['#7fa4d8', '#dcefff', '#ffffff'], '#2b3f70', 53, { table: 52, mid: 78, edge: 1, tint: ['#ff9fd0', '#9fe8ff', '#fff0a0', '#c9b0ff', '#b4ffd8', '#ffffff'], tintAmt: 0.5,
      extra(g) { glint(g, -62, 46, 20); glint(g, 66, -42, 24); glint(g, 48, 66, 13); glint(g, -52, -62, 12); } }),
  ];

  /* --------------------------------------------------- 🪟 ステンドグラス */
  const glassOrb = (name, panes, ink, seed, opts = {}) => ({
    name, c: panes[0], d: mix(panes[0], '#0a0620', 0.55), l: mix(panes[1] || panes[0], '#ffffff', 0.45), ink, cheek: opts.cheek || '#ff88a8',
    tex(g, ol) {
      const n = opts.n || 6, lead = opts.lead || '#1c1535', inner = opts.inner || 52;
      disc(g, 100, [[0, mix(panes[0], '#ffffff', 0.35)], [0.65, panes[0]], [1, mix(panes[0], '#160d30', 0.35)]]);
      clip(g, 97, () => {
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * TAU - Math.PI / 2, a1 = ((i + 1) / n) * TAU - Math.PI / 2;
          g.fillStyle = panes[i % panes.length];
          g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 102, a0, a1); g.closePath(); g.fill();
        }
        disc(g, inner, [[0, mix(panes[0], '#ffffff', 0.6)], [0.72, mix(panes[0], '#ffffff', 0.22)], [1, panes[0]]]);
        g.strokeStyle = lead; g.lineWidth = 4.6;
        for (let i = 0; i < n; i++) { const a = (i / n) * TAU - Math.PI / 2; g.beginPath(); g.moveTo(...at(a, inner)); g.lineTo(...at(a, 102)); g.stroke(); }
        circle(g, 0, 0, inner); g.stroke();
        if (opts.extra) opts.extra(g, lead);
      });
      ring(g, 100 - ol / 2, ol * 1.1, lead);
      ring(g, 100 - ol * 1.5, ol * 0.4, 'rgba(255,232,165,.78)');
    },
  });
  const stained = [null,
    glassOrb('琥珀ガラス', ['#ffd447', '#ffaa2b', '#ffe885'], '#4d2b06', 1, { n: 5, inner: 56 }),
    glassOrb('若葉ガラス', ['#3ce09b', '#22b88f', '#8ef5c8'], '#0c4034', 2, { n: 6, inner: 56 }),
    glassOrb('群青ガラス', ['#4f7cff', '#7b9bff', '#3054d8'], '#14205c', 3, { n: 6, inner: 55 }),
    glassOrb('茜ガラス', ['#ff8438', '#ff5b45', '#ffc46a'], '#571e08', 4, { n: 7, inner: 54 }),
    glassOrb('菫ガラス', ['#b66bff', '#8c44eb', '#e2a6ff'], '#341366', 5, { n: 8, inner: 54 }),
    glassOrb('月白ガラス', ['#fff0b8', '#f2cf78', '#fffaf0'], '#5c4212', 6, { n: 8, inner: 56 }),
    glassOrb('紅玉ガラス', ['#f53862', '#ff6b72', '#c41645'], '#4a0620', 7, { n: 9, inner: 54, cheek: '#ffd09c' }),
    glassOrb('聖杯ガラス', ['#f7aa57', '#5ad9cc', '#ffdc96'], '#4a260a', 8, { n: 10, inner: 52 }),
    glassOrb('蒼穹ガラス', ['#2ec4ff', '#4b7bff', '#a8f4ff'], '#09245e', 9, { n: 10, inner: 52 }),
    glassOrb('光輪ガラス', ['#ffbf24', '#ff7a29', '#fff29c'], '#5c2600', 10, { n: 12, inner: 52, extra(g, lead) { g.strokeStyle = lead; g.lineWidth = 3.2; starPath(g, 6, 86, 52); g.stroke(); } }),
    glassOrb('バラ窓コア', ['#e84a8a', '#ffd44a', '#3ad6d0', '#7e5cff', '#ff7b47', '#4ea8ff'], '#210d4a', 11, {
      n: 12, inner: 48,
      extra(g, lead) {
        g.strokeStyle = lead; g.lineWidth = 3.6;
        circle(g, 0, 0, 76); g.stroke();
        for (let i = 0; i < 12; i++) { const [x, y] = at((i / 12) * TAU, 62); circle(g, x, y, 10); g.stroke(); }
        glint(g, -54, -44, 15, '#fff9db'); glint(g, 58, 36, 16, '#fff9db');
      },
    }),
  ];

  const SKINS = {
    sky: { id: 'sky', icon: '🌌', name: '夜空アルケミー', orbs: sky },
    stained: { id: 'stained', icon: '🪟', name: 'ステンドグラス', orbs: stained, mastery: true },
    wagashi: { id: 'wagashi', icon: '🍵', name: '和菓子スイカ', orbs: wagashi },
    jewel: { id: 'jewel', icon: '💎', name: '宝石クリスタル', orbs: jewel },
  };

  /* 光と影。玉が転がっても光源は左上のまま動かない。 */
  const lightLayer = (g, o) => {
    const r = o.br || 100;
    const sh = g.createRadialGradient(-24, -30, r * 0.5, -10, -12, r * 1.22);
    sh.addColorStop(0, rgba(o.d, 0)); sh.addColorStop(0.55, rgba(o.d, 0.06)); sh.addColorStop(1, rgba(o.d, 0.6));
    g.fillStyle = sh; circle(g, 0, 0, r); g.fill();
    g.lineCap = 'round';
    g.strokeStyle = rgba(o.l, 0.5); g.lineWidth = 6; g.beginPath(); g.arc(0, 0, r - 10, 0.3, 1.2); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.42)'; g.lineWidth = 3.2; g.beginPath(); g.arc(0, 0, r - 8, Math.PI * 1.02, Math.PI * 1.18); g.stroke();
    g.save(); g.translate(-r * 0.4, -r * 0.57); g.rotate(-0.62);
    const gl = g.createLinearGradient(0, -14, 0, 14);
    gl.addColorStop(0, 'rgba(255,255,255,.96)'); gl.addColorStop(1, 'rgba(255,255,255,.3)');
    g.fillStyle = gl; g.beginPath(); g.ellipse(0, 0, r * 0.27, r * 0.125, 0, 0, TAU); g.fill();
    g.restore();
    dot(g, -r * 0.69, -r * 0.28, r * 0.055, 'rgba(255,255,255,.85)');
  };

  /* ---- スプライト（大きさが変わったときだけ作り直す） ---- */
  const cache = new Map();
  let scale = 1;
  const setScale = (s) => { if (Math.abs(s - scale) / scale > 0.02) { scale = s; cache.clear(); } };
  const sprite = (skin, tier) => {
    const key = skin + tier;
    let s = cache.get(key);
    if (s) return s;
    const o = SKINS[skin].orbs[tier], R = RADII[tier], half = R * PAD, px = Math.ceil(half * 2 * scale);
    const layer = (fn) => bake(px, px, (g) => { g.translate(px / 2, px / 2); g.scale((px / 2) / (PAD * 100), (px / 2) / (PAD * 100)); fn(g); });
    const ol = (100 * (1.5 + 0.013 * R)) / R;
    s = { tex: layer((g) => o.tex(g, ol)), light: layer((g) => lightLayer(g, o)), half, o };
    cache.set(key, s);
    return s;
  };

  /* やわらかい光の玉（加算合成で使う） */
  const glowCache = new Map();
  const glow = (color) => {
    let c = glowCache.get(color);
    if (!c) {
      c = bake(64, 64, (g) => {
        const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        gr.addColorStop(0, rgba(color, 1)); gr.addColorStop(0.25, rgba(color, 0.55)); gr.addColorStop(0.6, rgba(color, 0.13)); gr.addColorStop(1, rgba(color, 0));
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      }); glowCache.set(color, c);
    }
    return c;
  };

  /* ---- 顔 ---- */
  const MOOD = { idle: 0, happy: 1, scared: 2, dizzy: 3, excited: 4, sleep: 5, fall: 6 };
  const mouth = (g, kind, w, y, ink) => {
    g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 4.6; g.beginPath();
    if (kind === 'smile') { g.arc(0, y - w * 0.55, w, 0.18 * Math.PI, 0.82 * Math.PI); g.stroke(); }
    else if (kind === 'cat') { g.arc(-w / 2, y - 3, w / 2, 0.05, Math.PI - 0.05); g.stroke(); g.beginPath(); g.arc(w / 2, y - 3, w / 2, 0.05, Math.PI - 0.05); g.stroke(); }
    else if (kind === 'o') { g.ellipse(0, y, w * 0.5, w * 0.62, 0, 0, TAU); g.fill(); }
    else if (kind === 'smirk') { g.moveTo(-w * 0.7, y); g.quadraticCurveTo(w * 0.35, y + 7, w, y - 6); g.stroke(); }
    else if (kind === 'wavy') { g.moveTo(-w, y); for (let i = 0; i < 4; i++) g.quadraticCurveTo(-w + (i + 0.5) * w * 0.5, y + (i % 2 ? 6 : -6), -w + (i + 1) * w * 0.5, y); g.stroke(); }
    else {
      const fang = kind === 'fang', h = fang ? w * 0.72 : w * 1.05;
      g.moveTo(-w, y - 4); g.quadraticCurveTo(0, y + (fang ? 1 : -1), w, y - 4);
      g.bezierCurveTo(w * 0.96, y + h, -w * 0.96, y + h, -w, y - 4); g.closePath();
      g.fillStyle = '#7b1230'; g.fill();
      g.save(); g.clip(); oval(g, 0, y + h * 0.78, w * 0.62, h * 0.42, 0, '#ff8596'); if (fang) { g.fillStyle = '#fff'; poly(g, [[w * 0.3, y - 5], [w * 0.8, y - 5], [w * 0.55, y + 6]]); g.fill(); } g.restore();
      g.lineWidth = 3.4; g.stroke();
    }
  };
  /* g は玉の中心・半径100の座標。v = { mood, blink, lx, ly, t } */
  const face = (g, tier, o, v) => {
    const f = FACE[tier], ink = o.ink, m = v.mood, ex = f.ex, es = f.es;
    g.save(); g.translate(o.fx || 0, o.fy || 0); g.lineCap = 'round'; g.lineJoin = 'round';
    g.globalAlpha = m === MOOD.happy || m === MOOD.excited ? 0.75 : 0.5;
    oval(g, -ex - 12, f.ey + 17, 9.5, 6, 0, o.cheek); oval(g, ex + 12, f.ey + 17, 9.5, 6, 0, o.cheek);
    g.globalAlpha = 1;
    for (const s of [-1, 1]) {
      const x = s * ex, y = f.ey;
      g.strokeStyle = g.fillStyle = ink; g.lineWidth = 5.4;
      if (m === MOOD.happy) { g.beginPath(); g.arc(x, y + es * 0.55, es * 0.98, 1.14 * Math.PI, 1.86 * Math.PI); g.stroke(); continue; }
      if (m === MOOD.sleep) { g.beginPath(); g.arc(x, y - es * 0.3, es * 0.95, 0.16 * Math.PI, 0.84 * Math.PI); g.stroke(); continue; }
      if (m === MOOD.dizzy) {
        g.lineWidth = 3.8; g.beginPath();
        for (let i = 0; i < 24; i++) { const a = i * 0.52 + v.t * 9 * s, r = i * es * 0.052; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); }
        g.stroke(); continue;
      }
      if (m === MOOD.scared) {
        const j = Math.sin(v.t * 46 + s) * 0.9;
        dot(g, x, y, es * 1.16, '#fff'); g.lineWidth = 3.6; g.stroke();
        dot(g, x + v.lx * es * 0.4 + j, y + v.ly * es * 0.4, es * 0.42, ink);
        g.lineWidth = 4.2; g.beginPath(); g.moveTo(x - s * es * 0.9, y - es * 2); g.lineTo(x + s * es * 0.7, y - es * 1.55); g.stroke();
        continue;
      }
      const big = m === MOOD.excited || m === MOOD.fall ? 1.18 : 1;
      const open = clamp(1 - v.blink, 0, 1), w = es * big, h = es * 1.26 * big * open;
      if (h < es * 0.24) { g.beginPath(); g.moveTo(x - es * 0.9, y + 2); g.quadraticCurveTo(x, y + es * 0.55, x + es * 0.9, y + 2); g.stroke(); continue; }
      const px = x + v.lx * es * 0.3, py = y + v.ly * es * 0.26;
      g.beginPath(); g.ellipse(px, py, w * 0.86, h, 0, 0, TAU); g.fill();
      if (f.star || m === MOOD.excited) { g.fillStyle = '#fff'; starPath(g, 4, w * 0.62, w * 0.2, v.t * 0.8, px - w * 0.12, py - h * 0.28); g.fill(); }
      else dot(g, px - w * 0.26 + v.lx * 1.4, py - h * 0.36, w * 0.36, '#fff');
      g.globalAlpha = 0.85; dot(g, px + w * 0.3, py + h * 0.4, w * 0.17, '#fff'); g.globalAlpha = 1;
      if (f.lid && m === MOOD.idle) { // 半目（まぶたは玉の色で隠す）
        g.save(); g.beginPath(); g.ellipse(px, py, w * 0.98, h * 1.08, 0, 0, TAU); g.clip();
        g.fillStyle = o.c; g.fillRect(px - es * 1.6, py - h * 1.3, es * 3.2, h * (0.3 + f.lid * 1.6)); g.restore();
        g.strokeStyle = ink; g.lineWidth = 4.4; g.beginPath(); const ly = py - h + h * f.lid * 1.6; g.moveTo(px - w * 1.02, ly); g.lineTo(px + w * 1.02, ly); g.stroke();
      }
      if (f.lash) { g.lineWidth = 3.4; g.beginPath(); g.moveTo(px + s * w * 0.72, py - h * 0.6); g.lineTo(px + s * w * 1.42, py - h * 0.95); g.stroke(); }
      if (f.brow) { g.lineWidth = 5.6; g.beginPath(); g.moveTo(x - s * es * 1.05, y - es * 1.35); g.lineTo(x + s * es * 0.9, y - es * (1.35 + f.brow * 2)); g.stroke(); }
    }
    if (m === MOOD.happy || m === MOOD.excited) mouth(g, 'open', Math.max(11, f.mw), f.my, ink);
    else if (m === MOOD.scared) mouth(g, 'wavy', 12, f.my + 5, ink);
    else if (m === MOOD.dizzy || m === MOOD.sleep) mouth(g, 'o', 7, f.my + 2, ink);
    else if (m === MOOD.fall) mouth(g, 'o', 15, f.my + 4, ink);
    else mouth(g, f.mouth, f.mw, f.my, ink);
    if (m === MOOD.scared) {
      const y = f.ey - 26 + ((v.t * 26) % 14);
      g.fillStyle = '#bfeaff'; g.beginPath(); g.moveTo(ex + 26, y - 13); g.quadraticCurveTo(ex + 35, y + 3, ex + 26, y + 5); g.quadraticCurveTo(ex + 17, y + 3, ex + 26, y - 13); g.fill();
    }
    g.restore();
  };

  /* 一枚絵としての玉（HUD・図鑑・カバー用） */
  const orb = (g, skin, tier, x, y, r, opt = {}) => {
    const s = sprite(skin, tier), h = r * PAD;
    g.save(); g.translate(x, y);
    if (opt.sx) g.scale(opt.sx, opt.sy);
    g.save(); g.rotate(opt.rot || 0); g.drawImage(s.tex, -h, -h, h * 2, h * 2); g.restore();
    g.drawImage(s.light, -h, -h, h * 2, h * 2);
    if (opt.face !== false) {
      g.rotate((opt.rot || 0) * (opt.faceRot === undefined ? 1 : opt.faceRot)); g.scale(r / 100, r / 100);
      face(g, tier, s.o, { mood: opt.mood || 0, blink: opt.blink || 0, lx: opt.lx || 0, ly: opt.ly || 0, t: opt.t || 0 });
    }
    g.restore();
  };

  /* スプライトを通さず、描く先の解像度でそのまま描く（HUD・図鑑・カバー用） */
  const paint = (g, skin, tier, x, y, r, opt = {}) => {
    const o = SKINS[skin].orbs[tier], R = RADII[tier];
    g.save(); g.translate(x, y); g.scale(r / 100, r / 100);
    if (opt.sx) g.scale(opt.sx, opt.sy);
    g.save(); g.rotate(opt.rot || 0); o.tex(g, opt.ol || (100 * (1.5 + 0.013 * R)) / R); g.restore();
    lightLayer(g, o);
    if (opt.face !== false) { g.rotate(opt.rot || 0); face(g, tier, o, { mood: opt.mood || 0, blink: opt.blink || 0, lx: opt.lx || 0, ly: opt.ly || 0, t: opt.t || 0 }); }
    g.restore();
  };

  return { PAD, SKINS, MOOD, paint, makeCanvas, sketch, bake, seeded, rgba, mix, circle, dot, oval, starPath, glint, poly, at, setScale, sprite, glow, face, orb, get scale() { return scale; } };
})();

/* ---- 瓶・背景・案内役 ---- */
const Scene = (() => {
  const { TAU, JAR } = Core;
  const { rgba, mix, dot, oval, glint, poly, at, seeded, bake, starPath, circle } = Art;
  const BOX = { x: -46, y: -56, w: 492, h: 584 }; // 瓶スプライトが占めるワールド範囲
  const T = 12;                                    // ガラスの厚み

  const jarPath = (g, inset, top) => {
    const x0 = -inset, x1 = JAR.w + inset, y1 = JAR.h + inset, r = JAR.corner + inset;
    g.beginPath(); g.moveTo(x0, top); g.lineTo(x0, y1 - r);
    g.arc(x0 + r, y1 - r, r, Math.PI, Math.PI / 2, true);
    g.lineTo(x1 - r, y1);
    g.arc(x1 - r, y1 - r, r, Math.PI / 2, 0, true); g.lineTo(x1, top);
  };
  const vert = (g, y0, y1, stops) => {
    const gr = g.createLinearGradient(0, y0, 0, y1);
    stops.forEach(([p, c]) => gr.addColorStop(p, c)); return gr;
  };
  const horz = (g, x0, x1, stops) => {
    const gr = g.createLinearGradient(x0, 0, x1, 0);
    stops.forEach(([p, c]) => gr.addColorStop(p, c)); return gr;
  };
  const rr = (g, x, y, w, h, r) => {
    g.beginPath(); g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };

  const LOOK = {
    sky: {
      inside: [[0, 'rgba(12,24,66,.30)'], [0.45, 'rgba(20,42,104,.52)'], [1, 'rgba(48,96,170,.62)']],
      halo: 'rgba(120,196,255,.30)', glass: 'rgba(176,216,255,.26)', edge: 'rgba(222,240,255,.80)',
      inner: 'rgba(200,228,255,.38)', tick: 'rgba(200,226,255,.42)', etch: '#ffdf9a',
      rimD: '#8a5a1c', rim: '#e0a84a', rimL: '#fff0bf',
    },
    wagashi: {
      inside: [[0, 'rgba(255,255,255,.50)'], [0.5, 'rgba(255,253,246,.66)'], [1, 'rgba(255,246,226,.82)']],
      halo: 'rgba(255,255,255,.75)', glass: 'rgba(150,206,206,.30)', edge: 'rgba(72,132,140,.78)',
      inner: 'rgba(96,156,162,.42)', tick: 'rgba(120,90,60,.34)', etch: '#e2745e',
      rimD: '#7c1613', rim: '#cf3a2c', rimL: '#ff9b7c',
    },
    jewel: {
      inside: [[0, 'rgba(4,38,46,.30)'], [0.5, 'rgba(6,58,66,.54)'], [1, 'rgba(28,128,128,.60)']],
      halo: 'rgba(150,255,236,.26)', glass: 'rgba(196,255,246,.24)', edge: 'rgba(226,255,250,.85)',
      inner: 'rgba(190,255,244,.38)', tick: 'rgba(196,255,246,.36)', etch: '#ffc4e2',
      rimD: '#7a5a78', rim: '#d9c3e0', rimL: '#ffffff',
    },
    stained: {
      inside: [[0, 'rgba(22,16,58,.36)'], [0.5, 'rgba(34,26,86,.56)'], [1, 'rgba(72,46,120,.62)']],
      halo: 'rgba(255,214,120,.28)', glass: 'rgba(255,234,186,.22)', edge: 'rgba(255,238,192,.84)',
      inner: 'rgba(235,204,132,.44)', tick: 'rgba(255,224,150,.42)', etch: '#ffe082',
      rimD: '#5a3a10', rim: '#d9a43c', rimL: '#fff4c4',
    },
  };

  /* 口のふち：奥の半円を先に、手前の半円を玉のあとに描くと、玉が瓶の中に入って見える */
  const lip = (g, L, front) => {
    const a = front ? [0, Math.PI] : [Math.PI, TAU];
    g.lineCap = 'round';
    for (const [w, c, dy] of [[15, L.rimD, 0], [11, L.rim, -0.5], [3.4, L.rimL, front ? -3 : -2]]) {
      g.strokeStyle = c; g.lineWidth = w; g.globalAlpha = front ? 1 : 0.78;
      g.beginPath(); g.ellipse(JAR.w / 2, -30 + dy, JAR.w / 2 + 17, 9, 0, a[0], a[1]); g.stroke();
    }
    g.globalAlpha = 1;
  };

  const shadow = (g, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(200, 518, 214, 9, 0, 0, TAU); g.fill(); };
  const stand = {
    sky(g) { // 真鍮の台座
      const brass = horz(g, -10, 410, [[0, '#7d4d14'], [0.16, '#e3ad4e'], [0.3, '#fff0bd'], [0.5, '#d79b3d'], [0.82, '#a96f22'], [1, '#6a3f0e']]);
      shadow(g, 'rgba(2,8,28,.42)');
      g.fillStyle = brass; g.strokeStyle = '#5b350b'; g.lineWidth = 2;
      for (const x of [34, 366]) {
        g.beginPath(); g.moveTo(x - 17, 498); g.quadraticCurveTo(x - 20, 516, x - 24, 518); g.lineTo(x + 24, 518);
        g.quadraticCurveTo(x + 20, 516, x + 17, 498); g.closePath(); g.fill(); g.stroke();
      }
      rr(g, 2, 484, 396, 17, 8); g.fill(); g.stroke();
      g.fillStyle = 'rgba(255,248,214,.6)'; rr(g, 12, 487, 376, 3.4, 1.7); g.fill();
      for (let i = 0; i < 17; i++) if (i !== 8) dot(g, 40 + i * 20, 494.5, 1.7, '#6d420f');
      dot(g, 200, 494, 12, '#5b350b'); dot(g, 200, 494, 10, '#ffd66b');
      g.fillStyle = '#a4620f'; starPath(g, 5, 7.4, 3.4, -Math.PI / 2, 200, 494.4); g.fill();
    },
    wagashi(g) { // 座布団
      shadow(g, 'rgba(96,54,24,.26)');
      g.fillStyle = vert(g, 478, 520, [[0, '#4a63b4'], [0.5, '#30458f'], [1, '#202f6a']]);
      g.strokeStyle = '#18234f'; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(-8, 482); g.quadraticCurveTo(200, 494, 408, 482); g.quadraticCurveTo(420, 500, 410, 516);
      g.quadraticCurveTo(200, 524, -10, 516); g.quadraticCurveTo(-20, 500, -8, 482); g.closePath(); g.fill(); g.stroke();
      g.save(); g.clip(); g.strokeStyle = 'rgba(255,255,255,.26)'; g.lineWidth = 1.6;
      for (let r = 0; r < 3; r++) for (let i = -1; i < 22; i++) for (const q of [11, 6.5]) {
        g.beginPath(); g.arc(i * 21 + (r % 2 ? 10.5 : 0), 498 + r * 11, q, Math.PI, TAU); g.stroke();
      }
      g.restore();
      for (const x of [-12, 412]) {
        dot(g, x, 499, 5, '#f7c544'); g.strokeStyle = '#f7c544'; g.lineWidth = 2;
        for (const k of [-4, -1.4, 1.4, 4]) { g.beginPath(); g.moveTo(x, 501); g.lineTo(x + k, 516); g.stroke(); }
      }
    },
    jewel(g) { // 水晶の台座
      shadow(g, 'rgba(0,20,26,.42)');
      const cols = ['#ffd3ea', '#f59fd0', '#ffffff', '#d987c8', '#ffe6f4', '#c67ad0'];
      const n = 12, top = 484, bot = 516, tri = (c, p) => { g.fillStyle = c; poly(g, p); g.fill(); };
      for (let i = 0; i < n; i++) {
        const x0 = 4 + (392 / n) * i, x1 = x0 + 392 / n, m = (x0 + x1) / 2, k0 = 24 + (352 / n) * i, k1 = k0 + 352 / n;
        tri(cols[i % 6], [[x0, top], [x1, top], [m, 499]]); tri(cols[(i + 2) % 6], [[x0, top], [m, 499], [k0, bot]]);
        tri(cols[(i + 4) % 6], [[m, 499], [k1, bot], [k0, bot]]); tri(cols[(i + 1) % 6], [[x1, top], [m, 499], [k1, bot]]);
      }
      g.strokeStyle = '#9a5aa6'; g.lineWidth = 2; poly(g, [[4, top], [396, top], [376, bot], [24, bot]]); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(6, 484, 388, 3);
    },
    stained(g) { // 聖堂の真鍮とステンドグラス台座
      shadow(g, 'rgba(10,6,28,.45)');
      g.fillStyle = horz(g, 0, 400, [[0, '#5a3c14'], [0.25, '#e3b24c'], [0.5, '#fff0be'], [0.75, '#c78c28'], [1, '#4c300f']]);
      g.strokeStyle = '#2d1c0c'; g.lineWidth = 2.2;
      rr(g, 2, 484, 396, 30, 8); g.fill(); g.stroke();
      const panes = ['#e03c5e', '#ffd24c', '#38c7c2', '#7058eb', '#ff8040'];
      for (let i = 0; i < 10; i++) {
        const x = 24 + i * 36;
        g.fillStyle = panes[i % 5]; rr(g, x, 490, 26, 18, 5); g.fill();
        g.strokeStyle = '#24163e'; g.lineWidth = 2; g.stroke();
      }
      dot(g, 200, 499, 13, '#24163e'); dot(g, 200, 499, 10, '#ffe078');
      g.fillStyle = '#e03c5e'; starPath(g, 6, 7.5, 3.6, -Math.PI / 2, 200, 499); g.fill();
    },
  };

  const jarBack = (g, id) => {
    const L = LOOK[id];
    stand[id](g);
    jarPath(g, T, -30); g.closePath(); g.fillStyle = vert(g, -30, JAR.h + T, L.inside); g.fill();
    g.save(); jarPath(g, 0, -30); g.closePath(); g.clip();
    const h = g.createRadialGradient(200, 330, 10, 200, 330, 290);
    h.addColorStop(0, L.halo); h.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = h; g.fillRect(0, -30, 400, 510);
    g.restore();
    g.strokeStyle = L.tick; g.lineCap = 'round'; // 目盛り
    for (let i = 1; i < 18; i++) {
      const y = i * 26, big = i % 2 === 0;
      if (y > JAR.h - 62) break;
      g.lineWidth = big ? 2 : 1.4; g.beginPath(); g.moveTo(394, y); g.lineTo(big ? 376 : 384, y); g.stroke();
    }
    lip(g, L, false);
  };

  const jarFront = (g, id) => {
    const L = LOOK[id], C = JAR.corner;
    g.save(); jarPath(g, T, -30); g.lineTo(JAR.w, -30); // 壁の断面（外形から内形を引く）
    g.lineTo(JAR.w, JAR.h - C); g.arc(JAR.w - C, JAR.h - C, C, 0, Math.PI / 2);
    g.lineTo(C, JAR.h); g.arc(C, JAR.h - C, C, Math.PI / 2, Math.PI); g.lineTo(0, -30); g.closePath();
    g.fillStyle = L.glass; g.fill(); g.restore();
    g.lineWidth = 2.4; g.strokeStyle = L.edge; jarPath(g, T, -26); g.stroke();
    g.lineWidth = 1.4; g.strokeStyle = L.inner; jarPath(g, 0, -26); g.stroke();
    /* 映りこみ */
    g.fillStyle = vert(g, 10, 400, [[0, 'rgba(255,255,255,.46)'], [0.5, 'rgba(255,255,255,.18)'], [1, 'rgba(255,255,255,0)']]);
    rr(g, 11, 12, 11, 370, 5.5); g.fill();
    g.fillStyle = vert(g, 10, 300, [[0, 'rgba(255,255,255,.28)'], [1, 'rgba(255,255,255,0)']]); rr(g, 27, 18, 4, 250, 2); g.fill();
    g.fillStyle = vert(g, 200, 440, [[0, 'rgba(255,255,255,0)'], [1, 'rgba(255,255,255,.24)']]); rr(g, 383, 210, 6, 200, 3); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.42)'; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.arc(C, JAR.h - C, C + 3, Math.PI * 0.56, Math.PI * 0.86); g.stroke();
    g.lineWidth = 3.4; g.strokeStyle = 'rgba(255,255,255,.3)';
    g.beginPath(); g.moveTo(96, JAR.h + 6); g.lineTo(290, JAR.h + 6); g.stroke();
    if (id === 'jewel') { // 切子の模様
      g.save(); jarPath(g, T, 392); g.closePath(); g.clip();
      g.strokeStyle = 'rgba(235,255,250,.20)'; g.lineWidth = 1.2; g.beginPath();
      for (let i = -4; i < 24; i++) {
        g.moveTo(i * 26, 392); g.lineTo(i * 26 + 92, 484); g.moveTo(i * 26 + 92, 392); g.lineTo(i * 26, 484);
      }
      g.stroke(); g.restore();
    }
    lip(g, L, true);
  };

  /* ガラスに彫られた錬成陣。コンボで光る。中心 (0,0)・半径 100 */
  const etch = (g, id) => {
    const c = LOOK[id].etch;
    g.strokeStyle = g.fillStyle = c; g.lineWidth = 1.7; g.lineCap = 'round'; g.lineJoin = 'round';
    circle(g, 0, 0, 98); g.stroke(); circle(g, 0, 0, 84); g.stroke();
    if (id === 'sky') {
      for (const r of [0, Math.PI]) {
        g.beginPath(); for (let i = 0; i < 3; i++) g[i ? 'lineTo' : 'moveTo'](...at(r - Math.PI / 2 + (i * TAU) / 3, 84));
        g.closePath(); g.stroke();
      }
      circle(g, 0, 0, 42); g.stroke(); starPath(g, 5, 26, 11); g.stroke();
      for (let i = 0; i < 11; i++) { const [x, y] = at((i / 11) * TAU - Math.PI / 2, 91); dot(g, x, y, 3.2, c); }
      for (let i = 0; i < 44; i++) { const a = (i / 44) * TAU; g.beginPath(); g.moveTo(...at(a, 98)); g.lineTo(...at(a, i % 4 ? 101 : 104)); g.stroke(); }
      for (let i = 0; i < 6; i++) { const [x, y] = at((i / 6) * TAU - Math.PI / 6, 60); circle(g, x, y, 7); g.stroke(); }
    } else if (id === 'wagashi') { // 桜の紋
      for (let i = 0; i < 5; i++) {
        g.save(); g.rotate((i / 5) * TAU);
        g.beginPath(); g.moveTo(0, -14); g.bezierCurveTo(-34, -26, -32, -66, -8, -76); g.lineTo(0, -66); g.lineTo(8, -76);
        g.bezierCurveTo(32, -66, 34, -26, 0, -14); g.stroke();
        for (const k of [-0.24, 0, 0.24]) {
          const p = at(-Math.PI / 2 + k, 38);
          g.beginPath(); g.moveTo(...at(-Math.PI / 2 + k, 18)); g.lineTo(...p); g.stroke(); dot(g, p[0], p[1], 2.4, c);
        }
        g.restore();
      }
      circle(g, 0, 0, 9); g.stroke();
      for (let i = 0; i < 40; i++) { const [x, y] = at((i / 40) * TAU, 91); dot(g, x, y, 1.8, c); }
    } else if (id === 'stained') { // ゴシック・バラ窓の紋
      circle(g, 0, 0, 62); g.stroke(); circle(g, 0, 0, 32); g.stroke();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        g.beginPath(); g.moveTo(...at(a, 32)); g.lineTo(...at(a, 98)); g.stroke();
        const [x, y] = at(a + TAU / 24, 73); circle(g, x, y, 10); g.stroke();
      }
      starPath(g, 6, 30, 14); g.stroke();
    } else { // ブリリアントカットの図面
      const n = 8, R = 84, M = 62, K = 40; g.beginPath();
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU, h = TAU / n / 2;
        g.moveTo(...at(a, K)); g.lineTo(...at(a + 2 * h, K)); g.lineTo(...at(a + h, M)); g.lineTo(...at(a, K));
        g.lineTo(...at(a, R)); g.lineTo(...at(a + h, M)); g.lineTo(...at(a + h, R)); g.moveTo(...at(a + h, M)); g.lineTo(...at(a + 2 * h, R));
      }
      g.stroke();
      for (let i = 0; i < 16; i++) { const [x, y] = at((i / 16) * TAU, 91); poly(g, [[x, y - 3.4], [x + 3.4, y], [x, y + 3.4], [x - 3.4, y]]); g.fill(); }
    }
  };

  const sprites = new Map(); let sc = 0;
  const jar = (id, scale) => {
    if (scale !== sc) { sprites.clear(); sc = scale; }
    let s = sprites.get(id);
    if (!s) {
      const mk = (fn) => bake(BOX.w * scale, BOX.h * scale, (g) => { g.scale(scale, scale); g.translate(-BOX.x, -BOX.y); fn(g, id); }), k = scale * 1.3;
      s = { back: mk(jarBack), front: mk(jarFront), etch: bake(220 * k, 220 * k, (g) => { g.scale(k, k); g.translate(110, 110); etch(g, id); }) }; sprites.set(id, s);
    }
    return s;
  };

  /* ---------------------------------------------------------------- 背景 -- */
  const ridge = (g, w, y, amp, seed, c, H) => { // 丘のシルエット
    const rnd = seeded(seed), a = rnd() * 9, b = rnd() * 9;
    g.fillStyle = c; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= w + 8; x += 8) g.lineTo(x, y - Math.sin((x / w) * 5 + a) * amp - Math.sin((x / w) * 11 + b) * amp * 0.45);
    g.lineTo(w + 8, H); g.closePath(); g.fill();
  };
  const blob = (g, x, y, r, c, a) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, rgba(c, a)); gr.addColorStop(1, rgba(c, 0)); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  };

  const BACK = {
    /* 夜明け前の天文台 */
    sky(g, w, h, f, u) {
      g.fillStyle = vert(g, 0, h, [[0, '#0a1236'], [0.4, '#16307a'], [0.7, '#2b6aa6'], [0.87, '#74bfc6'], [0.95, '#ffdca0'], [1, '#ffb877']]);
      g.fillRect(0, 0, w, h);
      const rnd = seeded(2026), M = Math.max(w, h);
      g.save(); g.translate(w * 0.5, h * 0.36); g.rotate(-0.62); // 天の川
      for (let i = 0; i < 46; i++) {
        const x = (rnd() - 0.5) * M * 1.5, y = (rnd() + rnd() - 1) * M * 0.13;
        blob(g, x, y, M * (0.05 + rnd() * 0.11), ['#6f9cff', '#8f7bff', '#5fd6e8', '#ffb6e6'][i % 4], 0.075);
      }
      for (let i = 0; i < M * 0.9; i++) {
        const y = (rnd() + rnd() + rnd() - 1.5) * M * 0.12;
        dot(g, (rnd() - 0.5) * M * 1.5, y, 0.35 + rnd() * 0.75 * u, `rgba(255,255,255,${0.12 + rnd() * 0.42})`);
      }
      g.restore();
      g.save(); g.translate(f.x, f.y); // 瓶を中心にした天球儀の同心円と経線
      g.strokeStyle = 'rgba(255,224,160,.17)'; g.lineWidth = 1.3 * u;
      for (const r of [0.62, 0.78, 1.0, 1.28]) { circle(g, 0, 0, f.r * r); g.stroke(); }
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * TAU, k = i % 6 === 0 ? 0.055 : 0.028;
        g.beginPath(); g.moveTo(...at(a, f.r)); g.lineTo(...at(a, f.r * (1 + k))); g.stroke();
      }
      g.strokeStyle = 'rgba(255,224,160,.085)';
      for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; g.beginPath(); g.moveTo(...at(a, f.r * 0.62)); g.lineTo(...at(a, f.r * 1.9)); g.stroke(); }
      g.restore();
      for (let i = 0; i < 150; i++) dot(g, rnd() * w, Math.pow(rnd(), 1.3) * h * 0.8, (0.5 + rnd() * 1.1) * u, `rgba(255,250,232,${0.25 + rnd() * 0.65})`);
      const sets = [ // 星座
        [[0.05, 0.3], [0.1, 0.24], [0.145, 0.27], [0.19, 0.2], [0.15, 0.36], [0.2, 0.42]],
        [[0.8, 0.52], [0.85, 0.46], [0.9, 0.5], [0.95, 0.43], [0.9, 0.6], [0.94, 0.66]],
        [[0.06, 0.62], [0.12, 0.57], [0.17, 0.63], [0.11, 0.7], [0.06, 0.62]],
      ];
      for (const s of sets) {
        g.strokeStyle = 'rgba(255,232,180,.30)'; g.lineWidth = 1.1 * u;
        g.beginPath(); s.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * w, y * h)); g.stroke();
        s.forEach(([x, y], i) => glint(g, x * w, y * h, (i % 2 ? 6 : 9) * u, 'rgba(255,246,214,.95)'));
      }
      ridge(g, w, h * 0.905, h * 0.02, 3, '#2c5f8f', h); ridge(g, w, h * 0.935, h * 0.022, 8, '#1b3f70', h);
      const ox = w > h ? w * 0.13 : w * 0.17, oy = h * 0.925, k = (w > h ? 1.25 : 0.8) * u;
      g.fillStyle = '#122a55'; g.fillRect(ox - 25 * k, oy - 34 * k, 50 * k, 60 * k);
      g.beginPath(); g.arc(ox, oy - 34 * k, 28 * k, Math.PI, 0); g.fill();
      g.save(); g.translate(ox + 4 * k, oy - 44 * k); g.rotate(-0.75);
      g.fillStyle = '#e8b65a'; g.fillRect(6 * k, -5 * k, 36 * k, 10 * k); g.fillStyle = '#fff0c4'; g.fillRect(38 * k, -6.5 * k, 5 * k, 13 * k); g.restore();
      g.fillStyle = '#ffd98a'; for (const [x, y] of [[-12, -18], [4, -18], [-12, -2], [4, -2]]) g.fillRect(ox + x * k, oy + y * k, 8 * k, 9 * k);
      ridge(g, w, h * 0.968, h * 0.016, 21, '#0d2047', h);
      g.fillStyle = '#0d2047';
      for (let i = 0; i < 34; i++) {
        const x = rnd() * w, s = (14 + rnd() * 22) * u, y = h * 0.972 + rnd() * 6;
        if (Math.abs(x - ox) < 44 * k) continue;
        for (let j = 0; j < 3; j++) {
          poly(g, [[x, y - s * (1.25 - j * 0.32)], [x - s * (0.2 + j * 0.1), y - s * (0.62 - j * 0.3)], [x + s * (0.2 + j * 0.1), y - s * (0.62 - j * 0.3)]]); g.fill();
        }
      }
    },

    /* 花見の茶席 */
    wagashi(g, w, h, f, u) {
      g.fillStyle = vert(g, 0, h, [[0, '#fdf3dc'], [0.55, '#fbe5c6'], [1, '#f3c99b']]); g.fillRect(0, 0, w, h);
      const rnd = seeded(77);
      for (let i = 0; i < (w * h) / 5200; i++) { // 和紙の繊維
        const x = rnd() * w, y = rnd() * h, a = rnd() * 3;
        g.strokeStyle = `rgba(160,110,60,${0.03 + rnd() * 0.06})`; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y);
        g.quadraticCurveTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14, x + Math.cos(a + 0.7) * 26, y + Math.sin(a + 0.7) * 26); g.stroke();
      }
      const sy = f.y - f.r * 0.12, sun = g.createRadialGradient(f.x, sy, 0, f.x, sy, f.r * 0.98);
      sun.addColorStop(0, '#ff9d7a'); sun.addColorStop(0.85, '#f26a55'); sun.addColorStop(1, '#ea5a4a');
      g.fillStyle = sun; circle(g, f.x, sy, f.r * 0.98); g.fill();
      const fx = w * 0.5, fy = h * 0.9, fw = Math.max(w * 0.62, 420 * u), fh = Math.min(h * 0.44, fw * 0.42); // 富士
      const mt = () => {
        g.beginPath(); g.moveTo(fx - fw, fy); g.quadraticCurveTo(fx - fw * 0.36, fy - fh * 0.34, fx - fw * 0.13, fy - fh);
        g.lineTo(fx + fw * 0.13, fy - fh); g.quadraticCurveTo(fx + fw * 0.36, fy - fh * 0.34, fx + fw, fy); g.closePath();
      };
      g.fillStyle = vert(g, fy - fh, fy, [[0, '#5b76c4'], [0.6, '#8ba6dc'], [1, '#d7dcef']]); mt(); g.fill();
      g.save(); mt(); g.clip(); g.fillStyle = '#fffaf2'; g.beginPath(); g.moveTo(fx - fw * 0.3, fy - fh * 1.05); g.lineTo(fx - fw * 0.235, fy - fh * 0.66);
      for (let i = 0; i <= 8; i++) g.lineTo(fx - fw * 0.235 + (fw * 0.47 * i) / 8, fy - fh * (i % 2 ? 0.8 : 0.6));
      g.lineTo(fx + fw * 0.3, fy - fh * 1.05); g.closePath(); g.fill(); g.restore();
      const cloud = (x, y, s, c) => { // すやり霞
        g.fillStyle = c;
        for (const [dx, dy, L] of [[0, 0, 150], [-46, 15, 120], [38, -15, 92]]) { rr(g, x + (dx - L / 2) * s, y + dy * s, L * s, 17 * s, 8.5 * s); g.fill(); }
      };
      cloud(w * 0.1, h * 0.36, 1.25 * u, 'rgba(255,255,255,.80)'); cloud(w * 0.93, h * 0.55, 1.35 * u, 'rgba(255,255,255,.78)');
      cloud(w * 0.05, h * 0.72, 1.1 * u, 'rgba(255,236,196,.9)'); cloud(w * 0.96, h * 0.79, 1.05 * u, 'rgba(255,236,196,.9)');
      for (let i = 0; i < 70; i++) { // 金箔
        const s = (1.5 + rnd() * 3) * u; g.fillStyle = `rgba(224,164,52,${0.25 + rnd() * 0.5})`;
        g.save(); g.translate(rnd() * w, rnd() * h * 0.86); g.rotate(rnd() * 3); g.fillRect(0, 0, s, s); g.restore();
      }
      const wy = h * 0.9, q = 21 * u; // 青海波
      g.fillStyle = '#4d74b8'; g.fillRect(0, wy, w, h - wy);
      for (let r = 0; r < Math.ceil((h - wy) / (q * 0.5)) + 2; r++) for (let i = -1; i < w / (q * 2) + 1; i++) {
        const x = i * q * 2 + (r % 2 ? q : 0), y = wy + q * 0.55 + r * q * 0.5;
        for (const [k, c] of [[1, '#ffffff'], [0.88, '#4d74b8'], [0.66, '#ffffff'], [0.54, '#5e86c8'], [0.32, '#ffffff'], [0.2, '#4d74b8']]) {
          g.fillStyle = c; g.beginPath(); g.arc(x, y, q * k, Math.PI, 0); g.fill();
        }
      }
      const blossom = (x, y, s, r) => {
        g.save(); g.translate(x, y); g.rotate(r);
        for (let i = 0; i < 5; i++) {
          g.rotate(TAU / 5); g.fillStyle = i % 2 ? '#ffb7cf' : '#ffc9da'; g.beginPath(); g.moveTo(0, 0);
          g.bezierCurveTo(-s * 0.72, -s * 0.38, -s * 0.52, -s * 1.02, -s * 0.12, -s); g.lineTo(0, -s * 0.84); g.lineTo(s * 0.12, -s);
          g.bezierCurveTo(s * 0.52, -s * 1.02, s * 0.72, -s * 0.38, 0, 0); g.fill();
        }
        dot(g, 0, 0, s * 0.2, '#e8507a');
        for (let i = 0; i < 5; i++) { const p = at((i / 5) * TAU, s * 0.36); dot(g, p[0], p[1], s * 0.06, '#ffe9a0'); }
        g.restore();
      };
      const branch = (x0, y0, dir, s) => {
        const tips = [];
        const seg = (x, y, a, L, wd, d) => {
          const x1 = x + Math.cos(a) * L, y1 = y + Math.sin(a) * L;
          g.strokeStyle = '#6b4530'; g.lineCap = 'round'; g.lineWidth = wd;
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x1) / 2, (y + y1) / 2 - L * 0.1, x1, y1); g.stroke();
          if (d) { seg(x1, y1, a + 0.4 * dir + (rnd() - 0.5) * 0.3, L * 0.74, wd * 0.66, d - 1); seg(x1, y1, a - 0.5 * dir, L * 0.6, wd * 0.55, d - 1); }
          tips.push([x1, y1]);
        };
        seg(x0, y0, dir > 0 ? 0.32 : Math.PI - 0.32, 86 * s, 9 * s, 3);
        for (const [x, y] of tips) for (let i = 0; i < 2; i++) blossom(x + (rnd() - 0.5) * 26 * s, y + (rnd() - 0.5) * 22 * s, (8 + rnd() * 6) * s, rnd() * 3);
      };
      branch(-10, h * 0.07, 1, u * 0.95); if (w > h) branch(w + 10, h * 0.1, -1, u * 1.05);
    },

    /* 水晶の洞窟 */
    jewel(g, w, h, f, u) {
      const gr = g.createRadialGradient(f.x, f.y - f.r * 0.1, 0, f.x, f.y, Math.max(w, h) * 0.72);
      gr.addColorStop(0, '#2fb6a4'); gr.addColorStop(0.34, '#147a7c'); gr.addColorStop(0.7, '#0a4450'); gr.addColorStop(1, '#042129');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      const rnd = seeded(404);
      g.save(); g.globalCompositeOperation = 'lighter'; // 天井から差す光
      for (let i = 0; i < 9; i++) {
        const x = f.x + (i - 4) * w * 0.09, s = w * (0.02 + rnd() * 0.04), e = x + (i - 4) * w * 0.06;
        g.fillStyle = vert(g, 0, h * 0.8, [[0, 'rgba(180,255,236,.16)'], [1, 'rgba(180,255,236,0)']]);
        poly(g, [[x - s * 0.4, 0], [x + s * 0.4, 0], [e + s * 2, h * 0.8], [e - s * 2, h * 0.8]]); g.fill();
      }
      g.restore();
      const crystal = (x, y, L, W, a, hue) => { // 六角柱の水晶
        const [d, m, l] = hue, t = L - W * 1.1, f2 = (c, p) => { g.fillStyle = c; poly(g, p); g.fill(); };
        g.save(); g.translate(x, y); g.rotate(a);
        f2(d, [[-W, 0], [-W * 0.3, 0], [-W * 0.3, -t], [-W, -t + W * 0.4]]);
        f2(l, [[-W * 0.3, 0], [W * 0.42, 0], [W * 0.42, -t], [-W * 0.3, -t]]);
        f2(m, [[W * 0.42, 0], [W, 0], [W, -t + W * 0.4], [W * 0.42, -t]]);
        f2(mix(l, '#ffffff', 0.45), [[-W * 0.3, -t], [W * 0.42, -t], [0, -L]]);
        f2(mix(d, l, 0.4), [[-W, -t + W * 0.4], [-W * 0.3, -t], [0, -L]]);
        f2(mix(m, l, 0.5), [[W, -t + W * 0.4], [W * 0.42, -t], [0, -L]]);
        g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(-W * 0.22, -t * 0.94, W * 0.1, t * 0.7); g.restore();
      };
      const H = [['#b0307a', '#e055a0', '#ff9fd0'], ['#157f96', '#2bbcd0', '#a2f4f6'], ['#5a3bb4', '#8767e6', '#cdbcff'], ['#0f8a70', '#24c89c', '#b0ffe0']];
      const cluster = (x, y, s, dir, seed) => {
        const r = seeded(seed); blob(g, x, y - 60 * s, 240 * s, '#8dffe8', 0.24);
        for (let i = 0; i < 9; i++) {
          const k = i / 8 - 0.5;
          crystal(x + k * 200 * s, y + 10, (95 + (1 - Math.abs(k) * 1.5) * 160 * (0.72 + r() * 0.5)) * s, (15 + r() * 15) * s, k * 1.15 + dir * 0.13, H[(i + seed) % 4]);
        }
      };
      const s = (w > h ? 1.15 : 0.72) * u;
      cluster(w * 0.07, h + 6, s * 1.12, 1, 4); cluster(w * 0.94, h + 6, s * 1.18, -1, 9);
      if (w > h) { cluster(w * 0.24, h + 14, s * 0.62, 1, 6); cluster(w * 0.77, h + 14, s * 0.66, -1, 3); }
      g.save(); g.scale(1, -1); cluster(w * 0.03, 4, s * 0.66, -1, 13); cluster(w * 0.97, 4, s * 0.72, 1, 17); g.restore();
      for (let i = 0; i < 90; i++) {
        const x = rnd() * w, y = rnd() * h;
        dot(g, x, y, (0.6 + rnd() * 1.6) * u, `rgba(214,255,246,${0.15 + rnd() * 0.5})`);
        if (i % 9 === 0) glint(g, x, y, (7 + rnd() * 9) * u, 'rgba(240,255,252,.85)');
      }
    },

    /* 聖堂のステンドグラス */
    stained(g, w, h, f, u) {
      g.fillStyle = vert(g, 0, h, [[0, '#120d36'], [0.42, '#21195c'], [0.78, '#36236e'], [1, '#1c123d']]);
      g.fillRect(0, 0, w, h);
      const cols = ['rgba(255,96,136,.16)', 'rgba(255,212,92,.15)', 'rgba(72,220,214,.15)', 'rgba(154,114,255,.16)'];
      const panes = Math.max(5, Math.round(w / (140 * u)));
      const pw = w / panes;
      for (let i = 0; i < panes; i++) {
        const x0 = i * pw, xm = x0 + pw * 0.5, top = h * 0.14;
        g.fillStyle = cols[i % cols.length];
        g.beginPath(); g.moveTo(x0 + 6 * u, h); g.lineTo(x0 + 6 * u, top + pw * 0.45);
        g.quadraticCurveTo(x0 + 6 * u, top, xm, top - pw * 0.12);
        g.quadraticCurveTo(x0 + pw - 6 * u, top, x0 + pw - 6 * u, top + pw * 0.45);
        g.lineTo(x0 + pw - 6 * u, h); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(18,12,42,.55)'; g.lineWidth = 3 * u; g.stroke();
      }
      g.save(); g.translate(f.x, f.y - f.r * 0.08);
      g.strokeStyle = 'rgba(255,224,142,.22)'; g.lineWidth = 2.2 * u;
      for (const k of [0.68, 0.92, 1.16]) { circle(g, 0, 0, f.r * k); g.stroke(); }
      for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; g.beginPath(); g.moveTo(...at(a, f.r * 0.68)); g.lineTo(...at(a, f.r * 1.16)); g.stroke(); }
      g.restore();
      const rnd = seeded(909);
      for (let i = 0; i < 80; i++) {
        const x = rnd() * w, y = rnd() * h;
        dot(g, x, y, (0.7 + rnd() * 1.5) * u, `rgba(255,244,210,${0.18 + rnd() * 0.48})`);
        if (i % 8 === 0) glint(g, x, y, (6 + rnd() * 8) * u, 'rgba(255,238,180,.82)');
      }
    },
  };

  /* w,h は実ピクセル。focus = 瓶の中心と半径、u = 1 CSS px の大きさ */
  const backdrop = (g, id, w, h, focus, u) => BACK[id](g, w, h, focus, u);

  /* -------------------------------------------------------------- 案内役 -- */
  /* 小さな錬金術師「ルミ」。(0,0) は顔の中心、dir は玉のある方向 */
  const lumi = (g, id, dir, t, st) => {
    const ink = '#3a2150', sway = st.sway || 0, happy = st.happy > 0;
    g.save(); g.scale(dir, 1); g.lineJoin = g.lineCap = 'round'; g.lineWidth = 1.7; g.strokeStyle = ink;
    const cape = { sky: ['#3553b8', '#ffd46a'], wagashi: ['#e0483a', '#fff3d6'], jewel: ['#d868ae', '#ffffff'], stained: ['#b82854', '#ffe078'] }[id];
    const flap = Math.sin(t * 5) * 1.6;
    g.fillStyle = cape[0]; g.beginPath(); g.moveTo(-9, 8); g.quadraticCurveTo(-15 - sway * 7, 20, -19 - sway * 12, 27 + flap); // マント
    g.quadraticCurveTo(-6 - sway * 5, 30, 7, 26); g.quadraticCurveTo(11, 17, 9, 8); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = cape[1]; g.lineWidth = 2; g.beginPath(); g.moveTo(-17 - sway * 11, 25.5 + flap); g.quadraticCurveTo(-6 - sway * 5, 28, 6, 24); g.stroke();
    /* 杖と手 */
    const arm = st.cast > 0 ? -0.7 * st.cast : Math.sin(t * 2.4) * 0.09;
    g.save(); g.translate(8, 13); g.rotate(0.34 + arm);
    g.strokeStyle = ink; g.lineWidth = 4.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(19, -5); g.stroke();
    g.strokeStyle = { sky: '#d99a3c', wagashi: '#d9a869', jewel: '#e6dcf4', stained: '#e6b84c' }[id]; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(19, -5); g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = ink;
    if (id === 'wagashi') {
      for (const [x, c] of [[13, '#a6cf62'], [18.5, '#fff6ea'], [24, '#ff9dbc']]) { g.fillStyle = c; circle(g, x, -5.2 * (x / 19), 3.7); g.fill(); g.stroke(); }
    } else if (id === 'jewel') { g.fillStyle = '#7ff0ff'; poly(g, [[22, -13], [28, -6], [22, 2], [16, -6]]); g.fill(); g.stroke(); }
    else if (id === 'stained') { g.fillStyle = '#ffe078'; circle(g, 22, -6, 6.2); g.fill(); g.stroke(); g.fillStyle = '#e03c5e'; starPath(g, 6, 4.4, 2.2, t * 0.7, 22, -6); g.fill(); }
    else { g.fillStyle = '#ffe05c'; starPath(g, 5, 7.6, 3.6, t * 0.9, 22, -6); g.fill(); g.stroke(); }
    g.fillStyle = '#fff1dc'; circle(g, 1, 0, 3.8); g.fill(); g.stroke(); g.restore();
    /* 顔 */
    g.lineWidth = 1.7; g.strokeStyle = ink;
    if (id === 'wagashi') for (const x of [-6, 5]) {
      g.save(); g.translate(x, -10); g.rotate(x * 0.028 - sway * 0.22);
      g.fillStyle = '#fffaf2'; g.beginPath(); g.ellipse(0, -12, 4.7, 13.5, 0, 0, TAU); g.fill(); g.stroke();
      oval(g, 0, -11, 2, 9, 0, '#ffb5c4'); g.restore();
    }
    g.fillStyle = id === 'wagashi' ? '#fffaf2' : '#fff1dc'; circle(g, 0, 0, 14); g.fill(); g.stroke();
    g.globalAlpha = 0.6; oval(g, -8.4, 4.8, 2.9, 1.9, 0, '#ff8f9e'); oval(g, 9.6, 4.8, 2.9, 1.9, 0, '#ff8f9e'); g.globalAlpha = 1;
    g.strokeStyle = ink;
    if (happy || st.blink > 0.8) {
      g.lineWidth = 1.9;
      for (const x of [-4.6, 6]) { g.beginPath(); g.arc(x, happy ? 2.4 : -0.2, 2.7, happy ? Math.PI * 1.1 : Math.PI * 0.1, happy ? Math.PI * 1.9 : Math.PI * 0.9); g.stroke(); }
    } else for (const x of [-4.6, 6]) { oval(g, x, 0.6, 2.35, 3.3, 0, ink); dot(g, x + 0.7, -0.8, 1.05, '#fff'); }
    g.lineWidth = 1.6; g.beginPath();
    if (happy) { g.fillStyle = '#c23a55'; g.moveTo(-1.8, 5); g.quadraticCurveTo(0.8, 11, 3.6, 5); g.closePath(); g.fill(); g.stroke(); }
    else { g.arc(0.8, 4.6, 2, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); }
    /* 帽子 */
    g.lineWidth = 1.7;
    if (id === 'sky') {
      const tx = -9 - sway * 9, ty = -35 + Math.abs(sway) * 4;
      g.fillStyle = '#2b48a8'; g.beginPath(); g.moveTo(-12.5, -8); g.quadraticCurveTo(-9, -22, tx - 1, ty); g.quadraticCurveTo(4, -26, 12.5, -8); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#ffd46a'; g.beginPath(); g.moveTo(-12.6, -9); g.quadraticCurveTo(0, -15.4, 12.6, -9); g.lineTo(11.6, -13); g.quadraticCurveTo(0, -19, -11.4, -13); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#2b48a8'; g.beginPath(); g.ellipse(0, -7.8, 19.5, 4.6, -0.04, 0, TAU); g.fill(); g.stroke();
      g.fillStyle = '#ffe05c'; starPath(g, 5, 5.8, 2.7, sway, tx, ty); g.fill(); g.stroke();
    } else if (id === 'wagashi') {
      g.fillStyle = '#e0483a'; g.beginPath(); g.moveTo(-13.4, -4.6); g.quadraticCurveTo(0, -12.6, 13.4, -4.6); g.lineTo(12.4, -8.6); g.quadraticCurveTo(0, -16.4, -12.4, -8.6); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(-12.6, -6.6); g.lineTo(-20 - sway * 4, -11); g.lineTo(-18.4, -5.6); g.lineTo(-21 - sway * 4, -1); g.closePath(); g.fill(); g.stroke();
    } else {
      g.fillStyle = '#ffe08a'; g.beginPath(); g.moveTo(-11, -8.5); g.lineTo(-13, -21); g.lineTo(-5.6, -14.4); g.lineTo(0, -25); g.lineTo(5.6, -14.4); g.lineTo(13, -21); g.lineTo(11, -8.5);
      g.quadraticCurveTo(0, -13, -11, -8.5); g.closePath(); g.fill(); g.stroke();
      for (const [x, y, c] of [[-13, -21.5, '#ff7ab8'], [0, -25.5, '#7ff0ff'], [13, -21.5, '#ff7ab8'], [0, -14.5, '#ff5f9e']]) { g.fillStyle = c; circle(g, x, y, 2.5); g.fill(); g.lineWidth = 1.2; g.stroke(); }
    }
    g.restore();
  };

  return { BOX, LOOK, jar, jarPath, backdrop, lumi, rr };
})();

/* =============================== 4. FX =================================== */
const Fx = (() => {
  const { TAU, clamp, lerp } = Core;
  const { makeCanvas, sketch, bake, starPath, poly, rgba, mix, glow } = Art;
  const rand = (a, b) => a + Math.random() * (b - a);
  const out3 = (u) => 1 - Math.pow(1 - u, 3);
  const FONT = '"Mochiy Pop One","Zen Maru Gothic",sans-serif';
  let skin = 'sky', budget = 1, calm = false, px = 1;

  /* ---- 粒の形。スキンごとに 星・花びら・宝石のかけら ---- */
  const S = 48, shapes = new Map();
  const DRAW = {
    star(g, c) { g.fillStyle = c; g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 2.4; g.lineJoin = 'round'; starPath(g, 5, 20, 9.6); g.fill(); g.stroke(); },
    petal(g, c) {
      const gr = g.createLinearGradient(0, -20, 0, 20); gr.addColorStop(0, mix(c, '#ffffff', 0.55)); gr.addColorStop(1, c); g.fillStyle = gr;
      g.beginPath(); g.moveTo(0, 20); g.bezierCurveTo(-19, 8, -15, -16, -4, -20); g.lineTo(0, -14); g.lineTo(4, -20); g.bezierCurveTo(15, -16, 19, 8, 0, 20); g.fill();
    },
    shard(g, c) {
      const f = (p, k) => { g.fillStyle = k; poly(g, p); g.fill(); };
      f([[0, -21], [11, -3], [0, 21], [-11, -3]], c); f([[0, -21], [0, 21], [-11, -3]], mix(c, '#ffffff', 0.5)); f([[0, -21], [11, -3], [0, -3]], mix(c, '#ffffff', 0.78));
    },
    spark(g, c) { g.fillStyle = c; starPath(g, 4, 22, 3.4); g.fill(); },
    puff(g, c) { const gr = g.createRadialGradient(0, 0, 2, 0, 0, 22); gr.addColorStop(0, rgba(c, 0.8)); gr.addColorStop(0.6, rgba(c, 0.4)); gr.addColorStop(1, rgba(c, 0)); g.fillStyle = gr; g.fillRect(-24, -24, 48, 48); },
  };
  const shape = (kind, color) => {
    const key = kind + color; let c = shapes.get(key);
    if (!c) { c = bake(S, S, (g) => { g.translate(S / 2, S / 2); DRAW[kind](g, color); }); shapes.set(key, c); }
    return c;
  };
  const KIND = { sky: 'star', wagashi: 'petal', jewel: 'shard', stained: 'shard' };

  /* ---- 粒子（使い回し） ---- */
  const P = [], spare = [];
  const add = (img, x, y, vx, vy, o) => {
    if (P.length > 380 * budget) return;
    const p = spare.pop() || {};
    p.img = img; p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.g = o.g || 0; p.k = o.k || 0; p.life = o.life || 0.6; p.t = -(o.delay || 0);
    p.s0 = o.s0 || 8; p.s1 = o.s1 || 0; p.rot = o.rot || 0; p.vr = o.vr || 0; p.a = o.a || 1; p.lit = !!o.lit; p.hold = o.hold || 0.55;
    P.push(p);
  };
  const rings = [], rays = [], flashes = [], ghosts = [], pops = [], flyers = [], bits = [];

  const drawParts = (g, lit) => {
    for (const p of P) {
      if (p.lit !== lit || p.t < 0) continue;
      const u = p.t / p.life, s = lerp(p.s0, p.s1, u);
      if (s < 0.4) continue;
      g.globalAlpha = p.a * (u > p.hold ? 1 - (u - p.hold) / (1 - p.hold) : 1);
      if (p.vr) { g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.drawImage(p.img, -s / 2, -s / 2, s, s); g.restore(); }
      else g.drawImage(p.img, p.x - s / 2, p.y - s / 2, s, s);
    }
    g.globalAlpha = 1;
  };

  /* ---- 得点ポップ（文字は一度だけ描いて、あとは拡大縮小だけ） ---- */
  const TONES = [
    ['#ffffff', '#ffe9a6', '#4a2a78'], ['#fff6bd', '#ffc22e', '#7a2f00'], ['#ffe6a0', '#ff8a1f', '#7d1200'],
    ['#ffd3ec', '#ff4f9d', '#5f0848'], ['#d8fbff', '#58b6ff', '#1d1a86'],
  ];
  const texts = [];
  const text = (big, small, size, tone) => {
    const k = clamp(px, 1, 3), c = texts.pop() || makeCanvas(4, 4), g = sketch(c);
    const f1 = `${size * k}px ${FONT}`, f2 = `${size * 0.64 * k}px ${FONT}`, [c0, c1, ink] = TONES[tone], pad = size * 0.3 * k;
    g.font = f1; const w1 = g.measureText(big).width; g.font = f2; const w2 = small ? g.measureText(small).width : 0;
    const h1 = size * 1.24 * k, h2 = small ? size * 0.84 * k : 0;
    c.width = Math.ceil(Math.max(w1, w2) + pad * 2); c.height = Math.ceil(h1 + h2 + pad);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const put = (s, font, y, h, lw) => {
      g.font = font; const gr = g.createLinearGradient(0, y - h * 0.4, 0, y + h * 0.4); gr.addColorStop(0, c0); gr.addColorStop(1, c1);
      g.strokeStyle = ink; g.lineWidth = lw; g.strokeText(s, c.width / 2, y); g.fillStyle = gr; g.fillText(s, c.width / 2, y);
    };
    if (small) put(small, f2, pad * 0.5 + h1 + h2 * 0.42, h2, size * 0.2 * k);
    put(big, f1, pad * 0.5 + h1 * 0.5, h1, size * 0.24 * k);
    return { c, w: c.width / k, h: c.height / k };
  };
  /* 得点の文字。連鎖で同じ場所に続けて出るときは、前の文字を上へ押し上げて、はしごのように並べる */
  const RISE = 46, OLD = 0.76;
  const pop = (x, y, big, small, size, tone, life = 0.95) => {
    const img = text(big, small, size, clamp(tone, 0, TONES.length - 1)), cx = clamp(x, img.w * 0.42, 400 - img.w * 0.42);
    let top = y - RISE - img.h * 0.45; const low = y - RISE + img.h * 0.45; // この文字が上がりきったときの上端と下端
    for (const q of [...pops].sort((a, b) => b.y - b.to - a.y + a.to)) { // 低いものから順に押し上げる
      const half = q.img.h * OLD * 0.45, at = q.y - RISE - q.to; // 上がりきったときの中心
      if (Math.abs(q.x - cx) > (q.img.w * OLD + img.w) * 0.45 || at + half < top || at - half > low) continue; // 重ならない
      if (at > y - RISE + 14) { q.life = Math.min(q.life, q.t + 0.16); continue; } // 下にあるものは、すぐ引っこめる
      q.to += at + half - top; q.old = true; q.life = Math.min(q.life, q.t + 0.5); top -= half * 2;
    }
    pops.push({ x: cx, y, t: 0, life, img, tilt: rand(-0.07, 0.07), to: 0, up: 0, k: 1, old: false });
    if (pops.length > 9) texts.push(pops.shift().img.c);
  };

  /* ---- 合成のはじけ ---- */
  const burst = (x, y, tier, R, combo) => {
    const o = Art.SKINS[skin].orbs[tier], kind = KIND[skin], n = Math.round((9 + tier * 2 + Math.min(combo, 8) * 1.6) * budget), v = 130 + tier * 26;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.2, 0.2), q = v * rand(0.45, 1.25), c = i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? o.l : o.c;
      add(shape(kind, c), x + Math.cos(a) * R * 0.5, y + Math.sin(a) * R * 0.5, Math.cos(a) * q, Math.sin(a) * q - 60, { g: 520, k: 2.6, life: rand(0.5, 0.95), s0: rand(7, 11) + tier * 0.9, s1: 1, rot: rand(0, TAU), vr: rand(-9, 9) });
    }
    for (let i = 0; i < n * 0.6; i++) {
      const a = rand(0, TAU), q = v * rand(0.6, 1.9);
      add(glow(i % 2 ? o.c : '#ffffff'), x, y, Math.cos(a) * q, Math.sin(a) * q, { k: 4.2, life: rand(0.25, 0.55), s0: rand(10, 18) + tier, s1: 1, lit: true });
    }
    rings.push({ x, y, r0: R * 0.7, r1: R * 1.5 + 34 + tier * 5, w: 7 + tier * 0.9, c: '#ffffff', t: 0, life: 0.34 });
    rings.push({ x, y, r0: R * 0.5, r1: R * 1.9 + 52 + tier * 9, w: 4 + tier * 0.5, c: o.c, t: -0.05, life: 0.46 });
    if (!calm) {
      rays.push({ x, y, r: R * 1.7 + 42 + tier * 7, n: 8 + (tier >> 1) * 2, rot: rand(0, TAU), c: o.l, t: 0, life: 0.3 + tier * 0.018 });
      flashes.push({ x, y, r: R * 2.1 + 16, c: '#ffffff', a: 0.95, t: 0, life: 0.15 });
      flashes.push({ x, y, r: R * 3 + 40, c: o.c, a: 0.6, t: 0, life: 0.4 });
    }
  };
  /* 親の2つが中心へ吸いこまれる残像 */
  const absorb = (tier, f, x, y) => {
    ghosts.push({ tier, x0: f.x1, y0: f.y1, x, y, r: f.r, t: 0, life: 0.1 }, { tier, x0: f.x2, y0: f.y2, x, y, r: f.r, t: 0, life: 0.1 });
  };
  const dust = (x, y, nx, ny, r, speed) => {
    const n = Math.round(clamp(speed / 260, 1, 4) * budget), c = skin === 'wagashi' ? '#e8b98a' : '#dff0ff';
    for (let i = 0; i < n * 2; i++) {
      const s = i % 2 ? 1 : -1, q = rand(20, 70) + speed * 0.05;
      add(shape('puff', c), x - ny * s * r * 0.2, y + nx * s * r * 0.2 - 2, -ny * s * q - nx * 14, nx * s * q - ny * 26, { k: 4, life: rand(0.25, 0.45), s0: 5 + r * 0.16, s1: 12 + r * 0.3, a: 0.5, hold: 0.05 });
    }
  };
  const trail = (b, c) => add(glow(c), b.x + rand(-4, 4), b.y - b.r * 0.4, 0, -10, { life: 0.28, s0: b.r * 1.5, s1: b.r * 0.3, a: 0.5, lit: true, hold: 0.01 });
  const vanish = (b, why) => {
    const o = Art.SKINS[skin].orbs[b.tier];
    for (let i = 0; i < 12 * budget; i++) { const a = rand(0, TAU), q = rand(40, 190); add(shape('spark', i % 2 ? '#ffffff' : o.c), b.x, b.y, Math.cos(a) * q, Math.sin(a) * q - 50, { g: -90, k: 2.4, life: rand(0.4, 0.8), s0: rand(10, 20), s1: 1, rot: rand(0, 1), vr: rand(-3, 3) }); }
    rings.push({ x: b.x, y: b.y, r0: b.r, r1: b.r * 1.9 + 14, w: 5, c: why === 'erase' ? '#ffffff' : o.l, t: 0, life: 0.32 });
    flashes.push({ x: b.x, y: b.y, r: b.r * 1.9, c: '#ffffff', a: 0.9, t: 0, life: 0.2 });
  };
  /* 銀河コアどうしの合成 */
  const nova = (x, y) => {
    const cols = ['#ffffff', '#ffb3f2', '#8fe6ff', '#ffe48a', '#b98cff'];
    for (let i = 0; i < 5; i++) rings.push({ x, y, r0: 20, r1: 260 + i * 130, w: 26 - i * 4, c: cols[i], t: -i * 0.09, life: 0.95 });
    for (let i = 0; i < 110 * budget; i++) { const a = rand(0, TAU), q = rand(120, 900); add(shape(i % 3 ? KIND[skin] : 'spark', cols[i % 5]), x, y, Math.cos(a) * q, Math.sin(a) * q, { g: 160, k: 1.7, life: rand(0.8, 1.8), s0: rand(12, 30), s1: 2, rot: rand(0, TAU), vr: rand(-8, 8), delay: rand(0, 0.16) }); }
    if (!calm) { rays.push({ x, y, r: 620, n: 18, rot: 0.2, c: '#ffe9ff', t: 0, life: 1.1 }); flashes.push({ x, y, r: 760, c: '#ffffff', a: 1, t: 0, life: 0.6 }); }
    flashes.push({ x, y, r: 420, c: '#c98cff', a: 0.8, t: 0, life: 1.2 });
  };
  const sparkle = (x, y, c, n = 5, spread = 30) => {
    for (let i = 0; i < n * budget; i++) add(shape('spark', i % 2 ? '#ffffff' : c), x + rand(-spread, spread), y + rand(-spread, spread), 0, rand(-40, -10), { life: rand(0.35, 0.75), s0: rand(8, 18), s1: 1, delay: rand(0, 0.2) });
  };
  /* 瓶の口からふき出す（コルク栓が飛ぶとき・記録更新） */
  const fountain = (n) => {
    const o = Art.SKINS[skin].orbs;
    for (let i = 0; i < n * budget; i++) add(shape(KIND[skin], o[1 + (i % 11)].c), rand(60, 340), -34, rand(-230, 230), rand(-560, -240), { g: 760, k: 0.8, life: rand(0.9, 1.6), s0: rand(10, 19), s1: 4, rot: rand(0, TAU), vr: rand(-10, 10), delay: rand(0, 0.15) });
  };

  /* ---- 画面座標：スコアへ飛ぶ星・紙ふぶき ---- */
  const fly = (x, y, tx, ty, n, color, land) => {
    n = Math.max(1, Math.round(n * budget));
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), d = rand(30, 90);
      flyers.push({ x0: x, y0: y, cx: x + Math.cos(a) * d, cy: y + Math.sin(a) * d - 40, tx, ty, t: -0.08 - i * 0.035, life: rand(0.44, 0.58), s: rand(13, 21), img: shape(KIND[skin], color), rot: rand(0, TAU), land: i === n - 1 ? land : null });
    }
  };
  const confetti = (w, n) => {
    const o = Art.SKINS[skin].orbs;
    for (let i = 0; i < n * budget; i++) bits.push({ x: rand(0, w), y: rand(-160, -10), vx: rand(-40, 40), vy: rand(140, 330), rot: rand(0, TAU), vr: rand(-7, 7), sw: rand(1, 4), s: rand(10, 20), img: shape(i % 4 ? KIND[skin] : 'spark', o[1 + (i % 11)].c), t: 0, life: rand(2.2, 3.8) });
  };

  const sweep = (list, dt, end) => { // 寿命の切れたものを詰める
    let w = 0;
    for (const q of list) { q.t += dt; if (q.t < q.life) list[w++] = q; else if (end) end(q); }
    list.length = w;
  };
  const update = (dt) => {
    let w = 0;
    for (const p of P) {
      p.t += dt;
      if (p.t >= p.life) { spare.push(p); continue; }
      if (p.t >= 0) { const k = Math.exp(-p.k * dt); p.vx *= k; p.vy = p.vy * k + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; }
      P[w++] = p;
    }
    P.length = w;
    sweep(rings, dt); sweep(rays, dt); sweep(flashes, dt); sweep(ghosts, dt);
    for (const q of pops) { q.up += (q.to - q.up) * (1 - Math.exp(-dt * 20)); q.k += ((q.old ? OLD : 1) - q.k) * (1 - Math.exp(-dt * 16)); }
    sweep(pops, dt, (q) => { if (texts.length < 9) texts.push(q.img.c); });
    sweep(flyers, dt, (q) => { if (q.land) q.land(); });
    for (const b of bits) { b.x += (b.vx + Math.sin(b.t * b.sw * 2) * 46) * dt; b.y += b.vy * dt; b.rot += b.vr * dt; }
    sweep(bits, dt);
  };

  /* 玉の後ろ */
  const back = (g) => {
    g.save(); g.globalCompositeOperation = 'lighter';
    for (const q of rays) {
      const u = q.t / q.life, r = q.r * out3(u), a = (1 - u) * 0.6;
      g.fillStyle = rgba(q.c, a); g.beginPath();
      for (let i = 0; i < q.n; i++) { const t = q.rot + u * 0.5 + (i / q.n) * TAU, w = (0.09 + (i % 2) * 0.05) * (1 - u * 0.6), L = i % 2 ? r : r * 0.72; g.moveTo(q.x, q.y); g.lineTo(q.x + Math.cos(t - w) * L, q.y + Math.sin(t - w) * L); g.lineTo(q.x + Math.cos(t + w) * L, q.y + Math.sin(t + w) * L); g.closePath(); }
      g.fill();
    }
    g.restore();
  };
  /* 玉の手前 */
  const front = (g) => {
    for (const q of ghosts) {
      const u = q.t / q.life, s = Art.sprite(skin, q.tier), h = q.r * Art.PAD * (1 - u * 0.45), x = lerp(q.x0, q.x, u * u), y = lerp(q.y0, q.y, u * u);
      g.globalAlpha = 1 - u * 0.7; g.drawImage(s.tex, x - h, y - h, h * 2, h * 2); g.drawImage(s.light, x - h, y - h, h * 2, h * 2);
    }
    g.globalAlpha = 1; g.save(); g.globalCompositeOperation = 'lighter';
    for (const q of flashes) { const u = q.t / q.life, r = q.r * (0.7 + 0.3 * out3(u)); g.globalAlpha = q.a * (1 - u) * (1 - u); g.drawImage(glow(q.c), q.x - r, q.y - r, r * 2, r * 2); }
    drawParts(g, true); g.restore();
    for (const q of rings) {
      if (q.t < 0) continue;
      const u = q.t / q.life, e = out3(u);
      g.strokeStyle = rgba(q.c, (1 - u) * 0.95); g.lineWidth = Math.max(0.5, q.w * (1 - e)); g.beginPath(); g.arc(q.x, q.y, lerp(q.r0, q.r1, e), 0, TAU); g.stroke();
    }
    drawParts(g, false);
  };
  const labels = (g) => {
    for (const q of pops) {
      const i = clamp(q.t / 0.2, 0, 1), s = calm ? 1 : i < 1 ? 1 + 2.70158 * Math.pow(i - 1, 3) + 1.70158 * Math.pow(i - 1, 2) : 1;
      g.globalAlpha = clamp((q.life - q.t) / 0.24, 0, 1);
      g.save(); g.translate(q.x, q.y - RISE * out3(clamp(q.t / 0.9, 0, 1)) - q.up); g.rotate(q.tilt); g.scale(s * q.k, s * q.k); g.drawImage(q.img.c, -q.img.w / 2, -q.img.h / 2, q.img.w, q.img.h); g.restore();
    }
    g.globalAlpha = 1;
  };
  const screen = (g) => {
    for (const q of flyers) {
      if (q.t < 0) continue;
      const u = Math.pow(q.t / q.life, 1.5), v = 1 - u, x = v * v * q.x0 + 2 * v * u * q.cx + u * u * q.tx, y = v * v * q.y0 + 2 * v * u * q.cy + u * u * q.ty, s = q.s * (1.1 - u * 0.45);
      g.save(); g.translate(x, y); g.rotate(q.rot + u * 7); g.drawImage(q.img, -s / 2, -s / 2, s, s); g.restore();
    }
    for (const b of bits) {
      const u = b.t / b.life; g.globalAlpha = u > 0.8 ? (1 - u) * 5 : 1;
      g.save(); g.translate(b.x, b.y); g.rotate(b.rot); g.scale(1, 0.55 + 0.45 * Math.cos(b.t * 5 + b.sw)); g.drawImage(b.img, -b.s / 2, -b.s / 2, b.s, b.s); g.restore();
    }
    g.globalAlpha = 1;
  };

  return {
    shape, KIND, FONT, rand, burst, absorb, dust, trail, vanish, nova, sparkle, fountain, fly, confetti, pop, update, back, front, labels, screen,
    setSkin(id) { skin = id; }, setScale(v) { px = v; }, setBudget(v) { budget = calm ? v * 0.4 : v; },
    setCalm(v) { calm = v; budget = v ? 0.4 : 1; },
    clear() { for (const l of [P, rings, rays, flashes, ghosts, pops, flyers, bits]) l.length = 0; },
    get count() { return P.length + rings.length + rays.length + pops.length + flyers.length + bits.length; },
  };
})();

/* ============================== 5. View ================================== */
const $ = (s, root = document) => root.querySelector(s);

const View = (() => {
  const { TAU, clamp, lerp, JAR, HOLD_Y } = Core;
  const { MOOD, PAD, glow, rgba, makeCanvas, sketch, bake, circle, dot } = Art;
  const rand = Fx.rand;
  const TOP = -110, BOTTOM = 522, TALL = BOTTOM - TOP, WIDE = 452; // 瓶と持ち手が収まるワールド範囲
  const cv = $('#cv'), g = cv.getContext('2d'), bgs = $('#bgs'), stage = $('#stage');
  let W = 1, H = 1, full = 1, dpr = 1, quality = 1, skin = 'sky', calm = false, time = 0;
  let trauma = 0, zoom = 0, zoomV = 0, etchA = 0.14, etchR = 0, prox = 0;
  const cam = { x: 0, y: 0, s: 1, tx: 0, ty: 0, ts: 1 };
  const hand = { x: 200, s: 0, v: 0, side: 1, lx: 240, sway: 0, cast: 0, cheer: 0, blink: 2 };
  const lid = { a: 0, y: 0, v: 0, r: 0, off: false };

  /* ---- 画面配置 ---- */
  const measure = () => {
    const r = stage.getBoundingClientRect(), s = Math.max(0.1, Math.min(r.width / WIDE, r.height / TALL));
    cam.ts = s; cam.tx = r.left + r.width / 2 - 200 * s; cam.ty = r.bottom - BOTTOM * s - (r.height - TALL * s) * 0.5;
  };
  const snap = () => { cam.x = cam.tx; cam.y = cam.ty; cam.s = cam.ts; };
  let bgTimer = 0;
  /* 画質で変わるのは、毎フレーム描く画面の解像度だけ。玉・瓶・背景は端末の解像度で一度だけ描いて持つ */
  const resolve = () => {
    dpr = Math.max(0.6, full * quality);
    const w = Math.round(W * dpr), h = Math.round(H * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  };
  const layout = () => {
    W = Math.max(1, window.innerWidth); H = Math.max(1, window.innerHeight);
    full = Math.max(0.75, Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(3e6 / (W * H))));
    resolve(); measure(); snap();
    Art.setScale(cam.ts * full); Fx.setScale(cam.ts * full);
    warm([skin]); clearTimeout(bgTimer);
    if (bgs.firstChild) bgTimer = setTimeout(() => backdrop(false), 120); else backdrop(false);
  };
  const backdrop = (fade) => {
    const d = Math.min(full, 2), c = makeCanvas(W * d, H * d), s = cam.ts * d;
    Scene.backdrop(sketch(c), skin, c.width, c.height, { x: (cam.tx + 200 * cam.ts) * d, y: (cam.ty + 235 * cam.ts) * d, r: 330 * s }, d * clamp(Math.min(W, H) / 700, 0.62, 1.5));
    if (fade) c.className = 'fade';
    bgs.appendChild(c);
    const old = [...bgs.children].slice(0, -1);
    if (fade) setTimeout(() => old.forEach((n) => n.remove()), 650); else old.forEach((n) => n.remove());
  };
  const toWorld = (x, y) => ({ x: (x - cam.x) / cam.s, y: (y - cam.y) / cam.s });
  const toScreen = (x, y) => ({ x: cam.x + x * cam.s, y: cam.y + y * cam.s });

  /* ---- 玉ひとつずつの「しぐさ」 ---- */
  const viewOf = (b) => b.view || (b.view = {
    q: 0, qv: 0, n: 0, p: 0, pv: 0, off: 0, tilt: rand(-0.16, 0.16), next: rand(0.6, 5), blink: 0,
    mood: 0, till: 0, lx: 0, ly: 0, ex: 0, ey: 0, eyeT: 0, flash: 0, skin, turn: 0,
  });
  const squash = (b, nx, ny, amount) => { // (nx,ny) は触れた側の向き
    const v = viewOf(b);
    if (amount < 0.02) return;
    v.n = Math.atan2(ny, nx); v.qv += clamp(amount, 0, 0.34) * 34;
  };
  const feel = (b, mood, secs) => { const v = viewOf(b); v.mood = mood; v.till = time + secs; };
  const born = (b) => { const v = viewOf(b); v.p = -0.34; v.pv = 9; v.flash = 1; feel(b, MOOD.happy, 1.25); };
  const startle = (run, x, y, range, not, mood) => { // 近くの玉が合成のほうを見る
    for (const b of run.world.bodies) {
      if (b === not || Math.hypot(b.x - x, b.y - y) > range + b.r) continue;
      const v = viewOf(b); v.ex = x; v.ey = y; v.eyeT = time + 0.8; if (mood) feel(b, mood, 0.6);
    }
  };
  const spring = (v, dt) => {
    for (let k = Math.max(1, Math.ceil(dt / 0.012)), h = dt / k; k > 0; k--) {
      v.qv += (-620 * v.q - 15 * v.qv) * h; v.q += v.qv * h;
      v.pv += (-520 * v.p - 17 * v.pv) * h; v.p += v.pv * h;
    }
  };
  const moodOf = (b, v, run) => {
    if (v.till > time) return v.mood;
    if (run.over || run.shakeT > 0) return MOOD.dizzy;
    if (b.landed && b.y - b.r < 30) return MOOD.scared;
    if (!b.landed) return MOOD.fall;
    if (Math.abs(b.w) > 10) return MOOD.dizzy;
    if (run.idle > 10 && b.id % 5 < 2) return MOOD.sleep;
    return MOOD.idle;
  };
  const animate = (run, dt) => {
    for (const b of run.world.bodies) {
      const v = viewOf(b);
      spring(v, dt);
      if (v.flash > 0) v.flash = Math.max(0, v.flash - dt * 7);
      if (v.turn && time > v.turn) { v.turn = 0; v.skin = skin; v.pv += 7; v.flash = 0.8; Fx.sparkle(b.x, b.y, Art.SKINS[skin].orbs[b.tier].l, 3, b.r * 0.7); }
      v.next -= dt; if (v.next < 0) { v.next = rand(1.6, 5.5); v.blink = 1; }
      if (v.blink > 0) v.blink = Math.max(0, v.blink - dt * 7);
      /* 止まった玉は、ゆっくり顔を起こす */
      if (b.touch > 0 && Math.abs(b.w) < 0.5) { const t = v.tilt - (b.a + v.off), d = t - TAU * Math.round(t / TAU); v.off += d * (1 - Math.exp(-dt * 2.6)); }
      /* 目は落とす玉を追う。合成が起きたらそちらを見る。 */
      const near = v.eyeT > time, tx = near ? v.ex : hand.x, ty = near ? v.ey : HOLD_Y, dx = tx - b.x, dy = ty - b.y, d = Math.hypot(dx, dy) + 60, r = -(b.a + v.off), k = 1 - Math.exp(-dt * 9);
      v.lx += ((dx * Math.cos(r) - dy * Math.sin(r)) / d - v.lx) * k; v.ly += ((dx * Math.sin(r) + dy * Math.cos(r)) / d - v.ly) * k;
    }
  };
  const drawBody = (b, run, al) => {
    const v = viewOf(b), x = lerp(b.px, b.x, al), y = lerp(b.py, b.y, al), a = lerp(b.pa, b.a, al) + v.off, r = b.r;
    const s = Art.sprite(v.skin, b.tier), h = r * PAD, q = clamp(v.q, -0.26, 0.3), fall = b.landed ? 0 : clamp(b.vy / 1500, 0, 1) * 0.13;
    const nx = Math.cos(v.n), ny = Math.sin(v.n), k = 1 + v.p;
    g.save(); g.translate(x + nx * r * Math.max(0, q), y + ny * r * Math.max(0, q));
    if (Math.abs(q) > 0.004) { g.rotate(v.n); g.scale(1 - q, 1 + q * 0.72); g.rotate(-v.n); }
    g.scale(k * (1 - fall * 0.8), k * (1 + fall));
    g.save(); g.rotate(a); g.drawImage(s.tex, -h, -h, h * 2, h * 2); g.restore();
    g.drawImage(s.light, -h, -h, h * 2, h * 2);
    g.rotate(a); g.scale(r / 100, r / 100);
    Art.face(g, b.tier, s.o, { mood: moodOf(b, v, run), blink: v.blink > 0 ? Math.sin(v.blink * Math.PI) * 1.2 : 0, lx: v.lx, ly: v.ly, t: time + b.id });
    if (v.flash > 0) { g.globalAlpha = v.flash * 0.85; dot(g, 0, 0, (s.o.br || 100) + 2, '#fff'); }
    g.restore();
  };

  /* ---- 背景の前でゆれる小さなもの ---- */
  const motes = Array.from({ length: 20 }, (_, i) => ({ x: Math.random(), y: Math.random(), s: rand(0.6, 1.3), p: rand(0, 9), i }));
  const comet = { t: 4, x: 0, y: 0 };
  const ambient = (dt) => {
    const u = clamp(Math.min(W, H) / 700, 0.6, 1.3), n = calm ? 8 : 20;
    for (const m of motes) {
      if (m.i >= n) break;
      if (skin === 'wagashi') {
        m.y += dt * 0.045 * m.s; m.x += Math.sin(time * 0.9 + m.p) * dt * 0.02 + dt * 0.008; if (m.y > 1.05) { m.y = -0.05; m.x = Math.random(); } if (m.x > 1.05) m.x = -0.05;
        const s = 13 * m.s * u; g.save(); g.translate(m.x * W, m.y * H); g.rotate(time * m.s + m.p); g.scale(1, 0.6 + 0.4 * Math.sin(time * 2 + m.p)); g.globalAlpha = 0.85; g.drawImage(Fx.shape('petal', '#ff9dbf'), -s / 2, -s / 2, s, s); g.restore();
      } else if (skin === 'jewel') {
        m.y -= dt * 0.02 * m.s; if (m.y < -0.03) { m.y = 1.03; m.x = Math.random(); }
        const s = (9 + 7 * Math.sin(time * 1.6 + m.p)) * m.s * u; g.globalAlpha = 0.55 + 0.35 * Math.sin(time * 2 + m.p); if (s > 1) g.drawImage(Fx.shape('spark', '#d9fff6'), m.x * W - s, m.y * H - s, s * 2, s * 2);
      } else {
        const tw = Math.sin(time * (0.9 + m.s) + m.p), s = (6 + 6 * tw) * m.s * u; g.globalAlpha = 0.5 + 0.4 * tw; if (s > 0.5) g.drawImage(Fx.shape('spark', '#fff6d6'), m.x * W - s, m.y * H * 0.74 - s, s * 2, s * 2);
      }
    }
    if (skin === 'sky' && !calm) { // 流れ星
      comet.t -= dt; if (comet.t < -0.8) { comet.t = rand(5, 11); comet.x = rand(0.25, 1.05); comet.y = rand(0.02, 0.34); }
      if (comet.t < 0) {
        const k = -comet.t / 0.8, x = (comet.x - k * 0.3) * W, y = comet.y * H + k * 0.16 * H, L = 90 * u, gr = g.createLinearGradient(x, y, x + L, y - L * 0.42);
        gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(160,210,255,0)'); g.globalAlpha = Math.sin(k * Math.PI); g.strokeStyle = gr; g.lineWidth = 2.4 * u; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + L, y - L * 0.42); g.stroke();
      }
    }
    g.globalAlpha = 1;
  };

  /* ---- 危険ライン ---- */
  const dangerLine = (run) => {
    const hot = run.danger > 0 ? 1 : prox, pulse = 0.5 + 0.5 * Math.sin(time * (3 + hot * 9)), a = 0.5 + 0.2 * pulse + 0.3 * hot;
    g.save(); g.lineCap = 'round';
    if (hot > 0.05) { g.globalAlpha = hot * (0.3 + 0.35 * pulse); g.strokeStyle = '#ff2b55'; g.lineWidth = 12; g.setLineDash([]); g.beginPath(); g.moveTo(8, 0); g.lineTo(392, 0); g.stroke(); }
    g.globalAlpha = a; g.setLineDash([15, 11]); g.lineDashOffset = -time * (8 + hot * 46);
    g.strokeStyle = 'rgba(90,0,32,.55)'; g.lineWidth = 6; g.beginPath(); g.moveTo(7, 0); g.lineTo(393, 0); g.stroke();
    g.strokeStyle = hot > 0.5 ? mixRed(pulse) : '#ff4467'; g.lineWidth = 3.2 + hot * 1.2; g.beginPath(); g.moveTo(7, 0); g.lineTo(393, 0); g.stroke();
    g.setLineDash([]); g.fillStyle = '#ff4467';
    for (const s of [1, -1]) { const x = s > 0 ? 1 : 399; g.beginPath(); g.moveTo(x, -7); g.lineTo(x + 9 * s, 0); g.lineTo(x, 7); g.closePath(); g.fill(); }
    g.restore();
  };
  const mixRed = (k) => Art.mix('#ff2b55', '#ffd0d8', k * 0.7);
  /* あふれた玉を囲む、残り時間の輪 */
  const countdown = (run, al) => {
    const b = run.dangerBody;
    if (!b || b.dead || run.danger < 0.05) return;
    const u = clamp(run.danger / run.dangerLimit, 0, 1), left = Math.max(0, run.dangerLimit - run.danger), x = lerp(b.px, b.x, al), y = lerp(b.py, b.y, al), R = b.r + 12;
    const k = 1 + 0.06 * Math.max(0, Math.sin(time * (8 + u * 16)));
    g.save(); g.globalAlpha = clamp(run.danger / 0.2, 0, 1); g.translate(x, y); g.scale(k, k); g.lineCap = 'round';
    g.strokeStyle = 'rgba(64,0,26,.62)'; g.lineWidth = 12; circle(g, 0, 0, R); g.stroke();
    const arc = (c, w) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, R, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - u)); g.stroke(); };
    arc('#ff2b55', 8); arc('rgba(255,220,226,.9)', 2.4);
    g.restore();
    const ty = Math.max(TOP + 20, y - R - 20), tx = clamp(x, 30, 370);
    g.save(); g.translate(tx, ty); g.scale(k, k); g.globalAlpha = clamp(run.danger / 0.2, 0, 1);
    g.font = `30px ${Fx.FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.strokeStyle = '#5c0022'; g.lineWidth = 8; g.strokeText(left.toFixed(1), 0, 1); g.fillStyle = '#fff'; g.fillText(left.toFixed(1), 0, 1); g.restore();
  };

  /* ---- ねらい線と落ちる位置 ---- */
  let match = null;
  const aimGuide = (run, st) => {
    const t = run.held, r = run.radius(t), o = Art.SKINS[skin].orbs[t], c = run.world.castDown(hand.x, HOLD_Y, r);
    match = c.hit && c.hit.tier === t ? c.hit : null;
    const y0 = HOLD_Y + r + 4, y1 = c.y, on = st.press ? 1 : 0.72, col = match ? '#ffe45e' : skin === 'wagashi' ? '#ff5a4a' : '#ffffff';
    if (y1 <= y0) return;
    const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, rgba(col, 0.95)); gr.addColorStop(1, rgba(col, 0.42));
    g.save(); g.globalAlpha = on; g.lineCap = 'round';
    if (match) { g.strokeStyle = rgba('#ffe45e', 0.28); g.lineWidth = 11; g.beginPath(); g.moveTo(hand.x, y0); g.lineTo(hand.x, y1); g.stroke(); }
    g.strokeStyle = gr; g.lineWidth = match ? 4.4 : 3.4; g.setLineDash([2, 12]); g.lineDashOffset = -time * 70;
    g.beginPath(); g.moveTo(hand.x, y0); g.lineTo(hand.x, y1); g.stroke();
    g.setLineDash([7, 6]); g.lineDashOffset = time * 14; g.lineWidth = 2.2; g.strokeStyle = rgba(col, 0.85); circle(g, hand.x, y1, r); g.stroke();
    g.setLineDash([]); g.globalAlpha = on * 0.2; dot(g, hand.x, y1, r, match ? '#ffe45e' : o.c);
    g.restore();
  };
  const glowMatch = (run, al) => {
    if (!match || match.dead) return;
    const x = lerp(match.px, match.x, al), y = lerp(match.py, match.y, al), k = 0.5 + 0.5 * Math.sin(time * 9);
    g.strokeStyle = rgba('#ffe45e', 0.65 + 0.35 * k); g.lineWidth = 4; circle(g, x, y, match.r + 4 + k * 3); g.stroke();
  };

  /* ---- 持ち手（案内役ルミと次に落ちる玉） ---- */
  const dropper = (run, st, dt) => {
    const t = run.held, r = run.radius(t), bob = Math.sin(time * 3.2) * 2.4;
    if (hand.x > 286) hand.side = -1; else if (hand.x < 114) hand.side = 1;
    const lx = hand.x + hand.side * (r + 35), mv = (lx - hand.lx) * (1 - Math.exp(-dt * 13)); hand.lx += mv;
    hand.sway += (clamp(mv / Math.max(dt, 0.004) / 620, -1, 1) - hand.sway) * (1 - Math.exp(-dt * 9)); // 右へ動くと +
    hand.blink -= dt; if (hand.blink < -0.13) hand.blink = rand(1.8, 4.6);
    hand.cast = Math.max(0, hand.cast - dt * 3.4); hand.cheer = Math.max(0, hand.cheer - dt);
    for (let k = 0; k < 2; k++) { const h = dt / 2; hand.v += ((run.cool > 0.24 ? 0 : 1) - hand.s) * 460 * h - hand.v * 20 * h; hand.s += hand.v * h; }
    const s = Math.max(0, hand.s), o = Art.SKINS[skin].orbs[t];
    if (s > 0.02) {
      const R = r * s, y = HOLD_Y + bob * 0.5;
      g.save(); g.globalCompositeOperation = skin === 'wagashi' ? 'source-over' : 'lighter'; g.globalAlpha = 0.5; const q = R * 1.9; g.drawImage(glow(o.c), hand.x - q, y - q, q * 2, q * 2); g.restore();
      Art.orb(g, skin, t, hand.x, y, R, { rot: Math.sin(time * 2) * 0.08 - hand.sway * 0.16, mood: hand.cheer > 0 ? MOOD.happy : MOOD.idle, blink: hand.blink < 0 ? 1.2 : 0, lx: 0, ly: 0.7, t: time });
    }
    g.save(); g.translate(hand.lx, HOLD_Y - 13 + bob); g.scale(1.22, 1.22); g.rotate(hand.sway * 0.12);
    Scene.lumi(g, skin, -hand.side, time, { happy: hand.cheer, blink: hand.blink < 0 ? 1 : 0, sway: -hand.sway * hand.side, cast: hand.cast }); g.restore();
  };

  /* ---- コルク栓（シェイク中だけ） ---- */
  const cork = () => {
    if (lid.a <= 0) return;
    g.save(); g.globalAlpha = Math.min(1, lid.a); g.translate(200, -42 + lid.y); g.rotate(lid.r);
    const gr = g.createLinearGradient(0, -20, 0, 18); gr.addColorStop(0, '#f0c48a'); gr.addColorStop(0.5, '#d79d5c'); gr.addColorStop(1, '#a96c33');
    g.fillStyle = gr; g.strokeStyle = '#6b3d17'; g.lineWidth = 2.6; Scene.rr(g, -204, -19, 408, 36, 12); g.fill(); g.stroke();
    g.fillStyle = 'rgba(112,64,24,.42)'; for (let i = 0; i < 26; i++) { g.beginPath(); g.ellipse(-190 + i * 15.2, -8 + ((i * 7) % 19), 3.4, 1.7, i, 0, TAU); g.fill(); }
    g.fillStyle = 'rgba(255,242,214,.55)'; Scene.rr(g, -194, -15, 388, 5, 2.5); g.fill(); g.restore();
  };

  /* ---- 1フレーム ---- */
  let vig = null;
  const vignette = (a) => {
    if (a < 0.01) return;
    if (!vig) vig = bake(128, 128, (q) => { const gr = q.createRadialGradient(64, 64, 34, 64, 64, 90); gr.addColorStop(0, 'rgba(255,20,70,0)'); gr.addColorStop(1, 'rgba(210,0,50,.85)'); q.fillStyle = gr; q.fillRect(0, 0, 128, 128); });
    g.globalAlpha = a; g.drawImage(vig, 0, 0, W, H); g.globalAlpha = 1;
  };
  const frame = (run, st, dt) => {
    time += dt;
    const al = st.alpha, e = 1 - Math.exp(-dt * 10);
    cam.x += (cam.tx - cam.x) * e; cam.y += (cam.ty - cam.y) * e; cam.s += (cam.ts - cam.s) * e;
    hand.x = st.aim;
    trauma = Math.max(0, trauma - dt * 1.7);
    for (let k = 0; k < 2; k++) { const h = dt / 2; zoomV += (-420 * zoom - 22 * zoomV) * h; zoom += zoomV * h; }
    if (lid.off) { lid.v += 1500 * dt; lid.y += lid.v * dt; lid.r += dt * 3; lid.a -= dt * 1.5; } else if (run.shakeT > 0) lid.a = Math.min(1, lid.a + dt * 9);
    let top = 999; for (const b of run.world.bodies) if (b.landed && b.age > 0.5) top = Math.min(top, b.y - b.r);
    prox += (clamp(1 - top / 84, 0, 1) - prox) * (1 - Math.exp(-dt * 5));
    animate(run, dt); Fx.update(dt);

    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); ambient(dt);
    const tr = calm ? 0 : trauma * trauma * 15, z = 1 + (calm ? 0 : zoom), s = cam.s * z;
    const sx = tr * Math.sin(time * 61) + tr * 0.5 * Math.sin(time * 97), sy = tr * Math.cos(time * 53) * 0.8;
    g.translate(cam.x + 200 * cam.s + sx, cam.y + 235 * cam.s + sy); g.scale(s, s); g.translate(-200, -235);
    g.save();
    if (run.shakeT > 0) { const k = clamp(run.shakeT / 0.35, 0, 1), p = run.shakeT * 26; g.translate(200 - Math.sin(p) * 13 * k, 490 - Math.abs(Math.sin(p)) * 7 * k); g.rotate(Math.sin(p) * 0.03 * k); g.translate(-200, -490); }

    const B = Scene.BOX, j = Scene.jar(skin, Art.scale);
    g.drawImage(j.back, B.x, B.y, B.w, B.h);
    const glowTo = 0.15 + Math.min(run.combo, 9) * 0.085; etchA += (glowTo - etchA) * (1 - Math.exp(-dt * (glowTo > etchA ? 16 : 2.4))); etchR += dt * (0.05 + run.combo * 0.14);
    g.save(); g.translate(200, 190); g.rotate(etchR); const ez = 143 * (1 + (etchA - 0.15) * 0.1); g.globalAlpha = Math.min(1, etchA); g.drawImage(j.etch, -ez, -ez, ez * 2, ez * 2); g.restore();

    Fx.back(g);
    if (st.live && !run.over) aimGuide(run, st); else match = null;
    /* 玉のまわりの光 */
    g.save(); g.globalCompositeOperation = skin === 'wagashi' ? 'source-over' : 'lighter';
    for (const b of run.world.bodies) {
      const o = Art.SKINS[viewOf(b).skin].orbs[b.tier], x = lerp(b.px, b.x, al), y = lerp(b.py, b.y, al), q = b.r * (1.42 + 0.06 * Math.sin(time * 2.1 + b.id));
      g.globalAlpha = 0.3 + b.tier * 0.022; g.drawImage(glow(o.c), x - q, y - q, q * 2, q * 2);
    }
    g.restore();
    for (const b of run.world.bodies) {
      if (b.tier < 5) continue; // 大きな星ほど濃い光の輪
      const o = Art.SKINS[viewOf(b).skin].orbs[b.tier], k = 0.5 + 0.5 * Math.sin(time * 1.9 + b.id);
      g.strokeStyle = rgba(o.l, 0.12 + 0.05 * (b.tier - 5) * (0.5 + 0.5 * k)); g.lineWidth = 2.2; circle(g, lerp(b.px, b.x, al), lerp(b.py, b.y, al), b.r * (1.045 + 0.03 * k)); g.stroke();
    }
    const small = (b) => b.tier <= Core.SMALL && b.landed;
    for (const b of run.world.bodies) if (!st.erase || !small(b)) drawBody(b, run, al);
    if (st.erase) { // 消す玉をえらぶ間は、えらべない玉を暗くする
      g.fillStyle = 'rgba(8,6,30,.58)'; Scene.jarPath(g, 0, -30); g.closePath(); g.fill();
      for (const b of run.world.bodies) if (small(b)) { drawBody(b, run, al); const k = 0.5 + 0.5 * Math.sin(time * 6 + b.id); g.strokeStyle = b === st.over ? '#ffe45e' : `rgba(255,255,255,${0.55 + 0.4 * k})`; g.lineWidth = b === st.over ? 6 : 3; circle(g, b.x, b.y, b.r + 3 + k * 2.4); g.stroke(); }
    }
    glowMatch(run, al);
    dangerLine(run);
    if (st.bands) st.bands(g, time);
    if (!run.over && (st.live || st.erase)) dropper(run, st, dt);
    g.drawImage(j.front, B.x, B.y, B.w, B.h);
    cork();
    g.restore();
    Fx.front(g); countdown(run, al); Fx.labels(g);

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const u = clamp(run.danger / run.dangerLimit, 0, 1);
    vignette(run.over ? 0.7 : u > 0 ? u * (0.72 + 0.28 * Math.sin(time * (8 + u * 14))) : 0);
    Fx.screen(g); idle(dt);
  };

  /* 大きな星の絵は、手のあいたフレームで1枚ずつ先に描いておく */
  let jobs = [];
  const warm = (ids) => {
    jobs = []; for (const id of ids) { jobs.push(() => Scene.jar(id, Art.scale)); for (let t = 1; t <= 11; t++) jobs.push(() => Art.sprite(id, t)); }
  };
  const idle = (dt) => { if (jobs.length && dt < 0.03) jobs.shift()(); };

  /* ---- 着せかえ。下の玉から順に変わっていく ---- */
  const setSkin = (id, run) => {
    if (id === skin && bgs.firstChild) return;
    skin = id; Fx.setSkin(id);
    if (run) for (const b of run.world.bodies) viewOf(b).turn = time + 0.05 + ((JAR.h - b.y) / JAR.h) * 0.42 + rand(0, 0.05);
    if (bgs.firstChild) backdrop(true);
  };

  return {
    layout, measure, snap, frame, setSkin, warm, toWorld, toScreen, squash, feel, born, startle, viewOf, MOOD, hand, cam,
    shakeCam(v) { trauma = Math.min(1, trauma + v); }, punch(v) { zoomV += v * 21; },
    popHand() { hand.s = 0; hand.v = 0; hand.cast = 1; }, cheer(s) { hand.cheer = Math.max(hand.cheer, s); },
    lidOn() { lid.off = false; lid.a = 0.01; lid.y = lid.v = lid.r = 0; }, lidOff() { lid.off = true; lid.v = -760; },
    setQuality(q) { quality = q; resolve(); }, get quality() { return quality; }, get dpr() { return dpr; }, get size() { return { W, H }; }, get time() { return time; },
    setCalm(v) { calm = v; }, get skin() { return skin; }, get match() { return match; },
  };
})();

/* ============================== 6. Game ================================== */
/* 保存。localStorage が使えない環境（埋め込みやプライベート表示）でもそのまま遊べる。 */
const Store = (() => {
  const KEY = 'starlight-merge-v1';
  const base = { best: 0, seen: [], plays: 0, drafts: 0, muted: false, music: true, owned: false, mastery: false, skin: 'sky', day: '', streak: 0, ads: 0, secs: 0, daily: { date: '', best: 0, goals: [false, false, false], plays: 0 } };
  const d = { ...base, seen: [], daily: { ...base.daily, goals: [false, false, false] } };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const k in base) {
      if (k === 'daily' && o.daily && typeof o.daily === 'object') {
        d.daily = {
          date: typeof o.daily.date === 'string' ? o.daily.date : '',
          best: typeof o.daily.best === 'number' ? o.daily.best : 0,
          goals: Array.isArray(o.daily.goals) && o.daily.goals.length === 3 ? o.daily.goals.map(Boolean) : [false, false, false],
          plays: typeof o.daily.plays === 'number' ? o.daily.plays : 0,
        };
      } else if (typeof o[k] === typeof base[k] && Array.isArray(o[k]) === Array.isArray(base[k])) d[k] = o[k];
    }
    if (d.seen.includes(11)) d.mastery = true;
  } catch (e) { /* 保存なしで続ける */ }
  return { d, save() { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* 同上 */ } } };
})();

/* ---- 今日の調合（日付シード＆日替わり3目標） ---- */
const Daily = (() => {
  const D = Store.d;
  const dateKey = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const hash = (s) => { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const sync = () => {
    const today = dateKey();
    if (D.daily.date !== today) { D.daily = { date: today, best: 0, goals: [false, false, false], plays: 0 }; Store.save(); }
    return D.daily;
  };
  const config = (today = dateKey()) => {
    const h = hash('starlight-daily-' + today);
    const starts = ['a', 'b', 'c'];
    const scoreTarget = [2000, 2500, 3000][h % 3];
    const [y, m, d] = today.split('-').map(Number);
    return {
      date: today,
      shortDate: `${m}/${d}`,
      label: `${y}/${m}/${d}`,
      code: 1000 + (h % 9000),
      startKind: starts[(h >>> 4) % 3],
      rng: () => Art.seeded(hash('starlight-run-' + today)),
      goals: [
        { id: 'tier', tier: 6, text: (orbs) => `${orbs[6].name}（6段）をつくる` },
        { id: 'combo', combo: 3, text: () => '3連鎖（x3コンボ）を達成' },
        { id: 'score', score: scoreTarget, text: () => `${scoreTarget.toLocaleString('ja-JP')}点に到達` },
      ],
    };
  };
  return { dateKey, sync, config };
})();

const Game = (() => {
  const { TICK, clamp, lerp, HOLD_Y } = Core;
  const MOOD = View.MOOD, D = Store.d;
  const holds = new Set(); // 止める理由（どれか1つでもあれば時間は進まない）
  const st = { aim: 200, alpha: 0, press: false, touched: false, erase: false, over: null, live: true, bands: null };
  const keys = new Set();
  let run = null, acc = 0, last = 0, freeze = 0, slowT = 0, buffer = 0, aimV = 0;
  let found = null, tasks = [], beatT = 0, scare = 0, tense = 0, calmT = 0, waitT = 0, zaps = 0, passed = false, startBest = 0, trail = [];
  let gift = 0; // まだ渡していない「今日の1枚」。値は続けて来た日数
  let mode = 'normal', dailyCfg = null;

  const hold = (why, on) => { if (on) holds.add(why); else holds.delete(why); };
  const later = (secs, fn) => tasks.push({ t: secs, fn });
  const buzz = (ms) => { if (Sound.context && navigator.vibrate && !Sound.muted) try { navigator.vibrate(ms); } catch (e) { /* 非対応 */ } };

  const checkDaily = () => {
    if (mode !== 'daily' || !dailyCfg) return;
    const stD = Daily.sync(), g = dailyCfg.goals, orbs = Art.SKINS[View.skin].orbs;
    const checks = [run.top >= g[0].tier, run.maxCombo >= g[1].combo, run.score >= g[2].score];
    let hit = false;
    for (let i = 0; i < 3; i++) {
      if (checks[i] && !stD.goals[i]) {
        stD.goals[i] = true; hit = true;
        Sound.play.reward(); Ui.toast(`★ 目標達成：${g[i].text(orbs)}`);
      }
    }
    if (run.score > stD.best) { stD.best = run.score; hit = true; }
    if (hit) { Store.save(); Ui.dailyBar(); if (stD.goals.every(Boolean)) Fx.confetti(View.size.W, 40); }
  };

  /* ---- 出来事 → 手ざわり ---- */
  const PRAISE = { 4: 'いいね！', 6: 'すごい！', 8: 'みごと！', 10: '神業！', 13: '伝説の連鎖！', 17: '宇宙がふるえた！' };
  const on = {
    drop({ b }) { Sound.play.drop(); View.popHand(); trail.push(b); Ui.nextChanged(); Ui.holdChanged(); },
    hold({ boosted, held }) {
      Sound.play.ui(); View.popHand(); aimTo(st.aim); Ui.nextChanged(); Ui.holdChanged();
      if (boosted) { Sound.play.pick(); Ui.toast(`錬成ポケット発動！${Art.SKINS[View.skin].orbs[held].name}に成長！`); }
    },
    hit({ a, b, speed, nx, ny, x, y }) {
      const amt = clamp((speed - 60) / 2300, 0, 0.32), share = b.wall ? 1 : a.im / (a.im + b.im);
      View.squash(a, nx, ny, amt * (0.35 + 0.65 * share));
      if (!b.wall) View.squash(b, -nx, -ny, amt * (0.35 + 0.65 * (1 - share)));
      if (speed > 95) Sound.play.thud(b.wall ? a.r : Math.min(a.r, b.r), speed, !!b.wall);
      if (speed > 420) Fx.dust(x, y, nx, ny, b.wall ? a.r : Math.min(a.r, b.r), speed);
      const big = Math.max(a.r, b.r || 0); if (big > 56 && speed > 300) View.shakeCam(clamp((big - 40) / 260 * (speed / 700), 0, 0.3));
      const i = trail.indexOf(a); if (i >= 0) trail.splice(i, 1); const k = trail.indexOf(b); if (k >= 0) trail.splice(k, 1);
    },
    merge(e) {
      const { b, tier, x, y, gain, combo, twin, first, from } = e, R = run.radius(tier), o = Art.SKINS[View.skin].orbs[tier];
      View.born(b); Fx.absorb(tier - (twin ? 2 : 1), from, x, y); Fx.burst(x, y, tier, R, combo);
      View.startle(run, x, y, 80 + tier * 10, b, tier >= 6 || combo >= 4 ? MOOD.excited : 0);
      freeze = tier >= 10 ? 0.14 : tier >= 8 ? 0.09 : tier >= 6 ? 0.055 : 0.035; // ヒットストップ
      View.shakeCam(0.1 + tier * 0.03 + Math.min(combo, 8) * 0.018); View.punch(0.004 + tier * 0.0034);
      if (tier >= 9) slowT = 0.45;
      Sound.play.merge(tier, combo); if (tier >= 5 || combo >= 3) buzz(tier >= 8 ? 30 : 12);
      const tone = combo >= 8 ? 4 : combo >= 6 ? 3 : combo >= 4 ? 2 : combo >= 2 ? 1 : 0;
      Fx.pop(x, y - R * 0.5, `+${gain.toLocaleString()}`, combo > 1 ? `COMBO x${combo}!` : '', 20 + tier * 1.5 + Math.min(combo, 9) * 1.7, tone, 0.9 + tier * 0.03);
      if (twin) Fx.pop(x, y + 26, '双子星！', '', 25, 3);
      if (PRAISE[combo]) { Fx.pop(200, 130, PRAISE[combo], '', 40 + combo, tone, 1.25); View.cheer(1.6); }
      gainFly(x, y, o.c, tier + combo, gain); Ui.combo(combo);
      if (combo >= 2 || tier >= 5) View.cheer(0.9);
      const isNew = !D.seen.includes(tier);
      if (isNew) { D.seen.push(tier); Store.save(); }
      if (tier === Core.MAX_TIER && !D.mastery) {
        D.mastery = true; Store.save();
        later(1.2, () => { Ui.toast('🏆 無料スキン「ステンドグラス」解放！'); Sound.play.record(); });
      }
      if (first) { Ui.reached(); if ((isNew && tier >= 5) || tier >= 7) found = { tier, isNew }; }
      if (!passed && startBest > 0 && run.score > startBest) { passed = true; Ui.toast('ベスト更新！'); Sound.play.reward(); Fx.confetti(View.size.W, 46); }
      checkDaily();
    },
    supernova({ x, y, gain, combo, from }) {
      Fx.absorb(11, from, x, y); Fx.nova(x, y); View.shakeCam(1); View.punch(0.12); freeze = 0.16; slowT = 1.1; Sound.play.nova(); buzz(120);
      Fx.pop(200, 190, `+${gain.toLocaleString()}`, 'SUPERNOVA!', 58, 4, 2); View.startle(run, x, y, 900, null, MOOD.excited); View.cheer(3);
      gainFly(x, y, '#ffe9a0', 16, gain); Ui.combo(combo); checkDaily();
    },
    vanish({ b, why }) { Fx.vanish(b, why); Sound.play.vanish(zaps++ % 9); if (why !== 'erase') View.shakeCam(0.06); },
    level({ lv }) { Ui.levelUp(lv); Sound.play.level(); },
    comboEnd() { Ui.combo(0); },
    shake() { View.lidOn(); View.shakeCam(0.4); Sound.play.shake(); buzz([30, 40, 30, 40, 60]); },
    shakeEnd() { View.lidOff(); Fx.fountain(30); View.shakeCam(0.3); Sound.play.pick(); View.cheer(1.2); },
    over({ b }) {
      st.live = false; st.press = false; freeze = 0.25; View.shakeCam(0.8); Sound.play.over(); Sound.duck(0.2); buzz([60, 60, 120]);
      View.feel(b, MOOD.scared, 3); Ui.combo(0); D.secs += Math.round(run.t); Store.save();
      later(1.15, () => (run.canContinue ? Ui.offerContinue() : finish()));
    },
  };
  /* 得点の星がスコアカードへ飛び、着いたときに数字が増える */
  const gainFly = (x, y, color, n, gain) => {
    const a = View.toScreen(x, y), to = Ui.scorePoint();
    Fx.fly(a.x, a.y, to.x, to.y, clamp(2 + n * 0.5, 3, 11), color, () => Ui.score(gain));
  };
  const drain = () => { for (const e of run.ev) if (on[e.k]) on[e.k](e); run.ev.length = 0; };

  /* ---- 操作 ---- */
  const aimTo = (x) => { st.touched = true; const r = run.radius(run.held); st.aim = clamp(x, r + 0.5, 400 - r - 0.5); };
  const canPlay = () => holds.size === 0 && !run.over && !st.erase;
  const drop = () => {
    if (!canPlay()) return;
    if (run.cool > 0 || run.shakeT > 0) { buffer = 0.3; return; } // 早押しは少しだけ覚えておく
    buffer = 0; if (run.drops === 0) Ui.firstDrop();
    run.drop(st.aim); aimTo(st.aim); drain();
  };
  const nearest = (p) => { // 消す玉えらび
    let best = null, bd = 18;
    for (const b of run.erasable()) { const d = Math.hypot(b.x - p.x, b.y - p.y) - b.r; if (d < bd) { bd = d; best = b; } }
    return best;
  };
  const setErase = (v) => { st.erase = v; st.over = null; hold('erase', v); Ui.erasing(v); };
  const eraseAt = (b) => { if (!b || !run.erase(b)) return false; setErase(false); drain(); Ui.items(); View.cheer(1); return true; };

  const bindInput = (app) => {
    let pid = -1; // いま操作している指。あとから置いた指が引きつぐので、手のひらが触れたままでも遊べる
    const onUi = (e) => e.target.closest('button,a,dialog,input,summary');
    app.addEventListener('pointerdown', (e) => {
      if (e.button || onUi(e)) return;
      const p = View.toWorld(e.clientX, e.clientY);
      if (st.erase) { pid = e.pointerId; st.over = nearest(p); st.press = true; return; }
      if (!canPlay()) return;
      pid = e.pointerId; st.press = true; aimTo(p.x);
      try { app.setPointerCapture(e.pointerId); } catch (err) { /* すでに離れた */ }
    });
    app.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' && e.pointerId !== pid) return;
      const p = View.toWorld(e.clientX, e.clientY);
      if (st.erase) { if (e.pointerType === 'mouse' || st.press) st.over = nearest(p); return; }
      if (canPlay() && (st.press || e.pointerType === 'mouse')) aimTo(p.x);
    });
    app.addEventListener('pointerup', (e) => {
      if (!st.press || e.pointerId !== pid) return; st.press = false;
      const p = View.toWorld(e.clientX, e.clientY);
      if (st.erase) { eraseAt(nearest(p)); return; }
      aimTo(p.x); drop();
    });
    app.addEventListener('pointercancel', (e) => { if (e.pointerId === pid) st.press = false; });
    /* 音はタップの「離した」瞬間に起こす（iOS は押した瞬間だと許可されない） */
    for (const ev of ['pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(ev, () => Sound.unlock(), { capture: true, passive: true });
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') Sound.unlock(); }, { capture: true, passive: true }); // マウスは押した瞬間に起こし、離すまでに準備を済ませる
    app.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const openDlg = document.querySelector('dialog[open]');
      if (openDlg) {
        if (openDlg.id === 'dDraft') {
          const m = /^(?:Digit|Numpad)?([1-3])$/.exec(e.key) || /^(?:Digit|Numpad)([1-3])$/.exec(e.code);
          if (m) {
            const pickBtn = openDlg.querySelectorAll('#cards .relic')[+m[1] - 1];
            if (pickBtn) { e.preventDefault(); pickBtn.click(); }
          }
        }
        return;
      }
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, btn = document.activeElement && document.activeElement.closest('button');
      if (k === 'm') { Ui.toggleMute(); return; }
      if (st.erase) {
        const list = run.erasable().sort((a, b) => a.x - b.x); let i = list.indexOf(st.over);
        if (k === 'Escape') setErase(false);
        else if (k === 'ArrowRight' || k === 'ArrowLeft') { st.over = list[(i + (k === 'ArrowRight' ? 1 : -1) + list.length) % list.length] || null; e.preventDefault(); }
        else if ((k === 'Enter' || k === ' ') && !btn) { eraseAt(st.over); e.preventDefault(); }
        return;
      }
      if (k === 'ArrowLeft' || k === 'a') { keys.add('l'); e.preventDefault(); }
      else if (k === 'ArrowRight' || k === 'd') { keys.add('r'); e.preventDefault(); }
      else if ((k === ' ' || k === 'ArrowDown' || k === 'Enter') && !btn) { e.preventDefault(); if (!e.repeat) drop(); }
      else if (k === 'p' || k === 'Escape') Ui.pause();
      else if (k === 'h' || k === 'c' || k === 'Shift') { if (!e.repeat) { e.preventDefault(); Ui.useHold(); } }
      else if (k === '1') Ui.useShake(); else if (k === '2') Ui.useErase();
    });
    window.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (k === 'arrowleft' || k === 'a') keys.delete('l'); if (k === 'arrowright' || k === 'd') keys.delete('r'); });
    window.addEventListener('blur', () => { keys.clear(); st.press = false; });
  };

  /* ---- 進行 ---- */
  const start = (nextMode) => {
    if (nextMode === 'daily' || nextMode === 'normal') mode = nextMode;
    if (mode === 'daily') {
      const stD = Daily.sync();
      dailyCfg = Daily.config(stD.date);
      run = new Core.Run({ start: dailyCfg.startKind, rng: dailyCfg.rng() });
      startBest = stD.best;
    } else {
      dailyCfg = null;
      const kind = D.plays === 0 ? 'first' : ['a', 'b', 'c'][(Math.random() * 3) | 0];
      run = new Core.Run({ start: kind });
      startBest = D.best;
    }
    acc = freeze = slowT = buffer = beatT = scare = calmT = waitT = aimV = zaps = 0; found = null; tasks = []; trail = []; passed = false; if (gift && mode !== 'daily') run.pending++;
    Object.assign(st, { press: false, erase: false, over: null, live: true, bands: null });
    holds.clear(); Fx.clear(); aimTo(200); st.touched = false; Sound.duck(1); Sound.tension(0); tense = 0;
    for (const b of run.world.bodies) { const v = View.viewOf(b); v.p = -0.9; v.pv = 0; } // 並びがぽんと現れる
    Ui.newRun();
  };
  const finish = () => {
    st.live = false; st.bands = null;
    if (mode === 'daily') {
      checkDaily();
      const stD = Daily.sync();
      stD.plays++;
      const record = run.score > startBest && run.score > 0;
      if (run.score > stD.best) stD.best = run.score;
      D.best = Math.max(D.best, run.score); D.plays++; Store.save();
      if (record && startBest > 0) Sound.play.record();
      Ui.results(record, startBest);
      return;
    }
    const best = Math.max(D.best, run.score), record = run.score > startBest && run.score > 0;
    D.best = best; D.plays++; Store.save();
    if (record && startBest > 0) Sound.play.record();
    Ui.results(record, startBest);
  };
  /* 上位3段を、上から順に消してから再開する */
  const revive = () => {
    st.bands = null; hold('revive', true); zaps = 0;
    run.bands().forEach((list, i) => laterReal(0.1 + i * 0.3, () => { for (const b of list) run.vanish(b, 'nova'); drain(); View.shakeCam(0.35); }));
    laterReal(1.15, () => { run.revive(); st.live = true; hold('revive', false); Sound.duck(1); View.popHand(); View.cheer(1.6); Ui.toast('上位3段を消しました'); });
  };
  let real = []; // 停止中でも進む予約
  const laterReal = (secs, fn) => real.push({ t: secs, fn });
  const runTasks = (list, dt) => { const due = []; for (const q of list) { q.t -= dt; if (q.t <= 0) due.push(q); } if (!due.length) return list; const rest = list.filter((q) => q.t > 0); due.forEach((q) => q.fn()); return rest; };

  /* ---- 重いときは解像度と粒の数を下げる。下げても速くならなければ（省電力モードの30fps制限など）元に戻し、以後は変えない ---- */
  const SLOW = 0.0245;
  let ema = 0.016, sum = 0, count = 0, before = 0, settled = false;
  const quality = (q) => { View.setQuality(q); Fx.setBudget(q); };
  const watch = (dt) => {
    if (settled) return;
    ema += (dt - ema) * 0.05;
    if (!before && ema < SLOW) { sum = count = 0; return; }
    sum += dt; count++;
    if (sum < 2) return;
    const mean = sum / count; sum = count = 0;
    if (before && mean > before * 0.9) { settled = true; quality(Math.min(1, View.quality / 0.8)); return; }
    before = 0;
    if (mean > SLOW && View.quality > 0.55) { before = mean; quality(View.quality * 0.8); }
  };

  const tick = (dt) => {
    if (real.length) { const q = real; real = []; real = runTasks(q, dt).concat(real); }
    const paused = holds.size > 0; let slow = 1;
    if (!paused) {
      const dir = (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0);
      aimV = dir ? clamp(aimV + dir * 2600 * dt, -520, 520) * (Math.sign(aimV) === -dir ? 0.4 : 1) : 0; if (aimV) aimTo(st.aim + aimV * dt);
      if (!st.touched) { const s = Math.sin(View.time * 1.7) * 78; aimTo(200 + s); st.touched = false; $('#app').style.setProperty('--sway', s.toFixed(1)); } // さわるまでは、お手本として左右にゆれる
      if (freeze > 0) { freeze -= dt; slow = 0.3; }
      else {
        if (slowT > 0) { slowT -= dt; slow = 0.34; }
        acc += dt * slow;
        for (let n = 0; acc >= TICK; n++) { run.step(); acc -= TICK; if (run.ev.length) drain(); if (freeze > 0) { acc = Math.min(acc, TICK * 0.99); break; } if (n > 9) { acc = 0; break; } }
      }
      drain();
      if (tasks.length) { const q = tasks; tasks = []; tasks = runTasks(q, dt).concat(tasks); }
      if (buffer > 0) { buffer -= dt; if (run.cool <= 0 && run.shakeT <= 0) drop(); }
      for (const b of trail) if (!b.dead && Math.random() < 0.8) Fx.trail(b, Art.SKINS[View.skin].orbs[b.tier].c);
      if (trail.length && trail[0].dead) trail.shift();
      celebrate(); danger(dt); drafts(dt);
    }
    st.alpha = clamp(acc / TICK, 0, 1);
    View.frame(run, st, dt * (slow < 1 ? slow : 1));
    Ui.frame(dt, run);
  };
  /* 新しい星のお祝いは、連鎖がひと息ついてから。いちばん大きい1つだけを祝う。 */
  const celebrate = () => {
    if (!found || (run.comboT > 0 && run.comboWindow - run.comboT < 0.34)) return;
    const { tier, isNew } = found; found = null;
    Ui.banner(tier, isNew); Sound.play.fanfare(tier >= 8); View.cheer(2.2); if (tier >= 8) Fx.fountain(20 + tier * 2);
  };
  /* 鼓動の音は、残り時間が減るほど速くなる */
  const danger = (dt) => {
    const u = clamp(run.danger / run.dangerLimit, 0, 1);
    if (u > 0 && !run.over) { scare = Math.max(scare, u); beatT -= dt; if (beatT <= 0) { Sound.play.tick(u); beatT = lerp(0.54, 0.2, u); } }
    else { beatT = 0; if (scare > 0.3 && !run.over) { Sound.play.safe(); View.cheer(1); } scare = 0; }
    if (Math.abs(u - tense) > 0.04 || (u === 0 && tense)) { tense = u; Sound.tension(u); }
  };
  /* 錬成カードは、玉が落ちつくのを待ってから出す（手を止めさせない） */
  const drafts = (dt) => {
    if (!run.pending || run.over || run.shakeT > 0) { calmT = waitT = 0; return; }
    const busy = run.combo > 0 || run.danger > 0 || st.press || run.world.bodies.some((b) => !b.landed);
    waitT += dt; calmT = busy ? 0 : calmT + dt;
    if (calmT > (gift ? 0.7 : 0.3) || (waitT > 5 && !st.press && !run.danger)) { calmT = waitT = 0; offerDraft(); }
  };
  const offerDraft = () => {
    const ids = run.draft(D.drafts === 0), days = gift; gift = 0;
    if (!ids.length) { run.pending = 0; return; }
    hold('draft', true); st.press = false;
    Ui.draft(ids, days, (id) => { D.drafts++; Store.save(); run.choose(id); aimTo(st.aim); hold('draft', false); Ui.relics(id); Ui.items(); Ui.nextChanged(); Sound.play.pick(); View.cheer(1.2); });
  };
  /* その日の最初のプレイに、錬成カードを1枚。開いたまま日付が変わったときも、戻ってきたら渡す */
  const dailyGift = () => {
    const now = new Date(), key = (t) => `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`, today = key(now);
    if (D.day === today) return;
    const y = new Date(now); y.setDate(now.getDate() - 1);
    D.streak = D.day === key(y) ? D.streak + 1 : 1; const fresh = !D.day; D.day = today; Store.save();
    if (!fresh) { gift = D.streak; run.pending++; }
  };

  const loop = (now) => {
    requestAnimationFrame(loop);
    const gap = clamp((now - last) / 1000, 0, 0.2), dt = Math.min(gap, 0.05); last = now;
    if (document.hidden || dt === 0) return;
    if (!holds.size) watch(gap);
    tick(dt);
  };
  const boot = () => {
    Sound.setMuted(D.muted); Sound.setMusic(D.music);
    Ui.init(); bindInput($('#app')); View.layout(); start(); Ui.placed(); dailyGift();
    let rz = 0; const relayout = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { View.layout(); Ui.placed(); }); };
    window.addEventListener('resize', relayout); window.addEventListener('orientationchange', relayout);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', relayout);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hold('hidden', true); keys.clear(); Sound.sleep(); if (run.score > D.best) { D.best = run.score; Store.save(); } if (run.drops > 0 && !run.over && !document.querySelector('dialog[open]') && !st.erase) Ui.pause(); }
      else { hold('hidden', false); last = performance.now(); if (Sound.context) Sound.unlock(); dailyGift(); }
    });
    last = performance.now(); requestAnimationFrame(loop); setTimeout(Sound.prepare, 700);
  };

  return { boot, start, finish, revive, drop, aimTo, hold, setErase, eraseAt, tick, drain, checkDaily, get mode() { return mode; }, get dailyCfg() { return dailyCfg; }, get run() { return run; }, get st() { return st; }, get holds() { return holds; } };
})();

/* =============================== 7. UI =================================== */
const Ui = (() => {
  const { TAU, clamp, RELICS, BASE, MAX_TIER, MAX_CONTINUES } = Core;
  const { rgba, circle, dot, starPath } = Art;
  const D = Store.d, app = $('#app'), root = document.documentElement, SKINS = Art.SKINS;
  const fmt = (n) => Math.round(n).toLocaleString('ja-JP');
  const css = (name) => getComputedStyle(root).getPropertyValue(name).trim();
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const REFILLS = 3; // 1プレイで広告から回復できる回数（アイテムごと）
  const MEDAL = { gravity: '#6f86ff', golden: '#eda41a', comet: '#ff6f3c', oracle: '#9a4bf0', hour: '#d8862f', twin: '#efb30c', tiny: '#1fae84', echo: '#3aa2ea', shaker: '#b0703a', tweezer: '#7890ac', pocket: '#e26b9a', magnet2: '#5588ff' };
  const ITEM = {
    shake: { name: '星くずシェイク', btn: $('#bShake'), icon: '#i-shake' },
    erase: { name: '小玉を1個消去', btn: $('#bErase'), icon: '#i-erase' },
  };
  const E = {};
  for (const id of ['score', 'best', 'bestLine', 'xp', 'lv', 'tube', 'seal', 'arc', 'mult', 'relics', 'ringcv', 'nextcv', 'holdcv', 'dailyBar', 'dailyDot', 'intro', 'logo', 'banner', 'toast', 'eraseBar']) E[id] = $('#' + id);
  let target = 0, shown = 0, stale = 0, left = { shake: REFILLS, erase: REFILLS }, point = { x: 0, y: 0 }, calling = false;

  /* CSS で決まった大きさに Canvas の解像度を合わせる */
  const brush = (cv, moving) => { // 動かす絵だけ GPU で描く
    const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = Math.max(1, Math.round(w * d)); cv.height = Math.max(1, Math.round(h * d));
    const g = moving ? cv.getContext('2d') : Art.sketch(cv); g.setTransform(d, 0, 0, d, 0, 0);
    return { g, w, h };
  };
  const anim = (node, frames, ms, opt = {}) => { if (!calm && node.animate) node.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,1.2,.4,1)', ...opt }); };

  /* ---------------------------------------------------------------- ロゴ -- */
  const logo = (g, w) => {
    const F = Fx.FONT, rad = Math.PI / 180;
    const L = [['星', 104, 104, 178, -6], ['屑', 284, 112, 168, 4], ['ア', 66, 264, 128, -5], ['ル', 186, 258, 124, 3], ['ケ', 304, 264, 128, -3], ['ミ', 420, 258, 122, 5], ['ー', 536, 264, 128, -3]];
    g.save(); g.scale(w / 660, w / 660); g.translate(24, 6); g.lineJoin = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const each = (fn) => L.forEach(([c, x, y, s, r], i) => { g.save(); g.translate(x, y); g.rotate(r * rad); g.font = `${s}px ${F}`; fn(c, s, i); g.restore(); });
    const line = (style, k, dy = 0) => { g.save(); g.translate(0, dy); each((c, s) => { g.strokeStyle = style; g.lineWidth = s * k; g.strokeText(c, 0, 0); }); g.restore(); };
    line('rgba(14,4,44,.5)', 0.32, 11);
    const moons = (fn) => [[3, 446, 96, 68, -0.12], [1, 556, 58, 38, 0.2], [2, 560, 152, 30, -0.1]].forEach((o) => fn(...o));
    moons((t, x, y, r) => dot(g, x, y, r + 13, '#2a1350'));
    line('#2a1350', 0.31);
    const gold = g.createLinearGradient(0, 0, 0, 330); gold.addColorStop(0, '#fff3c0'); gold.addColorStop(0.5, '#ffc94a'); gold.addColorStop(1, '#f09a26');
    line(gold, 0.18); line('#40186e', 0.095);
    each((c, s, i) => {
      const gr = g.createLinearGradient(0, -s * 0.46, 0, s * 0.46), hue = i < 2 ? ['#ffffff', '#fff2a8', '#ffb424'] : ['#ffffff', '#c6f2ff', '#58b0ff'];
      gr.addColorStop(0, hue[0]); gr.addColorStop(0.42, hue[1]); gr.addColorStop(1, hue[2]); g.fillStyle = gr; g.fillText(c, 0, 0);
    });
    moons((t, x, y, r, a) => { dot(g, x, y, r + 5, '#ffd56a'); Art.paint(g, 'sky', t, x, y, r, { rot: a, mood: t === 1 ? 1 : 0 }); });
    g.fillStyle = '#fffbe6'; for (const [x, y, s] of [[20, 40, 15], [372, 22, 11], [196, 172, 9], [598, 214, 13]]) { starPath(g, 4, s, s * 0.2, -Math.PI / 2, x, y); g.fill(); }
    g.font = `45px ${F}`; g.strokeStyle = '#2a1350'; g.lineWidth = 15; g.strokeText('Starlight Merge', 310, 352); g.fillStyle = '#fff6dc'; g.fillText('Starlight Merge', 310, 352);
    g.restore();
  };

  /* ------------------------------------------------------------ 星の輪 -- */
  const PLAN = (() => { // 11個が輪になって順に大きくなる配置（半径1の円に対する比）
    const rad = 0.722, list = []; let sum = 0;
    for (let t = 1; t <= MAX_TIER; t++) { const r = 0.116 + 0.0129 * t, w = 2 * Math.asin(r / rad); list[t] = { r, w }; sum += w; }
    let a = -Math.PI / 2 + (TAU - sum) / 2;
    for (let t = 1; t <= MAX_TIER; t++) { const p = list[t]; p.a = a + p.w / 2; p.x = Math.cos(p.a) * rad; p.y = Math.sin(p.a) * rad; a += p.w; }
    return { rad, list };
  })();
  const drawRing = () => {
    const { g, w } = brush(E.ringcv), R = w / 2, top = Game.run ? Game.run.top : 0, skin = View.skin; if (!w) return;
    g.translate(R, R); g.scale(R, R);
    const gr = g.createRadialGradient(-0.2, -0.3, 0.1, 0, 0, 1); gr.addColorStop(0, Art.mix(css('--chip'), '#ffffff', 0.2)); gr.addColorStop(1, css('--chipD'));
    g.fillStyle = gr; circle(g, 0, 0, 0.965); g.fill();
    if (top > 1) { // たどり着いたところまで光る
      g.strokeStyle = rgba(css('--glow'), 0.3); g.lineWidth = 0.46; g.beginPath(); g.arc(0, 0, PLAN.rad, PLAN.list[1].a - PLAN.list[1].w / 2, PLAN.list[top].a + PLAN.list[top].w / 2); g.stroke();
    }
    g.strokeStyle = rgba(css('--metalL'), 0.32); g.lineWidth = 0.012; for (let i = 0; i < 44; i++) { const a = (i / 44) * TAU, q = i % 4 ? 0.9 : 0.865; g.beginPath(); g.moveTo(Math.cos(a) * q, Math.sin(a) * q); g.lineTo(Math.cos(a) * 0.935, Math.sin(a) * 0.935); g.stroke(); }
    for (const [r, k] of [[0.955, 1], [0.452, 0.72]]) for (const [c, q] of [['--metalD', 0.074], ['--metal', 0.046], ['--metalL', 0.012]]) { g.strokeStyle = css(c); g.lineWidth = q * k; circle(g, 0, 0, r); g.stroke(); }
    for (let t = 1; t <= MAX_TIER; t++) {
      const p = PLAN.list[t], on = t <= top; g.globalAlpha = on ? 1 : 0.62;
      if (t === top) { g.fillStyle = rgba(css('--glow'), 0.95); circle(g, p.x, p.y, p.r * 1.13); g.fill(); }
      Art.paint(g, skin, t, p.x, p.y, p.r * 0.95, { face: on, mood: t === top ? 1 : 0, ol: 6 + 22 / (R * p.r) });
    }
    g.globalAlpha = 1;
  };
  const drawNext = () => {
    const { g, w } = brush(E.nextcv), run = Game.run, R = w / 2, skin = View.skin; if (!w || !run) return;
    g.translate(R, R); g.fillStyle = css('--paper'); circle(g, 0, 0, R * 0.422); g.fill();
    g.fillStyle = css('--ink2'); g.font = `700 ${R * 0.155}px "Zen Maru Gothic",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('つぎ', 0, -R * 0.285);
    const two = run.has('oracle') > 0, r = (t) => R * (0.135 + 0.019 * t) * (two ? 0.92 : 1);
    if (two) { g.globalAlpha = 0.9; Art.paint(g, skin, run.next2, R * 0.235, R * 0.16, r(run.next2) * 0.62, { ol: 12 }); g.globalAlpha = 1; }
    Art.paint(g, skin, run.next, two ? -R * 0.09 : 0, R * 0.075, r(run.next), { ol: 6 + 16 / r(run.next) });
  };
  const nextChanged = () => { drawNext(); anim(E.nextcv, [{ transform: 'scale(.72)' }, { transform: 'scale(1)' }], 260); };
  const drawHold = () => {
    const { g, w, h } = brush(E.holdcv), run = Game.run, R = Math.min(w, h) / 2; if (!w || !run) return;
    g.translate(w / 2, h / 2);
    g.strokeStyle = rgba(css('--glow'), run.pocket ? 0.8 : 0.45); g.lineWidth = Math.max(1.5, R * 0.12);
    g.setLineDash(run.pocket ? [] : [R * 0.28, R * 0.22]); circle(g, 0, 0, R * 0.84); g.stroke(); g.setLineDash([]);
    if (run.pocket) {
      Art.paint(g, View.skin, run.pocket, 0, 0, R * 0.68, { ol: 6 + 14 / R, mood: run.swapped ? 0 : 1 });
    } else {
      g.strokeStyle = css('--glow'); g.lineWidth = Math.max(1.8, R * 0.13); g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.arc(0, 0, R * 0.46, Math.PI * 1.15, Math.PI * 1.88); g.stroke();
      g.beginPath(); g.arc(0, 0, R * 0.46, Math.PI * 0.15, Math.PI * 0.88); g.stroke();
      dot(g, 0, 0, R * 0.18, css('--glow'));
    }
    const hb = $('#bHold'); hb.classList.toggle('used', run.swapped);
    hb.setAttribute('aria-label', run.pocket ? `ホールド（${SKINS[View.skin].orbs[run.pocket].name}と交換）` : 'ホールド（手持ちを預ける）');
  };
  const holdChanged = () => { drawHold(); anim(E.holdcv, [{ transform: 'scale(.72) rotate(-18deg)' }, { transform: 'scale(1) rotate(0)' }], 240); };
  const dailyBar = () => {
    const stD = Daily.sync();
    E.dailyDot.hidden = stD.goals.every(Boolean);
    if (Game.mode !== 'daily' || !Game.dailyCfg) { E.dailyBar.hidden = true; return; }
    E.dailyBar.hidden = false;
    const stars = stD.goals.map((ok) => `<span class="${ok ? 'on' : 'off'}">★</span>`).join('');
    E.dailyBar.innerHTML = `<span>📅 今日の調合 #${Game.dailyCfg.code}</span><span class="stars" aria-label="達成 ${stD.goals.filter(Boolean).length}/3">${stars}</span>`;
  };
  const openDaily = async () => {
    if (busy()) return;
    const stD = Daily.sync(), cfg = Daily.config(stD.date), orbs = SKINS[View.skin].orbs;
    $('#dailySub').textContent = `${cfg.label} の共通シード #${cfg.code}（全員同じ星順）`;
    $('#dailyGoals').innerHTML = cfg.goals.map((g, i) => `<li class="${stD.goals[i] ? 'done' : ''}"><i>${stD.goals[i] ? '✓' : i + 1}</i><span>${g.text(orbs)}</span></li>`).join('');
    $('#dailyBest').textContent = stD.best > 0 ? `今日のハイスコア: ${fmt(stD.best)}点（達成 ${stD.goals.filter(Boolean).length}/3）` : '1日1回の共通シードで3つの目標に挑もう！';
    $('#bDailyPlay').textContent = Game.mode === 'daily' ? '今日の調合をやり直す' : '今日の調合に挑戦する';
    $('#bDailyNormal').hidden = Game.mode !== 'daily';
    const v = await ask('#dDaily');
    if (v === 'play') { Game.start('daily'); toast(`📅 今日の調合 #${cfg.code} スタート！`); }
    else if (v === 'normal') { Game.start('normal'); toast('通常モードにもどりました'); }
  };
  const reached = () => { drawRing(); anim($('#ring'), [{ transform: 'scale(1)' }, { transform: 'scale(1.09)' }, { transform: 'scale(1)' }], 380); };

  /* ------------------------------------------------------------- スコア -- */
  const text = document.createRange();
  const fit = () => { // 桁が増えたら、コンボの印にかからない大きさまで字を縮める
    const s = E.score.textContent; E.score.style.fontSize = ''; E.score.textContent = s.replace(/\d/g, '0'); text.selectNodeContents(E.score); // 数字は幅がまちまちなので、広い 0 で測る
    const w = text.getBoundingClientRect().width, room = E.seal.getBoundingClientRect().left - E.score.getBoundingClientRect().left + 2; E.score.textContent = s;
    if (w > room && room > 0) E.score.style.fontSize = `${(parseFloat(getComputedStyle(E.score).fontSize) * room) / w}px`;
  };
  const write = (n) => { const s = fmt(n), grew = s.length !== E.score.textContent.length; E.score.textContent = s; if (grew) fit(); };
  const score = (gain) => {
    target = Math.min(target + gain, Game.run.score);
    anim(E.score, [{ transform: 'scale(1)' }, { transform: `scale(${1.08 + Math.min(gain, 2000) / 9000})` }, { transform: 'scale(1)' }], 240);
  };
  const combo = (n) => {
    E.seal.classList.toggle('on', n > 0); E.seal.classList.toggle('big', n > 9); E.mult.textContent = `x${Math.max(1, n)}`;
    E.seal.dataset.heat = n >= 8 ? 4 : n >= 6 ? 3 : n >= 4 ? 2 : 1;
    if (n > 0) anim(E.seal, [{ transform: 'rotate(8deg) scale(1)' }, { transform: `rotate(${-10 - n}deg) scale(${1.24 + Math.min(n, 9) * 0.035})` }, { transform: 'rotate(8deg) scale(1)' }], 320);
  };
  const levelUp = () => { E.tube.classList.remove('full'); void E.tube.offsetWidth; E.tube.classList.add('full'); };
  const relics = (fresh) => {
    const run = Game.run; E.relics.textContent = '';
    for (const id of Object.keys(run.relics)) {
      if (id === 'shaker' || id === 'tweezer') continue; // 補充カードは残数に足されるだけ
      const m = document.createElement('span'); m.className = 'medal'; m.style.setProperty('--m', MEDAL[id]); m.title = `${RELICS[id].name}：${RELICS[id].text.replace('|', '')}`;
      m.innerHTML = `<svg><use href="#r-${id}"/></svg>${run.relics[id] > 1 ? `<i>${run.relics[id]}</i>` : ''}`; E.relics.appendChild(m);
      if (id === fresh) anim(m, [{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 420);
    }
  };
  const items = () => {
    for (const k in ITEM) {
      const n = Game.run.charges[k], b = ITEM[k].btn, badge = $('.badge', b);
      badge.textContent = n > 0 ? n : '📺'; badge.classList.toggle('tv', n < 1); b.classList.toggle('none', n < 1 && left[k] < 1);
      b.setAttribute('aria-label', `${ITEM[k].name}（${n > 0 ? `のこり${n}回` : left[k] > 0 ? '広告を見て回復できます' : 'このプレイでは使い切りました'}）`);
    }
  };
  const frame = (dt, run) => {
    if (shown !== target) {
      const d = target - shown; shown = Math.abs(d) < 1.5 ? target : shown + d * (1 - Math.exp(-dt * 12)); write(shown);
      if (shown > D.best && D.best > 0) { E.best.textContent = fmt(shown); E.bestLine.classList.add('up'); } else if (!D.best) E.best.textContent = fmt(shown);
    }
    if (target !== run.score) { stale += dt; if (stale > 1.4 && !Fx.count) { target = run.score; stale = 0; } } else stale = 0;
    if (run.combo > 0) E.arc.style.strokeDashoffset = 100 - 100 * clamp(run.comboT / run.comboWindow, 0, 1);
    const x = clamp(run.xp / run.need, 0, 1), key = `${run.lv}:${x.toFixed(2)}`;
    if (E.xp.dataset.k !== key) { E.xp.dataset.k = key; E.xp.style.width = `calc(${(x * 100).toFixed(1)}% - 4.8px)`; E.lv.textContent = run.pending ? '錬成カードがとどく！' : `錬成 Lv.${run.lv + 1}`; }
    const call = run.danger > 0.35 && !run.over; if (call !== calling) { calling = call; for (const k in ITEM) ITEM[k].btn.classList.toggle('call', call); }
  };

  /* --------------------------------------------------- お知らせ・発見の札 -- */
  /* 新しい知らせが来たら前のものは引っこめる。押した直後の返事を待たせない */
  const toast = (s) => {
    for (const a of E.toast.getAnimations()) a.cancel(); E.toast.textContent = s;
    E.toast.animate([{ opacity: 0, transform: 'translate(-50%,.8rem)' }, { opacity: 1, transform: 'translate(-50%,0)', offset: 0.12 }, { opacity: 1, transform: 'translate(-50%,0)', offset: 0.86 }, { opacity: 0, transform: 'translate(-50%,-.4rem)' }], { duration: 1400 + s.length * 60 });
  };
  const banner = (tier, isNew) => {
    const o = SKINS[View.skin].orbs[tier]; E.banner.hidden = false;
    $('small', E.banner).textContent = isNew ? '新しい星を発見！' : 'ここまで大きくなった！'; $('b', E.banner).textContent = o.name;
    const { g, w } = brush($('canvas', E.banner)); Art.paint(g, View.skin, tier, w / 2, w / 2, w * 0.36, { mood: 1 });
    for (const a of E.banner.getAnimations()) a.cancel();
    E.banner.animate([{ opacity: 0, transform: 'translate(-50%,-1.2rem) scale(.6) rotate(-4deg)' }, { opacity: 1, transform: 'translate(-50%,0) scale(1.08) rotate(1deg)', offset: 0.1 }, { opacity: 1, transform: 'translate(-50%,0) scale(1) rotate(0)', offset: 0.16 }, { opacity: 1, transform: 'translate(-50%,0) scale(1)', offset: 0.84 }, { opacity: 0, transform: 'translate(-50%,-.8rem) scale(.96)' }], { duration: 2300, easing: 'ease-out' });
  };

  /* --------------------------------------------------------- ダイアログ -- */
  /* 開いて、閉じられるまで待つ。押されたボタンの data-v を返す（Esc や枠外は 'dismiss'） */
  const ask = (id, shownFn) => new Promise((done) => {
    const d = $(id); if (d.open) { done('dismiss'); return; }
    d.returnValue = ''; Game.hold(id, true);
    d.addEventListener('close', () => { Game.hold(id, false); done(d.returnValue || 'dismiss'); }, { once: true });
    d.tabIndex = -1; d.showModal(); d.focus(); if (shownFn) shownFn(d); // 最初のボタンに枠を出さず、読み上げは見出しから
  });
  const draft = async (ids, gift, pick) => {
    $('#tDraft').textContent = gift ? '今日の星くず' : '錬成カードを1枚えらぶ';
    $('#pDraft').textContent = gift ? `${gift > 1 ? `${gift}日つづけて来てくれました。` : 'また来てくれました。'}1枚えらんで始めましょう` : '';
    $('#cards').innerHTML = ids.map((id, i) => {
      const n = Game.run.has(id), r = RELICS[id];
      return `<button class="relic label" type="button" data-v="${id}" style="--i:${i}"><i class="kcap" aria-hidden="true">${i + 1}</i><span class="medal" style="--m:${MEDAL[id]}"><svg><use href="#r-${id}"/></svg></span><b>${r.name}${n && r.max < 9 ? `<i>${n}枚目→${n + 1}枚目</i>` : ''}</b><span class="t">${r.text.replace('|', '<wbr>')}</span></button>`;
    }).join('');
    let v; do v = await ask('#dDraft'); while (!ids.includes(v)); // 必ず1枚えらぶ
    pick(v);
  };

  /* ---- アイテムと回復 ---- */
  const refill = async (k) => {
    const it = ITEM[k];
    if (left[k] < 1) { Sound.play.no(); toast('このプレイの回復は使い切りました'); return; }
    $('#offerIcon use').setAttribute('href', it.icon); $('#tOffer').textContent = `${it.name}を回復`;
    $('#pOffer').textContent = D.owned ? `パックの特典で、広告なしで1回ぶん回復します。あと${left[k]}回まで。` : `3秒の動画を見ると、1回ぶん回復します。このプレイではあと${left[k]}回まで。`;
    $('#bOfferAd').textContent = D.owned ? '広告なしで回復' : '📺 広告を見て回復';
    if ((await ask('#dOffer')) !== 'ad') return;
    if (!(await Ads.rewarded(k))) { toast('途中でとじたので、回復していません'); return; }
    Game.run.charges[k]++; left[k]--; items(); Sound.play.reward(); toast(`${it.name}が1回 回復しました`);
    anim(it.btn, [{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], 420);
  };
  const busy = () => { const r = Game.run; return r.over || r.shakeT > 0 || Game.holds.size > 0; };
  const useHold = () => {
    if (busy() || Game.st.erase) return;
    if (Game.run.swapHold()) { Game.drain(); } else { Sound.play.no(); toast('次の星を落としてから交換できます'); }
  };
  const useShake = () => {
    if (busy()) return;
    if (Game.run.charges.shake < 1) { refill('shake'); return; }
    if (Game.run.shake()) { Game.drain(); items(); } else Sound.play.no();
  };
  const useErase = () => {
    if (Game.st.erase) { Game.setErase(false); return; }
    if (busy()) return;
    if (Game.run.charges.erase < 1) { refill('erase'); return; }
    if (Game.run.erasable().length) { Sound.play.ui(); Game.setErase(true); } else { Sound.play.no(); toast('消せる小玉がありません'); }
  };
  const erasing = (v) => { E.eraseBar.hidden = !v; if (v) for (const a of E.banner.getAnimations()) a.cancel(); };

  /* ---- あふれたとき ---- */
  const offerContinue = async () => {
    const run = Game.run, free = run.charges.cont > 0, bands = run.bands(), H = Core.BAND;
    Game.st.bands = (g, t) => { // 消える3段を光らせる
      const k = 0.5 + 0.5 * Math.sin(t * 5), light = View.skin === 'wagashi';
      g.save(); Scene.jarPath(g, 0, -26); g.clip(); if (!light) g.globalCompositeOperation = 'lighter'; // 明るい背景では重ね塗り、暗い背景では光らせる
      for (let i = 0; i < 3; i++) {
        const y0 = i ? i * H : -26, y1 = (i + 1) * H, gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, 'rgba(255,168,40,.03)'); gr.addColorStop(1, `rgba(255,168,40,${(light ? 0.42 : 0.26) + 0.18 * k})`);
        g.fillStyle = gr; g.fillRect(0, y0, 400, y1 - y0); g.fillStyle = `rgba(255,226,120,${0.4 + 0.5 * k})`; g.fillRect(0, y1 - 2, 400, 2);
      }
      g.restore();
      for (const l of bands) for (const b of l) { g.fillStyle = `rgba(255,240,170,${0.12 + 0.26 * k})`; circle(g, b.x, b.y, b.r + 3); g.fill(); g.strokeStyle = `rgba(255,226,96,${0.7 + 0.3 * k})`; g.lineWidth = 4.5; g.stroke(); }
    };
    $('#bCont').textContent = free ? '無料で復活する' : D.owned ? '広告なしで復活' : '📺 広告を見て回復';
    $('#pOver').textContent = free ? 'コンティニュー復活は、無料1回のあと、広告でもう1回だけ使えます。' : 'このプレイで復活できるのは、これが最後です。';
    const v = await ask('#dOver');
    if (v !== 'go') { Game.finish(); return; }
    if (free) run.charges.cont--; else if (!(await Ads.rewarded('continue'))) { toast('途中でとじたので、復活していません'); offerContinue(); return; }
    Game.revive();
  };

  /* ---- 結果 ---- */
  const results = async (record, before) => {
    const run = Game.run, names = SKINS[View.skin].orbs, best = D.best, near = $('#resNear'); near.textContent = '';
    const say = (a, b, c) => { near.append(a); const e = document.createElement('b'); e.textContent = b; near.append(e, c); };
    const same = run.world.bodies.filter((b) => b.tier === run.top).length;
    if (record && before > 0) say('これまでのベストを ', `${fmt(run.score - before)}点`, ' 上回りました');
    else if (!before) say('最初の記録です。', `${fmt(run.score)}点`, ' をこえてみよう');
    else if (run.score > best * 0.55) say('ベスト更新まで あと ', `${fmt(best - run.score + 1)}点`, '');
    else if (run.top && run.top < MAX_TIER && same) say(`${names[run.top].name}がもう1つで `, names[run.top + 1].name, ' でした');
    else say('ベストは ', `${fmt(best)}点`, '');
    $('#tRes').textContent = Game.mode === 'daily' ? (record && before > 0 ? '今日のベスト更新！' : '今日の調合 結果') : record && before > 0 ? 'ベスト更新！' : '今回の調合';
    $('#resStats').innerHTML = [['最大の星', run.top ? names[run.top].name : 'まだなし'], ['最大コンボ', `x${run.maxCombo}`], ['落とした数', `${run.drops}個`]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    const out = $('#resScore'); out.textContent = '0';
    const wait = ask('#dResult', () => {
      const { g, w } = brush($('#resOrb')); if (run.top) Art.paint(g, View.skin, run.top, w / 2, w / 2, w * 0.37, { mood: record ? 4 : 1 });
      const t0 = performance.now(), ms = calm ? 1 : 900; let step = -1;
      const roll = (now) => {
        const u = clamp((now - t0) / ms, 0, 1), k = 1 - Math.pow(1 - u, 3), n = Math.floor(u * 9); out.textContent = fmt(run.score * k);
        if (n !== step && u < 1) { step = n; Sound.play.count(n); } if (u < 1 && $('#dResult').open) requestAnimationFrame(roll); else out.textContent = fmt(run.score);
      };
      requestAnimationFrame(roll); if (record && before > 0) Fx.confetti(View.size.W, 70);
    });
    let v = await wait; while (v === 'dismiss') v = await ask('#dResult');
    await Ads.interstitial(); Game.start();
  };
  const share = async () => {
    const r = Game.run, name = r.top ? SKINS[View.skin].orbs[r.top].name : '';
    let text;
    if (Game.mode === 'daily' && Game.dailyCfg) {
      const stD = Daily.sync(), stars = stD.goals.map((ok) => (ok ? '⭐' : '☆')).join('');
      text = `📅 星屑アルケミー 今日の調合 (${Game.dailyCfg.shortDate} #${Game.dailyCfg.code})\n${stars} ${fmt(r.score)}点${name ? ` / 最大「${name}」` : ''}（最大コンボ x${r.maxCombo}）\n#星屑アルケミー #今日の調合`;
    } else {
      text = `星屑アルケミーで ${fmt(r.score)}点${name ? `、「${name}」まで育ちました` : ''}（最大コンボ x${r.maxCombo}）\n#星屑アルケミー #StarlightMerge`;
    }
    try { if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    const done = () => { $('#bShare').textContent = 'コピーしました'; setTimeout(() => { $('#bShare').textContent = '結果をシェア'; }, 1800); };
    try { await navigator.clipboard.writeText(text); done(); } catch (e) {
      const t = document.createElement('textarea'); t.value = text; $('#dResult').append(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (err) { /* 使えない環境 */ } t.remove(); if (ok) done(); else $('#bShare').textContent = 'コピーできませんでした';
    }
  };

  /* ---- 一時停止・図鑑 ---- */
  const syncSound = () => {
    $('#bMute use').setAttribute('href', D.muted ? '#i-mute' : '#i-sound'); $('#bMute').setAttribute('aria-label', D.muted ? '音を鳴らす' : '音を消す');
    $('#swSe').checked = !D.muted; $('#swBgm').checked = D.music; $('#swBgm').disabled = D.muted;
  };
  const toggleMute = () => { D.muted = !D.muted; Sound.setMuted(D.muted); Store.save(); syncSound(); if (!D.muted) Sound.play.ui(); };
  const pause = async () => {
    if (Game.run.over || document.querySelector('dialog[open]')) return;
    if (Game.st.erase) Game.setErase(false);
    $('#owned').innerHTML = Object.keys(Game.run.relics).filter((id) => RELICS[id].max < 9).map((id) => `<li><span class="medal" style="--m:${MEDAL[id]}"><svg><use href="#r-${id}"/></svg></span><span><b>${RELICS[id].name}${Game.run.relics[id] > 1 ? ` ${Game.run.relics[id]}枚` : ''}</b><br><small>${RELICS[id].text.replace('|', '')}</small></span></li>`).join('');
    const v = await ask('#dPause');
    if (v === 'restart') { D.best = Math.max(D.best, Game.run.score); D.plays++; D.secs += Math.round(Game.run.t); Store.save(); Game.start(); }
  };
  const book = () => ask('#dBook', () => {
    const list = SKINS[View.skin].orbs, n = D.seen.length + (D.seen.includes(1) ? 0 : 1);
    $('#pBook').textContent = n >= MAX_TIER ? '11の星がそろいました。銀河コアを2つ合わせると、超新星が起きます。' : `見つけた星 ${n} / ${MAX_TIER}。同じ星を2つ合わせると、次の星になります。`;
    const shelf = $('#shelf'); shelf.textContent = '';
    for (let t = 1; t <= MAX_TIER; t++) {
      const known = t === 1 || D.seen.includes(t), c = document.createElement('div'); c.className = known ? '' : 'unknown';
      c.innerHTML = `<canvas></canvas><b>${known ? list[t].name : '？？？'}</b><small>${t === 1 ? 'はじまりの星' : `できると +${fmt(BASE[t])}`}</small>`; shelf.append(c);
      const { g, w } = brush($('canvas', c)); Art.paint(g, View.skin, t, w / 2, w / 2, w * 0.36, { face: known, mood: t % 3 === 1 ? 1 : 0 });
      if (!known) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = css('--ink2'); g.fillRect(0, 0, w, w); }
    }
  });

  /* ---- スキン（試着・無料ご褒美・パック） ---- */
  const canKeepSkin = (id) => id === 'sky' || (id === 'stained' && D.mastery) || D.owned;
  const wear = (id, quiet) => {
    root.dataset.skin = app.dataset.skin = id; View.setSkin(id, Game.run); Sound.setSkin(id);
    if (canKeepSkin(id)) { D.skin = id; Store.save(); }
    drawRing(); drawNext(); drawHold(); if (!quiet) { Sound.unlock(); Sound.play.skin(); }
  };
  const drawShop = () => {
    for (const b of document.querySelectorAll('#skins button')) {
      const id = b.dataset.skin, on = id === View.skin, { g, w } = brush($('canvas', b)); b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1;
      for (const [t, x, y, r] of [[3, 0.25, 0.72, 0.19], [11, 0.52, 0.42, 0.33], [7, 0.76, 0.74, 0.17]]) Art.paint(g, id, t, w * x, w * y, w * r, { ol: 7, mood: t === 11 && on ? 1 : 0 });
      $('small', b).textContent = id === 'sky' ? 'はじめから使える'
        : id === 'stained' ? (D.mastery ? '銀河コア達成で解放済' : on ? '試着中（11段で無料解放）' : '銀河コア(11段)で無料解放')
        : D.owned ? '使い放題' : on ? '試着中' : '試着する';
    }
    const { g, w, h } = brush($('#lineup')), u = Math.min(h * 0.44, w * 0.0562); let sum = 0; const r = (t) => u * (0.42 + 0.058 * t);
    for (let t = 1; t <= MAX_TIER; t++) sum += r(t) * 2; const gap = Math.max(1, (w - sum) / 12); let x = gap;
    for (let t = 1; t <= MAX_TIER; t++) { Art.paint(g, View.skin, t, x + r(t), h * 0.5, r(t), { ol: 7 }); x += r(t) * 2 + gap; }
    $('#bBuy').textContent = DEV
      ? (D.owned ? '購入デモを取り消す' : '$2.99 / ¥480 で買う（デモ）')
      : (D.owned ? 'スターライトパック有効中' : 'スターライトパック $2.99 / ¥480');
    $('#bBuy').classList.toggle('quiet', D.owned);
    $('#pShop').textContent = DEV
      ? (D.owned ? 'パックが有効です（請求のないデモ）。' : '請求のないデモです。試着はこのプレイのあいだ無料。')
      : (D.owned ? 'すべての特典が有効です。ステンドグラスは銀河コア達成で無料解放されます。' : '試着はこのプレイのあいだ無料。ステンドグラスは銀河コア(11段)達成で無料解放！');
  };
  const shop = async () => {
    if (busy()) return;
    app.classList.add('shop'); View.measure(); View.warm(['sky', 'stained', 'wagashi', 'jewel']);
    await ask('#dShop', drawShop);
    app.classList.remove('shop'); View.measure();
  };
  const buy = () => {
    D.owned = !D.owned; if (!D.owned && !canKeepSkin(D.skin)) D.skin = 'sky'; else D.skin = View.skin; Store.save(); drawShop();
    if (D.owned) { Sound.play.reward(); Fx.confetti(View.size.W, 60); } else Sound.play.ui();
  };

  /* ---- 進行の節目 ---- */
  const newRun = () => {
    target = shown = 0; left = { shake: REFILLS, erase: REFILLS }; write(0);
    E.best.textContent = fmt(Game.mode === 'daily' ? Daily.sync().best : D.best);
    E.bestLine.classList.remove('up'); E.intro.classList.remove('gone'); E.xp.dataset.k = '';
    for (const a of E.banner.getAnimations()) a.cancel();
    if (!canKeepSkin(View.skin)) { wear('sky', true); toast('試着が終わりました。スキンからまた試せます'); }
    erasing(false); combo(0); items(); relics(); drawRing(); drawNext(); drawHold(); dailyBar();
  };
  const firstDrop = () => E.intro.classList.add('gone');

  /* ---- 配置 ---- */
  const placed = () => {
    const c = View.cam, u = c.ts, s = root.style, wide = matchMedia('(min-aspect-ratio: 4/3)').matches, st = $('#stage').getBoundingClientRect();
    s.setProperty('--jx', `${c.tx + 200 * u}px`); s.setProperty('--jy', `${c.ty}px`); s.setProperty('--u', `${u}px`);
    const below = st.bottom - (c.ty + 520 * u), side = c.tx - 13 * u; // 錬成カードの印は、空いているほうへ
    E.relics.className = wide ? 'inline' : below > 34 ? 'under' : 'beside'; s.setProperty('--rs', `${E.relics.className === 'beside' ? clamp(side - 4, 18, 28) : 27}px`);
    fit(); const r = E.score.getBoundingClientRect(); point = { x: r.left + Math.min(r.width, 90) * 0.5, y: r.top + r.height * 0.5 };
    for (const [cv, on] of [[$('#brand canvas'), wide], [E.logo, !wide]]) if (on) { const b = brush(cv), k = Math.min(b.w, b.h * 1.63); b.g.translate((b.w - k) / 2, 0); logo(b.g, k); }
    drawRing(); drawNext(); drawHold(); if (app.classList.contains('shop')) { View.measure(); drawShop(); }
  };

  const init = () => {
    const wax = []; for (let i = 0; i <= 28; i++) { const a = (i / 28) * TAU, r = i % 2 ? 43.5 : 48.5; wax.push(`${(50 + Math.cos(a) * r).toFixed(1)} ${(50 + Math.sin(a) * r).toFixed(1)}`); }
    $('#wax').setAttribute('d', `M${wax.join('L')}Z`); $('#wax').setAttribute('stroke-linejoin', 'round');
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('#hint').textContent = 'マウスでねらって、クリックで落とす';
    $('#bMemo').hidden = !DEV;
    $('#tAd').textContent = DEV ? '広告デモ' : 'スポンサー動画';
    const tap = (sel, fn) => $(sel).addEventListener('click', (e) => { if (e.detail) e.currentTarget.blur(); fn(e); }); // クリック後のスペースキーは「落とす」に使う
    tap('#bMute', toggleMute); tap('#bPause', pause); tap('#ring', () => { if (!busy()) { Sound.play.ui(); book(); } });
    tap('#bHold', useHold); tap('#bShake', useShake); tap('#bErase', useErase); tap('#bEraseNo', () => Game.setErase(false));
    tap('#bDaily', () => { Sound.play.ui(); openDaily(); });
    tap('#bSkin', () => { Sound.play.ui(); shop(); }); tap('#bMemo', () => { if (!busy() && DEV) { Sound.play.ui(); ask('#dMemo', Memo.open); } });
    tap('#bShare', share); tap('#bResBook', book); tap('#bPBook', book); tap('#bBuy', buy);
    $('#swSe').addEventListener('change', toggleMute); $('#swBgm').addEventListener('change', () => { D.music = $('#swBgm').checked; Sound.setMusic(D.music); Store.save(); });
    $('#skins').addEventListener('click', (e) => { const b = e.target.closest('[data-skin]'); if (b && b.dataset.skin !== View.skin) { wear(b.dataset.skin); drawShop(); } });
    $('#skins').addEventListener('keydown', (e) => { const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!k) return; e.preventDefault(); const l = [...document.querySelectorAll('#skins button')], b = l[(l.findIndex((q) => q.dataset.skin === View.skin) + k + l.length) % l.length]; wear(b.dataset.skin); drawShop(); b.focus(); });
    for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (b) { if (d.id !== 'dDraft' && d.id !== 'dAd') Sound.play.ui(); d.close(b.dataset.v); }
      else if (e.target === d && ['dPause', 'dBook', 'dShop', 'dDaily', 'dMemo', 'dOffer'].includes(d.id)) d.close(''); // 枠の外を押したら閉じる
    });
    View.setCalm(calm); Fx.setCalm(calm); syncSound();
    const id = canKeepSkin(D.skin) && SKINS[D.skin] ? D.skin : 'sky'; root.dataset.skin = app.dataset.skin = id; View.setSkin(id); Sound.setSkin(id);
  };

  return { init, placed, frame, score, combo, levelUp, relics, items, nextChanged, holdChanged, dailyBar, openDaily, reached, toast, banner, ask, draft, useHold, useShake, useErase, erasing, offerContinue, results, toggleMute, pause, book, shop, wear, newRun, firstDrop, brush, logo, fmt, REFILLS, MEDAL, scorePoint: () => point };
})();

/*
 * 広告の窓口。広告に関わる処理はここだけに集めてある。
 * 今は3秒のにせ広告を流すデモ。本番では2つの関数の中身を、配信先の SDK 呼び出しに置きかえる。
 */
const Ads = (() => {
  const D = Store.d, SECS = 3, GAP = 180; // 全画面広告は3分に1回まで
  let lastAt = -1e9;
  const clock = () => performance.now() / 1000;
  const spot = (g, w, h, t) => { // 架空の会社「流れ星便」の短いCM
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#1a1160'); sky.addColorStop(0.7, '#5a2f9e'); sky.addColorStop(1, '#ff9a7a'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const r = Art.seeded(8); for (let i = 0; i < 46; i++) Art.dot(g, r() * w, r() * h * 0.8, 0.6 + r() * 1.5, `rgba(255,255,255,${0.35 + 0.5 * Math.abs(Math.sin(t * 2 + i))})`);
    g.fillStyle = '#2b1258'; for (let i = 0; i < 12; i++) { const x = (i / 11) * w, b = h * (0.1 + 0.09 * ((i * 7) % 4)); g.fillRect(x - w * 0.05, h - b, w * 0.085, b); }
    const u = t / SECS, x = w * (0.02 + u * 0.86), y = h * (0.52 - Math.sin(u * Math.PI) * 0.26), s = h * 0.12, gr = g.createLinearGradient(x, y, x - w * 0.36, y + h * 0.12);
    gr.addColorStop(0, 'rgba(255,236,140,.95)'); gr.addColorStop(1, 'rgba(255,150,220,0)'); g.strokeStyle = gr; g.lineWidth = s * 1.1; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(x - w * 0.36, y + h * 0.12); g.stroke();
    Art.paint(g, 'sky', 1, x, y, s, { rot: Math.sin(t * 7) * 0.16, mood: 1, t });
    g.save(); g.translate(x + s * 1.05, y + s * 0.7); g.rotate(0.14 + Math.sin(t * 7) * 0.1); g.fillStyle = '#fff8e6'; g.strokeStyle = '#5b3510'; g.lineWidth = s * 0.08; g.beginPath(); g.rect(-s * 0.55, -s * 0.38, s * 1.1, s * 0.76); g.fill(); g.stroke(); g.beginPath(); g.moveTo(-s * 0.55, -s * 0.38); g.lineTo(0, s * 0.08); g.lineTo(s * 0.55, -s * 0.38); g.stroke(); Art.dot(g, 0, s * 0.06, s * 0.13, '#e2452b'); g.restore();
  };
  const play = (note, skip) => {
    Sound.duck(0); let raf = 0;
    return Ui.ask('#dAd', (d) => {
      const { g, w, h } = Ui.brush($('#adcv'), true), SKIP = 0.5; let t = 0, prev = performance.now(); $('#adNote').textContent = note; $('#bSkip').textContent = skip;
      const step = (now) => {
        t = Math.min(SECS, t + Core.clamp((now - prev) / 1000, 0, SKIP)); prev = now; spot(g, w, h, t); // 画面を見ていないあいだは進めない
        $('#adArc').style.strokeDashoffset = (t / SECS) * 100; $('#adNum').textContent = Math.max(1, Math.ceil(SECS - t));
        if (!d.open) return; if (t >= SECS) d.close('done'); else raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }).then((v) => { cancelAnimationFrame(raf); lastAt = clock(); Sound.duck(1); const ok = v === 'done'; if (ok) { D.ads++; Store.save(); } return ok; });
  };
  return {
    SECS, GAP,
    /* 見たい人だけが見る広告。最後まで見たら true（＝ごほうびを渡してよい） */
    rewarded(place) { return D.owned ? Promise.resolve(true) : play(DEV ? 'さいごまで見ると、自動で回復します。デモなので本物の広告は流れません。' : 'さいごまで見ると、自動で回復します。', 'とじる（回復なし）'); },
    /* 「もう一回」を押したときの全画面広告。最初のプレイ・3分以内・パック購入後は出さない */
    interstitial() { return D.owned || D.plays < 2 || clock() - lastAt < GAP ? Promise.resolve(false) : play(DEV ? 'プレイの合間に出る全画面広告のデモです。3分に1回まで。パックを買うと消えます。' : 'プレイの合間のスポンサー動画です。パックで非表示にできます。', 'スキップ'); },
  };
})();

/* ---- 💰 マネタイズ設計メモ ---- */
const Memo = (() => {
  const D = Store.d, body = $('#memoBody');
  const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  /* 試算の初期値。どれも仮定なので、画面で書きかえられる */
  const PRESET = {
    web: { name: 'Web（CrazyGames など）', dau: 5000, rw: 2, rwE: 2, it: 2, itE: 1, cut: 60, pay: 0, net: 70,
      note: `Webの単価は仮置きです（公式の公開値がないため）。回数は、CrazyGames のパズル平均（1プレイで動画リワード4.2回・全画面4回）の約半分に下げています。取り分60%は、CrazyGames が2026年のゲームジャムで示した条件です。実績の一例として、旧作8本で451,327プレイ・€556.92（1,000プレイあたり約€1.23）という開発者の報告があります。${link('https://docs.crazygames.com/resources/monetizing-puzzle/', '回数の出典')}、${link('https://app.cinevva.com/guides/web-game-monetization', '取り分と実績の出典')}` },
    ios: { name: 'iPhone（日本）', dau: 5000, rw: 2.5, rwE: 8.6, it: 3, itE: 6.5, cut: 100, pay: 0.15, net: 85,
      note: `日本の平均eCPMは、動画リワード$17.24・全画面$13.10（iOS、2024年4〜6月）。新しいアプリは平均より低く始まることが多いので、半分で計算しています。課金の手取り85%は、小規模事業者の手数料15%を引いた値です。${link('https://www.appadrevenue.com/guides/mobile-ad-ecpm-by-country', 'eCPMの出典')}、${link('https://www.apple.com/newsroom/2025/12/apple-announces-changes-to-ios-in-japan/', '手数料の出典')}` },
    android: { name: 'Android（日本）', dau: 5000, rw: 2.5, rwE: 7.4, it: 3, itE: 5.7, cut: 100, pay: 0.1, net: 85,
      note: `日本の平均eCPMは、動画リワード$14.70・全画面$11.35（Android、2024年4〜6月）。こちらも半分で計算しています。課金率と手取りは仮定です。${link('https://www.appadrevenue.com/guides/mobile-ad-ecpm-by-country', 'eCPMの出典')}` },
  };
  const PRICE = 480, YEN = 150;
  const num = (id, label, unit, step) => `<label>${label}<span><input type="number" inputmode="decimal" id="c_${id}" min="0" step="${step}">${unit}</span></label>`;
  const COLOR = { rw: '#7a5cff', it: '#ff9a3d', pay: '#e2458f' };

  const html = () => `
    <p>このゲームに入っている広告と課金を、置いた場所と理由つきでまとめました。広告も購入もデモで、外部との通信や請求は起きません。</p>
    <details open><summary>広告を置いた場所</summary><div class="in">
      <table><thead><tr><th>場所</th><th>出し方</th><th>ねらい</th></tr></thead><tbody>
        <tr><th>星くずシェイク</th><td>1プレイに無料1回。使い切ったあとに押すとゲームが止まり、「📺 広告を見て回復」を選べる。回復は${Ui.REFILLS}回まで。</td><td>瓶が混んできて、流れを変えたいとき</td></tr>
        <tr><th>小玉を1個消去</th><td>同じく無料1回、回復は${Ui.REFILLS}回まで。えらぶ間は時間が止まる。</td><td>あと1個で連鎖が通るとき</td></tr>
        <tr><th>コンティニュー復活</th><td>あふれた直後に1回だけ聞く。無料1回、広告1回。上位3段が消える。</td><td>いちばん「見てもいい」と思える瞬間</td></tr>
        <tr><th>もう一回</th><td>全画面広告。${Ads.GAP / 60}分に1回まで。最初の2プレイでは出さない。</td><td>プレイの合間。操作は止めない</td></tr>
      </tbody></table>
      <p>プレイ中の画面には広告を出しません。無料の1回を先に使ってもらい、便利さがわかってから広告を選べるようにしています。見ない側のボタンも、同じ大きさと色です（${link('https://docs.crazygames.com/requirements/ads/', 'CrazyGamesの広告ルール')}）。</p>
    </div></details>
    <details open><summary>収益の試算</summary><div class="in">
      <div class="presets" role="group" aria-label="配信先">${Object.entries(PRESET).map(([k, p]) => `<button type="button" data-p="${k}">${p.name}</button>`).join('')}</div>
      <div class="calc">${num('dau', '1日に遊ぶ人', '人', 100)}${num('rw', '動画リワード', '回/日', 0.1)}${num('rwE', '動画リワードのeCPM', '$', 0.1)}${num('it', '全画面広告', '回/日', 0.1)}${num('itE', '全画面広告のeCPM', '$', 0.1)}${num('cut', '広告の取り分', '%', 1)}${num('pay', 'パックを買う人', '%/日', 0.01)}${num('net', '課金の手取り', '%', 1)}</div>
      <div class="sum" aria-live="polite"><span>1日の売上<b id="oDay"></b></span><span>30日の売上<b id="oMonth"></b></span><span>1人・1日あたり<b id="oArpdau"></b></span></div>
      <div id="calcBar" aria-hidden="true"></div><div id="calcKey"></div>
      <p>広告の売上は「遊ぶ人 × 回数 ÷ 1000 × eCPM × 取り分」。eCPMは広告1,000回あたりの収益です。1ドル${YEN}円、パック${PRICE}円で計算しています。税金と広告会社ごとの手数料は入っていません。</p>
      <p id="cNote"></p>
    </div></details>
    <details><summary>スターライトパック（$2.99 / ¥480）</summary><div class="in">
      <ul><li>中身は、スキン2種、全画面広告なし、広告なしの回復。強さは売らず、見た目と時間だけを売ります。</li>
      <li>スキンはそのプレイのあいだ無料で試着できます。瓶も音色も案内役も変わるので、買う前に違いがわかります。</li>
      <li>買い切りにしたのは、週額課金より説明が短く、返金や解約の問い合わせも少なく済むからです。</li></ul>
    </div></details>
    <details><summary>また遊びたくなる仕掛け</summary><div class="in">
      <ul><li><b>最初の1個で連鎖</b>　開始時の星を谷の形に並べ、どこに落としても3〜4連鎖が起きます。</li>
      <li><b>3択の錬成カード</b>　最初の1枚は10秒ほどで届き、毎回ちがう育ち方になります。</li>
      <li><b>あと少し</b>　結果画面に、ベストまでの点差か、次の星までの近さを出します。</li>
      <li><b>星の図鑑</b>　11の星を集めます。はじめて作った星には専用のファンファーレが鳴ります。</li>
      <li><b>今日の星くず</b>　翌日からは、その日の最初のプレイで錬成カードを1枚もらえます。つづけた日数も出ます。</li></ul>
      <p>めやすとして、CrazyGames の上位パズルは翌日継続率6.2%、平均プレイ時間21分です（${link('https://docs.crazygames.com/resources/monetizing-puzzle/', '出典')}）。</p>
      <p id="mine"></p>
    </div></details>
    <details><summary>配信先ごとの注意</summary><div class="in">
      <ul><li><b>Poki と CrazyGames は、どちらか一方。</b>Poki はWebでの独占が条件です。アプリストアでの配信は続けられます（${link('https://developers.poki.com/guide', '出典')}）。</li>
      <li><b>Poki</b>　課金と広告除去のボタンは外す必要があります。リワードのボタンに緑は使えません（${link('https://developers.poki.com/guide/requirements-quality', '出典')}）。</li>
      <li><b>CrazyGames</b>　最初の審査期間は広告が止まり、収益もありません。その間は、広告ボタンを隠すか無料で渡します。課金は招待制です（${link('https://docs.crazygames.com/sdk/in-game-purchases/', '出典')}）。</li>
      <li><b>CrazyGamesの審査で気をつけること</b>　ほかの作品の模倣に見えるものと、英語で遊べないものは通りません（${link('https://docs.crazygames.com/faq/', '出典')}）。このゲームは落として合わせる遊びが有名作と近く、表示も日本語だけです。出す前に、錬成カードの違いをもっと前に出し、「和菓子スイカ」の名前を変え、英語を足します。</li>
      <li><b>LINEミニアプリ</b>　売れるのは消耗型の商品だけです。買い切りのパックは出せないので、回復アイテムの束などに組みかえます（${link('https://developers.line.biz/ja/docs/line-mini-app/in-app-purchase/overview/', '出典')}）。</li>
      <li><b>iPhone / Android</b>　パックをそのまま売れます。広告の同意画面と、年齢に応じた広告の設定が必要です。</li></ul>
    </div></details>
    <details><summary>本番にするとき</summary><div class="in">
      <ul><li>広告は <code>game.js</code> の <code>Ads.rewarded</code> と <code>Ads.interstitial</code> だけを、配信先のSDKに置きかえます。どちらも「最後まで見たか」を返せば動きます。</li>
      <li>購入は <code>Ui</code> の <code>buy</code> に、ストアの購入処理と復元を足します。</li>
      <li>このメモは社内向けです。公開版では、メモを開くボタンを外します。</li>
      <li>SDKはまだ入れていません。審査や売上は未確認です。</li></ul>
    </div></details>`;

  const val = (k) => { const v = parseFloat($('#c_' + k).value); return Number.isFinite(v) && v > 0 ? v : 0; };
  const yen = (v) => (v >= 1e4 && v < 1e8 ? `${(v / 1e4).toLocaleString('ja-JP', { maximumFractionDigits: v >= 1e6 ? 0 : 1 })}万円` : v >= 1e8 ? `${(v / 1e8).toFixed(2)}億円` : `${Math.round(v).toLocaleString('ja-JP')}円`);
  const calc = () => {
    const dau = val('dau'), cut = val('cut') / 100;
    const part = { rw: (dau * val('rw') / 1000) * val('rwE') * cut * YEN, it: (dau * val('it') / 1000) * val('itE') * cut * YEN, pay: dau * (val('pay') / 100) * PRICE * (val('net') / 100) };
    const day = part.rw + part.it + part.pay, name = { rw: '動画リワード', it: '全画面広告', pay: 'パック' };
    $('#oDay').textContent = yen(day); $('#oMonth').textContent = yen(day * 30); $('#oArpdau').textContent = dau ? `${(day / dau).toFixed(2)}円` : '0円';
    $('#calcBar').innerHTML = Object.keys(part).map((k) => `<i style="background:${COLOR[k]};flex:${day ? part[k] / day : 0} 0 0"></i>`).join('');
    $('#calcKey').innerHTML = Object.keys(part).map((k) => `<span><i style="background:${COLOR[k]}"></i>${name[k]} ${yen(part[k])}/日（${day ? Math.round((part[k] / day) * 100) : 0}%）</span>`).join('');
  };
  const load = (key) => {
    const p = PRESET[key]; for (const k of ['dau', 'rw', 'rwE', 'it', 'itE', 'cut', 'pay', 'net']) $('#c_' + k).value = p[k];
    $('#cNote').innerHTML = p.note; for (const b of body.querySelectorAll('[data-p]')) b.setAttribute('aria-pressed', b.dataset.p === key); calc();
  };
  const open = () => {
    if (!body.firstChild) {
      body.innerHTML = html(); body.addEventListener('input', calc);
      body.addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) load(b.dataset.p); }); load('web');
    }
    const n = D.plays; $('#mine').textContent = n ? `このブラウザでの記録: ${n}プレイ、平均${Math.floor(D.secs / n / 60)}分${Math.round(D.secs / n) % 60}秒、最後まで見た広告デモ ${D.ads}回。` : '1回遊び終えると、このブラウザでの平均プレイ時間がここに出ます。';
    body.scrollTop = 0;
  };
  return { open };
})();

/* ================================ 起動 =================================== */
window.STARLIGHT = { Core, Daily, Game, Ui, Store, View, Art, DEV };
(async () => {
  const load = (f) => document.fonts.load(f, '星コンボ x123');
  try { await Promise.race([Promise.all([load('20px "Mochiy Pop One"'), load('700 20px "Zen Maru Gothic"')]), new Promise((r) => setTimeout(r, 1500))]); } catch (e) { /* 端末の書体で続ける */ }
  Game.boot();
})();
