// ============================================================================
// 深夜ケバブ伝説 〜MIDNIGHT KEBAB LEGEND〜
// High-DPI HTML5 Canvas Renderer:
//   1. Upper Street Window (3 Stall Tiers, Visible Upgrades, Animated Customers,
//      Thief, Viral Livestream Feed, Order Speech Bubbles, Tip Coins & FX)
//   2. Vertical Doner Meat Spit (Spinning Cone(s), Glowing Ceramic Heaters,
//      Electric Slicer, Knife Slash Trail, Shaved Meat Crumbs, Steam)
//   3. Assembly Mat Live Visual (Bread, Layered Meat/Toppings, Sauce Splatters,
//      Cheese Waterfall, Roll & Shiny Foil-Wrap Animation)
// ============================================================================

window.KebabRenderer = (function () {
  const D = window.KEBAB_DATA;

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function syncCanvasSize(canvas) {
    if (!canvas) return { w: 0, h: 0 };
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  // ==========================================================================
  // 1. UPPER STREET WINDOW RENDERER
  // ==========================================================================
  function renderStreet(canvas, state, time) {
    const { ctx, w, h } = syncCanvasSize(canvas);
    if (!ctx || w < 10 || h < 10) return { customerHits: [], thiefHit: null };

    const tier = state.getStallTier();
    const has = (id) => !!state.upgrades[id];
    const compact = w < 560;

    // --- 1A. Night Sky Gradient (shifts subtly from 19:00 twilight -> 03:00 deep midnight) ---
    const progress = Math.min(1, state.shiftElapsed / D.SHIFT_SECONDS);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (tier === 2) {
      skyGrad.addColorStop(0, '#100626');
      skyGrad.addColorStop(0.55, '#250e42');
      skyGrad.addColorStop(1, '#3b1548');
    } else if (tier === 1) {
      skyGrad.addColorStop(0, '#0d0b22');
      skyGrad.addColorStop(0.6, '#1f1436');
      skyGrad.addColorStop(1, '#331c3d');
    } else {
      skyGrad.addColorStop(0, progress < 0.4 ? '#151436' : '#090a1a');
      skyGrad.addColorStop(0.65, '#1d1633');
      skyGrad.addColorStop(1, '#2b1b2d');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Viral / Fever Neon Glow Wash
    if (state.viralTimer > 0) {
      const pulse = 0.14 + Math.sin(time * 8) * 0.06;
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.4, 20, w * 0.5, h * 0.5, w * 0.65);
      vg.addColorStop(0, `rgba(255, 42, 133, ${pulse})`);
      vg.addColorStop(1, 'rgba(0, 240, 255, 0)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    } else if (state.combo >= 4) {
      const pulse = 0.1 + Math.sin(time * 6) * 0.04;
      ctx.fillStyle = `rgba(255, 145, 20, ${pulse})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Twinkling Stars
    ctx.fillStyle = 'rgba(255, 244, 214, 0.55)';
    for (let i = 0; i < 18; i++) {
      const sx = ((i * 197.3) % 1) * w;
      const sy = ((i * 73.1) % 1) * (h * 0.45);
      const tw = 0.4 + 0.6 * Math.sin(time * 2.2 + i * 1.7);
      ctx.globalAlpha = tw * 0.7;
      ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.globalAlpha = 1;

    // --- 1B. Tokyo Midnight Alley Skyline & Buildings ---
    const horizonY = h * 0.78;
    const bCount = compact ? 7 : 13;
    for (let i = 0; i < bCount; i++) {
      const bw = w / bCount + 10;
      const bx = i * (w / bCount) - 5;
      const bh = h * (0.34 + ((i * 37) % 5) * 0.09);
      const by = horizonY - bh;
      ctx.fillStyle = tier === 2 ? '#1a0f33' : '#141229';
      ctx.fillRect(bx, by, bw, bh);

      // Warm apartment/bar windows
      const cols = Math.max(2, Math.floor(bw / 18));
      const rows = Math.max(2, Math.floor(bh / 22));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const seed = (i * 31 + r * 17 + c * 13) % 11;
          if (seed < 4) {
            ctx.fillStyle =
              seed === 0 ? 'rgba(255, 206, 107, 0.45)' :
              seed === 1 ? 'rgba(0, 232, 255, 0.25)' :
              seed === 2 ? 'rgba(255, 78, 156, 0.28)' : 'rgba(255, 160, 70, 0.32)';
            ctx.fillRect(bx + 5 + c * 14, by + 8 + r * 18, 7, 10);
          }
        }
      }
    }

    // Tier 2 Palace Sweeping Sky Spotlights!
    if (tier === 2) {
      for (let s = 0; s < 2; s++) {
        ctx.save();
        const angle = Math.sin(time * 0.9 + s * 2.5) * 0.42;
        const ox = s === 0 ? w * 0.18 : w * 0.82;
        ctx.translate(ox, horizonY);
        ctx.rotate(angle);
        const beam = ctx.createLinearGradient(0, 0, 0, -h * 1.1);
        beam.addColorStop(0, s === 0 ? 'rgba(0,240,255,0.22)' : 'rgba(255,42,133,0.22)');
        beam.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(14, 0);
        ctx.lineTo(52, -h * 1.1);
        ctx.lineTo(-52, -h * 1.1);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Alley Vertical Neon Signs (Background Atmosphere)
    const signs = compact
      ? [{ x: w * 0.06, text: '深夜', color: '#ff3d7f' }, { x: w * 0.92, text: '酒処', color: '#00e5ff' }]
      : [
          { x: w * 0.05, text: '深夜営業', color: '#ff3d7f' },
          { x: w * 0.14, text: '横丁', color: '#ffb703' },
          { x: w * 0.86, text: '居酒屋', color: '#ff5e3a' },
          { x: w * 0.94, text: '東京', color: '#00e5ff' }
        ];
    signs.forEach((sg, idx) => {
      const flick = Math.sin(time * 9 + idx * 4) > -0.88 ? 1 : 0.4;
      ctx.save();
      ctx.globalAlpha = flick * 0.85;
      const sh = sg.text.length * 14 + 10;
      const sy = h * 0.24 + (idx % 2) * 18;
      ctx.fillStyle = 'rgba(12, 8, 26, 0.85)';
      ctx.strokeStyle = sg.color;
      ctx.lineWidth = 1.5;
      roundRect(ctx, sg.x - 10, sy, 20, sh, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = sg.color;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      for (let k = 0; k < sg.text.length; k++) {
        ctx.fillText(sg.text[k], sg.x, sy + 15 + k * 14);
      }
      ctx.restore();
    });

    // Tier 1 & 2 Passing Alley Pedestrians Silhouettes (alive bustling Tokyo street!)
    const walkerCount = tier === 2 ? 6 : tier === 1 ? 3 : 1;
    for (let i = 0; i < walkerCount; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const spd = 22 + (i * 9);
      const wx = ((time * spd * dir + i * 190) % (w + 120) + (w + 120)) % (w + 120) - 60;
      const bob = Math.abs(Math.sin(time * 6 + i * 2)) * 3;
      ctx.fillStyle = 'rgba(10, 7, 22, 0.55)';
      ctx.beginPath();
      ctx.arc(wx, horizonY - 26 - bob, 7, 0, Math.PI * 2);
      ctx.fill();
      roundRect(ctx, wx - 8, horizonY - 19 - bob, 16, 22, 5);
      ctx.fill();
    }

    // Wet Asphalt / Cobble Street Strip
    const roadGrad = ctx.createLinearGradient(0, horizonY - 4, 0, h);
    roadGrad.addColorStop(0, tier === 2 ? '#291544' : '#1b1629');
    roadGrad.addColorStop(1, '#120d1d');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, horizonY - 4, w, h - horizonY + 4);

    // Tier 2 Glowing 2nd-Floor Balcony Rail in background!
    if (tier === 2) {
      ctx.fillStyle = 'rgba(255, 204, 77, 0.14)';
      ctx.fillRect(w * 0.12, h * 0.16, w * 0.76, h * 0.22);
      ctx.strokeStyle = 'rgba(255, 215, 0, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(w * 0.12, h * 0.16, w * 0.76, h * 0.22);
      // Warm palace arch windows
      for (let a = 0; a < 5; a++) {
        const ax = w * 0.19 + a * (w * 0.155);
        ctx.fillStyle = 'rgba(255, 196, 80, 0.26)';
        ctx.beginPath();
        ctx.arc(ax, h * 0.27, 15, Math.PI, 0);
        ctx.lineTo(ax + 15, h * 0.37);
        ctx.lineTo(ax - 15, h * 0.37);
        ctx.closePath();
        ctx.fill();
      }
    }

    // --- 1C. Stall Awning / Roof Frame (Visibly upgrades by Tier!) ---
    const awningH = compact ? 24 : 30;
    if (tier === 0) {
      // Kei-Truck Striped Red/Cream Canopy
      const stripeW = compact ? 22 : 32;
      for (let x = 0; x < w + stripeW; x += stripeW) {
        const idx = Math.floor(x / stripeW);
        ctx.fillStyle = idx % 2 === 0 ? '#b92b27' : '#f4e3c1';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + stripeW, 0);
        ctx.lineTo(x + stripeW - 3, awningH - 5);
        ctx.arc(x + stripeW / 2 - 1.5, awningH - 5, stripeW / 2, 0, Math.PI);
        ctx.closePath();
        ctx.fill();
      }
      // Red Izakaya Cho-chin Lanterns on sides
      [w * 0.05, w * 0.95].forEach((lx) => {
        const sway = Math.sin(time * 2.2 + lx) * 3;
        ctx.save();
        ctx.translate(lx + sway, awningH + 14);
        ctx.shadowColor = '#ff4422';
        ctx.shadowBlur = 12;
        ctx.fillStyle = '#e52b20';
        ctx.beginPath();
        ctx.ellipse(0, 0, 10, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(-5, -15, 10, 3);
        ctx.fillRect(-5, 12, 10, 3);
        ctx.restore();
      });
    } else if (tier === 1) {
      // Shibuya Back-Alley Wooden & Cyan-Trimmed Awning
      const ag = ctx.createLinearGradient(0, 0, 0, awningH);
      ag.addColorStop(0, '#1e293b');
      ag.addColorStop(1, '#334155');
      ctx.fillStyle = ag;
      ctx.fillRect(0, 0, w, awningH);
      ctx.fillStyle = '#00e5ff';
      ctx.fillRect(0, awningH - 3, w, 3);
      // Warm fairy bulbs along canopy edge
      const step = compact ? 30 : 42;
      for (let x = 16; x < w - 10; x += step) {
        const glow = 0.7 + 0.3 * Math.sin(time * 3 + x * 0.05);
        ctx.fillStyle = `rgba(255, 224, 130, ${glow})`;
        ctx.beginPath();
        ctx.arc(x, awningH + 4, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Tier 2: Neon 2F Kebab Palace Golden & Magenta Trim
      const ag = ctx.createLinearGradient(0, 0, w, awningH);
      ag.addColorStop(0, '#2a0845');
      ag.addColorStop(0.5, '#64113f');
      ag.addColorStop(1, '#2a0845');
      ctx.fillStyle = ag;
      ctx.fillRect(0, 0, w, awningH + 2);
      ctx.strokeStyle = '#ffd700';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, awningH + 1);
      ctx.lineTo(w, awningH + 1);
      ctx.stroke();
    }

    // --- 1D. VISIBLE STALL UPGRADES ---
    // Giant Neon Sign Upgrade
    if (has('neon_sign')) {
      const signW = compact ? 156 : 230;
      const signH = compact ? 22 : 26;
      const sx = w * 0.5 - signW / 2;
      const sy = 3;
      const flick = Math.sin(time * 7) > -0.92 ? 1 : 0.65;
      ctx.save();
      ctx.globalAlpha = flick;
      ctx.shadowColor = '#ff2a85';
      ctx.shadowBlur = 16;
      ctx.fillStyle = 'rgba(18, 6, 36, 0.92)';
      ctx.strokeStyle = '#ff2a85';
      ctx.lineWidth = 2;
      roundRect(ctx, sx, sy, signW, signH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 10;
      ctx.fillStyle = '#fff5cc';
      ctx.font = `900 ${compact ? 11 : 14}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★ 深夜KEBAB LEGEND ★', w * 0.5, sy + signH / 2 + 1);
      ctx.restore();
    }

    // Turkish Mosaic Lamps Upgrade
    if (has('turkish_lamps')) {
      const lampXs = [w * 0.14, w * 0.34, w * 0.66, w * 0.86];
      const lampCols = ['#ff595e', '#ffca3a', '#1982c4', '#c77dff'];
      lampXs.forEach((lx, i) => {
        const sway = Math.sin(time * 2 + i * 1.4) * 4;
        ctx.save();
        ctx.strokeStyle = '#d4af37';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(lx, awningH);
        ctx.lineTo(lx + sway, awningH + 18);
        ctx.stroke();
        ctx.shadowColor = lampCols[i];
        ctx.shadowBlur = 16;
        ctx.fillStyle = lampCols[i];
        ctx.beginPath();
        ctx.arc(lx + sway, awningH + 25, compact ? 7 : 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.beginPath();
        ctx.arc(lx + sway - 2, awningH + 23, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    // Security Camera & Robo-Dog Badge Upgrade
    if (has('security_cam')) {
      const cx = w - 26;
      const cy = awningH + 12;
      ctx.save();
      ctx.fillStyle = '#334155';
      roundRect(ctx, cx - 12, cy - 6, 20, 12, 3);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx - 12, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      // Blinking red rec LED
      if (Math.sin(time * 6) > 0) {
        ctx.fillStyle = '#ff2e2e';
        ctx.shadowColor = '#ff2e2e';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(cx + 2, cy - 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Part-time Staff NPCs (Visible behind/beside counter!)
    if (has('staff_hasan')) {
      drawStaffHelper(ctx, compact ? 22 : 44, h - 22, time, 'hasan', compact);
    }
    if (has('staff_mina')) {
      drawStaffHelper(ctx, w - (compact ? 22 : 44), h - 22, time, 'mina', compact);
    }

    // --- 1E. ANIMATED CUSTOMERS (3 Slots) ---
    const customerHits = [];
    const slotCount = 3;
    const marginX = compact ? 6 : Math.min(w * 0.1, 110);
    const usableW = w - marginX * 2;
    const slotW = usableW / slotCount;
    const counterY = h - (compact ? 18 : 22);

    state.customers.forEach((cust, idx) => {
      if (!cust) return;
      const centerX = marginX + slotW * (idx + 0.5) + (cust.slideOffset || 0);
      const hitBox = drawCustomerAndBubble(ctx, cust, centerX, counterY, slotW, h, time, compact, state);
      customerHits.push({ idx, cust, rect: hitBox });
    });

    // --- 1F. SNEAKY THIEF (食い逃げ泥棒) ---
    let thiefHit = null;
    if (state.thief && state.thief.active) {
      thiefHit = drawThief(ctx, state.thief, w, counterY, time, compact, has('security_cam'));
    }

    // --- 1G. Foreground Counter Ledge + Brass Tip Jar + Secret Spice Rack ---
    const ledgeGrad = ctx.createLinearGradient(0, counterY, 0, h);
    ledgeGrad.addColorStop(0, tier === 2 ? '#5c3c1e' : '#3d2c28');
    ledgeGrad.addColorStop(0.25, tier === 2 ? '#c49a38' : '#7b5438');
    ledgeGrad.addColorStop(1, '#231918');
    ctx.fillStyle = ledgeGrad;
    ctx.fillRect(0, counterY, w, h - counterY);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(0, counterY, w, 2);

    // Brass Tip Jar on counter right-ish
    const jarX = w - (compact ? 30 : 68);
    const jarY = counterY - 12;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 224, 130, 0.25)';
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 1.5;
    roundRect(ctx, jarX - 11, jarY - 10, 22, 22, 5);
    ctx.fill();
    ctx.stroke();
    // Coins inside jar
    ctx.fillStyle = '#fbbf24';
    for (let c = 0; c < 4; c++) {
      ctx.beginPath();
      ctx.ellipse(jarX - 4 + (c % 3) * 4, jarY + 7 - Math.floor(c / 2) * 4, 4, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff5cc';
    ctx.font = 'bold 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TIP', jarX, jarY - 1);
    ctx.restore();

    // Secret Spice Rack on counter left-ish
    if (has('secret_spice')) {
      const rx = compact ? 22 : 66;
      const ry = counterY - 10;
      const cols = ['#ff595e', '#ffca3a', '#8ac926'];
      cols.forEach((col, i) => {
        ctx.fillStyle = col;
        roundRect(ctx, rx - 14 + i * 10, ry - 4, 8, 13, 2);
        ctx.fill();
        ctx.fillStyle = '#d4af37';
        ctx.fillRect(rx - 14 + i * 10, ry - 7, 8, 3);
      });
    }

    // --- 1H. Viral Livestream Chat Overlay (Right Edge during Viral Rush!) ---
    if (state.viralTimer > 0 && state.viralFeed.length > 0) {
      ctx.save();
      state.viralFeed.forEach((item) => {
        const alpha = Math.min(1, item.life / 0.8) * Math.min(1, (3.2 - item.life) * 3);
        ctx.globalAlpha = Math.max(0, alpha);
        const fx = w - (compact ? 132 : 185);
        const fy = item.y;
        ctx.fillStyle = 'rgba(20, 8, 36, 0.78)';
        ctx.strokeStyle = '#ff2a85';
        ctx.lineWidth = 1;
        roundRect(ctx, fx, fy - 12, compact ? 124 : 174, 20, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${compact ? 9 : 11}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.fillText(item.text, fx + 8, fy + 2);
      });
      ctx.restore();
    }

    // --- 1I. Floating Coins, Particles, Score Popups ---
    state.streetParticles.forEach((p) => {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      if (p.kind === 'coin') {
        const spin = Math.cos(time * 14 + p.seed);
        ctx.fillStyle = '#ffd700';
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, Math.max(2, Math.abs(spin) * 7), 7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'text') {
        ctx.font = `900 ${p.size || 15}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(15, 8, 28, 0.92)';
        ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color || '#ffd700';
        ctx.fillText(p.text, p.x, p.y);
      } else if (p.kind === 'star') {
        ctx.fillStyle = p.color || '#ffd700';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size || 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'bonk') {
        // Comic starburst
        ctx.translate(p.x, p.y);
        ctx.fillStyle = '#ffef3d';
        ctx.strokeStyle = '#ff2a2a';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let k = 0; k < 12; k++) {
          const ang = (k / 12) * Math.PI * 2;
          const rad = k % 2 === 0 ? 32 : 16;
          const px = Math.cos(ang) * rad;
          const py = Math.sin(ang) * rad;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#d90429';
        ctx.font = '900 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('ドゴォッ!', 0, 0);
      }
      ctx.restore();
    });

    return { customerHits, thiefHit };
  }

  function drawStaffHelper(ctx, x, y, time, who, compact) {
    const bob = Math.sin(time * 4 + (who === 'hasan' ? 0 : 2)) * 2.5;
    const sc = compact ? 0.72 : 0.92;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(sc, sc);
    // Body
    ctx.fillStyle = who === 'hasan' ? '#991b1b' : '#db2777';
    roundRect(ctx, -16, -24, 32, 30, 10);
    ctx.fill();
    // Apron
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-10, -18, 20, 22);
    // Head
    ctx.fillStyle = who === 'hasan' ? '#e5b28a' : '#fce0cc';
    ctx.beginPath();
    ctx.arc(0, -34, 13, 0, Math.PI * 2);
    ctx.fill();
    if (who === 'hasan') {
      // Red Fez hat + cheerful mustache
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(-9, -52, 18, 10);
      ctx.fillStyle = '#ffd700';
      ctx.fillRect(6, -50, 3, 9);
      ctx.fillStyle = '#291d18';
      ctx.beginPath();
      ctx.ellipse(-4, -30, 5, 2.2, -0.2, 0, Math.PI * 2);
      ctx.ellipse(4, -30, 5, 2.2, 0.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Mina's bob hair + cyan visor
      ctx.fillStyle = '#1e1b4b';
      ctx.beginPath();
      ctx.arc(0, -37, 14, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(-12, -43, 24, 4);
    }
    // Eyes
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(-4.5, -35, 1.8, 0, Math.PI * 2);
    ctx.arc(4.5, -35, 1.8, 0, Math.PI * 2);
    ctx.fill();
    // Tag
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    roundRect(ctx, -20, -4, 40, 12, 4);
    ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(who === 'hasan' ? 'ハサン' : 'ミナ', 0, 5);
    ctx.restore();
  }

  function drawCustomerAndBubble(ctx, cust, cx, counterY, slotW, canvasH, time, compact, state) {
    const t = cust.archetype;
    const patRatio = Math.max(0, Math.min(1, cust.patience / cust.maxPatience));
    const isAngry = patRatio < 0.3 && cust.mood === 'waiting';
    const shake = isAngry ? Math.sin(time * 28) * 2.2 : 0;
    const bounce = cust.mood === 'happy'
      ? Math.abs(Math.sin(time * 12)) * 9
      : Math.sin(time * 3.2 + cust.seed) * 2.5;

    const sc = compact ? 0.78 : Math.min(1.05, canvasH / 265);
    const charX = cx + shake;
    const charY = counterY - bounce;

    // Highlight glow if player is hovering/holding a matching ready item!
    const isTargetGlow = state.canQuickServeCustomer(cust);
    if (isTargetGlow) {
      ctx.save();
      const gPulse = 0.25 + 0.15 * Math.sin(time * 8);
      ctx.fillStyle = `rgba(56, 255, 148, ${gPulse})`;
      ctx.beginPath();
      ctx.ellipse(charX, counterY - 38 * sc, 42 * sc, 48 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // --- Draw Expressive Character ---
    ctx.save();
    ctx.translate(charX, charY);
    ctx.scale(sc, sc);

    // VIP Golden Aura Halo
    if (t.isVip) {
      const aura = ctx.createRadialGradient(0, -52, 8, 0, -52, 56);
      aura.addColorStop(0, 'rgba(255, 215, 0, 0.5)');
      aura.addColorStop(1, 'rgba(255, 215, 0, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -52, 56, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shoulders / Torso
    const shoulderW = t.style === 'macho' ? 38 : 28;
    ctx.fillStyle = t.outfitColor;
    roundRect(ctx, -shoulderW, -42, shoulderW * 2, 46, 16);
    ctx.fill();

    // Outfit Details
    if (t.style === 'salaryman') {
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(-9, -42); ctx.lineTo(9, -42); ctx.lineTo(0, -22); ctx.closePath();
      ctx.fill();
      // Loosened red tie
      ctx.fillStyle = t.accentColor;
      ctx.beginPath();
      ctx.moveTo(-3, -36); ctx.lineTo(3, -36); ctx.lineTo(5, -14); ctx.lineTo(0, -9); ctx.lineTo(-5, -14); ctx.closePath();
      ctx.fill();
    } else if (t.style === 'macho') {
      // Tank top straps & muscular neck
      ctx.fillStyle = t.skinColor;
      ctx.beginPath();
      ctx.arc(0, -40, 14, 0, Math.PI);
      ctx.fill();
      ctx.fillStyle = t.accentColor;
      ctx.font = '900 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('GOLD', 0, -14);
    } else if (t.style === 'student') {
      // Around-neck headphones
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, -42, 14, 0.2, Math.PI - 0.2);
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.fillRect(-17, -40, 6, 10);
      ctx.fillRect(11, -40, 6, 10);
    } else if (t.style === 'gyaru') {
      // Choker & neon heart
      ctx.fillStyle = '#111';
      ctx.fillRect(-10, -45, 20, 4);
      ctx.fillStyle = t.accentColor;
      ctx.beginPath();
      ctx.arc(0, -43, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (t.style === 'vip') {
      // Fur-trim luxury lapel + glowing ring-light smartphone!
      ctx.fillStyle = '#ffd700';
      ctx.beginPath();
      ctx.moveTo(-14, -42); ctx.lineTo(-4, -22); ctx.lineTo(-18, -20); ctx.closePath();
      ctx.moveTo(14, -42); ctx.lineTo(4, -22); ctx.lineTo(18, -20); ctx.closePath();
      ctx.fill();
      // Held Smartphone + Ring Light
      ctx.save();
      ctx.translate(31, -44 + Math.sin(time * 5) * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.shadowColor = '#00f0ff';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#111827';
      roundRect(ctx, -4, -6, 8, 12, 2);
      ctx.fill();
      ctx.fillStyle = '#ff2a85';
      ctx.beginPath();
      ctx.arc(0, -3, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Neck & Head
    ctx.fillStyle = t.skinColor;
    ctx.fillRect(-6, -50, 12, 10);
    ctx.beginPath();
    ctx.arc(0, -64, 21, 0, Math.PI * 2);
    ctx.fill();

    // Hair & Hats
    ctx.fillStyle = t.hairColor;
    if (t.style === 'gyaru') {
      // Voluminous blonde twin side-locks
      ctx.beginPath();
      ctx.arc(0, -69, 22, Math.PI * 0.9, Math.PI * 2.1);
      ctx.fill();
      roundRect(ctx, -24, -66, 9, 26, 4);
      roundRect(ctx, 15, -66, 9, 26, 4);
      ctx.fill();
      // Neon clip
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(8, -78, 9, 4);
    } else if (t.style === 'student') {
      // Cozy knit beanie
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(0, -72, 21, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f4a261';
      roundRect(ctx, -22, -75, 44, 7, 3);
      ctx.fill();
    } else if (t.style === 'spicy') {
      // Fiery headband
      ctx.beginPath();
      ctx.arc(0, -69, 21, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff2e2e';
      ctx.fillRect(-21, -76, 42, 7);
      // Bandana tails
      ctx.beginPath();
      ctx.moveTo(20, -73); ctx.lineTo(31, -67); ctx.lineTo(28, -61); ctx.lineTo(19, -69);
      ctx.fill();
    } else if (t.style === 'macho') {
      // Spiky hair
      ctx.beginPath();
      ctx.moveTo(-19, -74);
      ctx.lineTo(-14, -90); ctx.lineTo(-5, -81);
      ctx.lineTo(0, -93); ctx.lineTo(6, -81);
      ctx.lineTo(14, -89); ctx.lineTo(19, -74);
      ctx.closePath();
      ctx.fill();
    } else if (t.style === 'vip') {
      // Stylish lavender wave hair + crown sparkle
      ctx.beginPath();
      ctx.arc(0, -68, 22, Math.PI * 0.85, Math.PI * 2.15);
      ctx.fill();
      ctx.fillStyle = '#ffd700';
      ctx.beginPath();
      ctx.moveTo(-9, -86); ctx.lineTo(-5, -96); ctx.lineTo(0, -89); ctx.lineTo(5, -96); ctx.lineTo(9, -86);
      ctx.closePath();
      ctx.fill();
    } else {
      // Salaryman side-part hair
      ctx.beginPath();
      ctx.arc(0, -70, 21, Math.PI * 0.95, Math.PI * 2.05);
      ctx.fill();
    }

    // Eyes & Expressions
    const blinking = ((time * 1.1 + cust.seed) % 4.2) > 4.05;
    if (cust.mood === 'happy') {
      // Ecstatic sparkling star/happy-arc eyes + rosy cheeks!
      ctx.fillStyle = 'rgba(255, 105, 140, 0.5)';
      ctx.beginPath();
      ctx.arc(-11, -58, 4.5, 0, Math.PI * 2);
      ctx.arc(11, -58, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1f1624';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(-7.5, -63, 4.5, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(7.5, -63, 4.5, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      // Big open joyful mouth
      ctx.fillStyle = '#d90429';
      ctx.beginPath();
      ctx.arc(0, -54, 6.5, 0, Math.PI);
      ctx.fill();
    } else if (cust.mood === 'angry') {
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-12, -69); ctx.lineTo(-4, -65);
      ctx.moveTo(12, -69); ctx.lineTo(4, -65);
      ctx.stroke();
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.arc(-7.5, -62, 2.5, 0, Math.PI * 2);
      ctx.arc(7.5, -62, 2.5, 0, Math.PI * 2);
      ctx.fill();
      // Angry zigzag mouth
      ctx.beginPath();
      ctx.arc(0, -51, 5.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      // Normal or Impatient
      if (t.style === 'spicy') {
        // Cool dark shades
        ctx.fillStyle = '#111827';
        roundRect(ctx, -16, -68, 13, 8, 2);
        roundRect(ctx, 3, -68, 13, 8, 2);
        ctx.fill();
        ctx.fillRect(-3, -65, 6, 2);
      } else {
        if (blinking) {
          ctx.strokeStyle = '#1f1624';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-11, -63); ctx.lineTo(-4, -63);
          ctx.moveTo(4, -63); ctx.lineTo(11, -63);
          ctx.stroke();
        } else {
          ctx.fillStyle = '#1f1624';
          ctx.beginPath();
          ctx.arc(-7.5, -63, 2.8, 0, Math.PI * 2);
          ctx.arc(7.5, -63, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.beginPath();
          ctx.arc(-6.5, -64.2, 1.0, 0, Math.PI * 2);
          ctx.arc(8.5, -64.2, 1.0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (t.style === 'salaryman') {
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-13, -67, 11, 8);
          ctx.strokeRect(2, -67, 11, 8);
          ctx.beginPath(); ctx.moveTo(-2, -63); ctx.lineTo(2, -63); ctx.stroke();
        }
      }

      if (isAngry) {
        // Furrowed brows + animated blue sweat drop
        ctx.strokeStyle = '#1f1624';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-12, -70); ctx.lineTo(-4, -67);
        ctx.moveTo(12, -70); ctx.lineTo(4, -67);
        ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(16, -72);
        ctx.quadraticCurveTo(21, -63, 16, -61);
        ctx.quadraticCurveTo(11, -63, 16, -72);
        ctx.fill();
        // Tense mouth
        ctx.beginPath();
        ctx.moveTo(-5, -53); ctx.lineTo(5, -53);
        ctx.stroke();
      } else {
        // Eager smile
        ctx.strokeStyle = '#5c2d1f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, -56, 5, 0.15, Math.PI - 0.15);
        ctx.stroke();
      }
    }

    // Name Tag pill at base of character
    ctx.fillStyle = t.isVip ? 'rgba(130, 88, 0, 0.92)' : 'rgba(15, 12, 28, 0.82)';
    const tagW = t.isVip ? 74 : 66;
    roundRect(ctx, -tagW / 2, -14, tagW, 14, 5);
    ctx.fill();
    ctx.fillStyle = t.isVip ? '#fff3a1' : '#e2e8f0';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t.isVip ? '★VIP配信者' : t.name, 0, -4);

    ctx.restore();

    // --- Draw Crisp Visual Order Speech Bubble Above Character ---
    const bubbleW = Math.min(slotW - 6, compact ? 124 : 210);
    const hasSide = cust.order.sides && cust.order.sides.length > 0;
    const bubbleH = compact ? (hasSide ? 72 : 55) : (hasSide ? 82 : 62);
    const bx = Math.max(4, Math.min(ctx.canvas.width / Math.min(window.devicePixelRatio || 1, 2) - bubbleW - 4, cx - bubbleW / 2));
    const headTopY = charY - (t.isVip ? 99 : 92) * sc;
    const by = Math.max(compact ? 24 : 30, headTopY - bubbleH - 9);

    if (cust.reactionText) {
      // Reaction speech bubble after serving/leaving
      ctx.save();
      ctx.fillStyle = cust.mood === 'happy' ? '#fffbeb' : (cust.mood === 'angry' ? '#fee2e2' : '#f1f5f9');
      ctx.strokeStyle = cust.mood === 'happy' ? '#f59e0b' : (cust.mood === 'angry' ? '#ef4444' : '#64748b');
      ctx.lineWidth = 2.5;
      roundRect(ctx, bx, by + 12, bubbleW, 42, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1e1b2e';
      ctx.font = `900 ${compact ? 10 : 12}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cust.reactionText.slice(0, compact ? 11 : 17), bx + bubbleW / 2, by + 33);
      ctx.restore();
    } else if (cust.mood === 'waiting') {
      ctx.save();
      // Shadow + Bubble Card
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = t.isVip ? '#fffbeb' : '#ffffff';
      ctx.strokeStyle = isTargetGlow ? '#10b981' : (t.isVip ? '#f59e0b' : (isAngry ? '#ef4444' : '#334155'));
      ctx.lineWidth = isTargetGlow || t.isVip ? 3 : 2;
      roundRect(ctx, bx, by, bubbleW, bubbleH, 10);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Speech pointer triangle
      ctx.fillStyle = t.isVip ? '#fffbeb' : '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - 7, by + bubbleH - 1);
      ctx.lineTo(cx + 7, by + bubbleH - 1);
      ctx.lineTo(cx, by + bubbleH + 8);
      ctx.closePath();
      ctx.fill();

      // Row 1: Main Kebab Order Tokens
      const k = cust.order.kebab;
      const kebabDone = cust.order.kebabServed;
      let ox = bx + 6;
      const row1Y = by + (compact ? 17 : 20);

      // Build compact visual token list for Kebab
      const tokens = [];
      tokens.push({ icon: k.bread === 'pita' ? '🫓' : '🌯', label: k.bread === 'pita' ? 'ピタ' : 'ラップ', bg: '#fef3c7' });
      tokens.push({ icon: '🥩', label: k.meat >= 2 ? '×2' : '', bg: k.meat >= 2 ? '#fed7aa' : '#ffedd5', bold: k.meat >= 2 });
      k.toppings.forEach((tid) => {
        const td = D.TOPPINGS.find((x) => x.id === tid);
        if (td) tokens.push({ icon: td.icon, label: '', bg: '#f1f5f9' });
      });
      if (k.sauce) {
        const sd = D.SAUCES.find((x) => x.id === k.sauce);
        if (sd) tokens.push({ icon: sd.icon, label: '', bg: k.sauce === 'chili' ? '#fee2e2' : (k.sauce === 'yogurt' ? '#e0f2fe' : '#fef9c3') });
      }
      if (k.wantGrilled) {
        tokens.push({ icon: '🔥', label: '焼', bg: '#ffedd5' });
      }

      if (kebabDone) {
        ctx.fillStyle = '#dcfce7';
        roundRect(ctx, bx + 6, by + 6, bubbleW - 12, compact ? 24 : 28, 6);
        ctx.fill();
        ctx.fillStyle = '#15803d';
        ctx.font = `900 ${compact ? 11 : 13}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✅ ケバブ提供済み!', bx + bubbleW / 2, by + (compact ? 18 : 20));
      } else {
        const perRow = compact && tokens.length > 5 ? Math.ceil(tokens.length / 2) : tokens.length;
        const rows = Math.ceil(tokens.length / perRow);
        const pillW = Math.min(compact ? 22 : 30, (bubbleW - 12) / Math.max(perRow, 1) - 2);
        const pillH = rows > 1 ? 15 : (compact ? 24 : 28);
        tokens.forEach((tk, ti) => {
          const rIdx = Math.floor(ti / perRow);
          const cIdx = ti % perRow;
          const px = ox + cIdx * (pillW + 2);
          const py = by + 5 + rIdx * (pillH + 2);
          ctx.fillStyle = tk.bg;
          roundRect(ctx, px, py, pillW, pillH, 4);
          ctx.fill();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `${rows > 1 ? 10 : (compact ? 12 : 14)}px sans-serif`;
          ctx.fillStyle = '#111';
          ctx.fillText(tk.icon, px + pillW / 2, py + (tk.label && rows === 1 ? pillH * 0.38 : pillH * 0.54));
          if (tk.label && rows === 1) {
            ctx.font = `900 ${compact ? 7 : 8.5}px sans-serif`;
            ctx.fillStyle = tk.bold ? '#c2410c' : '#475569';
            ctx.fillText(tk.label, px + pillW / 2, py + pillH * 0.8);
          }
        });
      }

      // Row 2: Requested Sides (Fries / Cola / Ayran) OR Bread+Sauce text hint
      const row2Y = by + (compact ? 35 : 40);
      const wrappedTwoRows = compact && tokens.length > 5;
      if (hasSide) {
        let sx = bx + 6;
        cust.order.sides.forEach((sd) => {
          const info = D.SIDES.find((x) => x.id === sd.id);
          const sw = compact ? 52 : 76;
          ctx.fillStyle = sd.served ? '#dcfce7' : '#e0f2fe';
          ctx.strokeStyle = sd.served ? '#22c55e' : '#38bdf8';
          ctx.lineWidth = 1.2;
          roundRect(ctx, sx, row2Y, sw, compact ? 19 : 22, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = sd.served ? '#15803d' : '#0f172a';
          ctx.font = `bold ${compact ? 9.5 : 11}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            sd.served ? `✅${info.icon}` : `${info.icon}${compact ? '' : info.name}`,
            sx + sw / 2,
            row2Y + (compact ? 10 : 11)
          );
          sx += sw + 5;
        });
      } else if (!wrappedTwoRows) {
        // Helpful crisp sub-caption (e.g. "ピタ・肉増し・激辛")
        const sd = D.SAUCES.find((x) => x.id === k.sauce);
        const summary = `${k.bread === 'pita' ? 'ピタ' : 'ラップ'}${k.meat >= 2 ? '・肉増し' : ''}${sd ? '・' + sd.short.slice(0, 4) : ''}`;
        ctx.fillStyle = '#475569';
        ctx.font = `bold ${compact ? 8.5 : 10}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(summary, bx + bubbleW / 2, row2Y + 6);
      }

      // Color-Shifting Patience Gauge Bar at bottom of bubble
      const barX = bx + 7;
      const barY = by + bubbleH - 11;
      const barW = bubbleW - 14;
      const barH = 6;
      ctx.fillStyle = '#e2e8f0';
      roundRect(ctx, barX, barY, barW, barH, 3);
      ctx.fill();
      const patColor = patRatio > 0.55 ? '#10b981' : (patRatio > 0.28 ? '#f59e0b' : '#ef4444');
      ctx.fillStyle = patColor;
      roundRect(ctx, barX, barY, Math.max(4, barW * patRatio), barH, 3);
      ctx.fill();

      ctx.restore();
    }

    // Full clickable/droppable hitbox covering both bubble & character!
    return {
      x: Math.min(bx, cx - slotW * 0.45),
      y: by,
      w: Math.max(bubbleW, slotW * 0.9),
      h: counterY - by + 16
    };
  }

  function drawThief(ctx, thief, w, counterY, time, compact, hasCam) {
    const tx = w * thief.xRatio;
    const ty = counterY - 6 + Math.sin(time * 8) * 3;
    const sc = compact ? 0.85 : 1.0;

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(sc, sc);

    // Pulsing Danger Target Ring
    const pulse = 1 + Math.sin(time * 12) * 0.1;
    ctx.strokeStyle = hasCam ? '#00f0ff' : '#ff2e2e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -34, 34 * pulse, 0, Math.PI * 2);
    ctx.stroke();

    // Sneaky Striped Sweater
    ctx.fillStyle = '#18181b';
    roundRect(ctx, -20, -28, 40, 32, 10);
    ctx.fill();
    ctx.fillStyle = '#e4e4e7';
    ctx.fillRect(-18, -20, 36, 4);
    ctx.fillRect(-18, -10, 36, 4);

    // Head + Domino Mask + Beanie
    ctx.fillStyle = '#f2caa7';
    ctx.beginPath();
    ctx.arc(0, -44, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(0, -49, 17, Math.PI, Math.PI * 2);
    ctx.fill();
    // Eye mask
    roundRect(ctx, -15, -49, 30, 9, 4);
    ctx.fill();
    // Shifty eyes
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(-6, -44.5, 2.6, 0, Math.PI * 2);
    ctx.arc(6, -44.5, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(-5, -44.5, 1.3, 0, Math.PI * 2);
    ctx.arc(7, -44.5, 1.3, 0, Math.PI * 2);
    ctx.fill();
    // Sneaky grin
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -37, 5, 0.1, Math.PI - 0.1);
    ctx.stroke();

    // Urgent "タップで撃退!" Badge
    ctx.fillStyle = '#dc2626';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2;
    roundRect(ctx, -46, -86, 92, 22, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = '900 10.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🚨タップで撃退!', 0, -72);

    // Steal timer bar
    const ratio = Math.max(0, 1 - thief.elapsed / thief.duration);
    ctx.fillStyle = '#111';
    ctx.fillRect(-34, -61, 68, 5);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(-34, -61, 68 * ratio, 5);

    ctx.restore();
    return { x: tx - 48 * sc, y: ty - 92 * sc, w: 96 * sc, h: 102 * sc };
  }

  // ==========================================================================
  // 2. ROTATING VERTICAL DONER MEAT SPIT CANVAS
  // ==========================================================================
  function renderSpit(canvas, state, time) {
    const { ctx, w, h } = syncCanvasSize(canvas);
    if (!ctx || w < 10 || h < 10) return;

    const has = (id) => !!state.upgrades[id];
    const hasDouble = has('double_spit');
    const hasWagyu = has('vip_wagyu');
    const hasElectric = has('electric_slicer');

    // Stainless Steel Backplate
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#2a242c');
    bg.addColorStop(0.5, '#1d1820');
    bg.addColorStop(1, '#141118');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Glowing Infrared Ceramic Burner Strips Behind Spit
    const heatGlow = 0.78 + Math.sin(time * 5) * 0.14;
    const burnerXs = hasDouble ? [w * 0.28, w * 0.72] : [w * 0.5];
    burnerXs.forEach((bx) => {
      const hg = ctx.createRadialGradient(bx, h * 0.42, 6, bx, h * 0.42, w * 0.45);
      hg.addColorStop(0, `rgba(255, 110, 20, ${heatGlow * 0.55})`);
      hg.addColorStop(1, 'rgba(255, 60, 0, 0)');
      ctx.fillStyle = hg;
      ctx.fillRect(0, 0, w, h * 0.85);

      // Ceramic grill tiles
      ctx.fillStyle = `rgba(255, 130, 35, ${heatGlow})`;
      roundRect(ctx, bx - 14, h * 0.14, 28, h * 0.48, 5);
      ctx.fill();
    });

    // Draw 1 or 2 Rotating Vertical Doner Cones!
    const spitConfigs = hasDouble
      ? [
          { x: w * 0.30, gold: hasWagyu, radius: Math.min(w * 0.20, 32) },
          { x: w * 0.70, gold: true, radius: Math.min(w * 0.19, 30) }
        ]
      : [{ x: w * 0.50, gold: hasWagyu, radius: Math.min(w * 0.29, 44) }];

    spitConfigs.forEach((cfg, sIdx) => {
      const topY = h * 0.11;
      const botY = h * 0.67;
      const coneH = botY - topY;
      const rad = cfg.radius;

      // Top & bottom stainless metal skewer rod
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(cfg.x - 3, 2, 6, botY + 12);
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.ellipse(cfg.x, topY, rad * 0.7, 5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotating Stacked Doner Meat Layers!
      const layers = 15;
      const spinPhase = state.spitAngle + sIdx * 1.5;
      for (let i = 0; i < layers; i++) {
        const frac = i / (layers - 1);
        const ly = topY + frac * coneH;
        // Classic inverted-cone taper (wider at top, narrower at bottom)
        const taper = 1.0 - frac * 0.36;
        const wobble = Math.sin(spinPhase * 2 + i * 0.75) * 2.2;
        const rx = rad * taper + wobble * 0.4;
        const ry = Math.max(4.5, coneH / layers * 0.72);

        const meatGrad = ctx.createLinearGradient(cfg.x - rx, ly, cfg.x + rx, ly);
        if (cfg.gold) {
          // Marbled Wagyu / Golden Chicken Roast
          meatGrad.addColorStop(0, '#5a2610');
          meatGrad.addColorStop(0.28, '#c96f28');
          meatGrad.addColorStop(0.55, '#f2ab55');
          meatGrad.addColorStop(0.82, '#9e4418');
          meatGrad.addColorStop(1, '#471b09');
        } else {
          // Juicy Caramelized Beef/Lamb Doner
          meatGrad.addColorStop(0, '#4a1b0c');
          meatGrad.addColorStop(0.3, '#9a3b18');
          meatGrad.addColorStop(0.55, '#d46a2c');
          meatGrad.addColorStop(0.8, '#7a2b10');
          meatGrad.addColorStop(1, '#3b1408');
        }

        ctx.fillStyle = meatGrad;
        ctx.beginPath();
        ctx.ellipse(cfg.x, ly, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp charred rotating highlight bands (gives vivid illusion of spinning!)
        const stripeX = Math.sin(spinPhase + i * 0.55) * (rx * 0.68);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 224, 175, 0.25)' : 'rgba(40, 12, 4, 0.32)';
        ctx.beginPath();
        ctx.ellipse(cfg.x + stripeX, ly, rx * 0.22, ry * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Electric Rotary Slicer Attachment (Visible Upgrade!)
    if (hasElectric) {
      const ex = w * 0.84;
      const ey = h * 0.38 + Math.sin(time * 4.5) * 14;
      ctx.save();
      ctx.translate(ex, ey);
      // Chrome handle
      ctx.fillStyle = '#38bdf8';
      roundRect(ctx, 2, -6, 20, 12, 4);
      ctx.fill();
      // Spinning saw blade
      ctx.rotate(time * 18);
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-9, 0); ctx.lineTo(9, 0);
      ctx.moveTo(0, -9); ctx.lineTo(0, 9);
      ctx.stroke();
      ctx.restore();
    }

    // Stainless Meat Catch Tray at Bottom with Live Mound of Shaved Meat!
    const trayY = h * 0.72;
    const trayH = h * 0.25;
    const trayGrad = ctx.createLinearGradient(0, trayY, 0, h);
    trayGrad.addColorStop(0, '#94a3b8');
    trayGrad.addColorStop(0.2, '#475569');
    trayGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = trayGrad;
    roundRect(ctx, 6, trayY, w - 12, trayH, 8);
    ctx.fill();
    ctx.strokeStyle = has('jumbo_tray') ? '#fbbf24' : '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Shaved Juicy Kebab Meat Pile inside tray!
    const fillRatio = Math.min(1, state.meatTray / state.getMeatTrayCap());
    if (fillRatio > 0) {
      const moundCount = Math.ceil(fillRatio * 22);
      for (let m = 0; m < moundCount; m++) {
        const mx = 18 + ((m * 37) % Math.max(10, w - 36));
        const my = trayY + trayH - 8 - (m / 22) * (trayH * 0.65);
        ctx.fillStyle = m % 2 === 0 ? '#b84a1c' : '#d97736';
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(((m * 1.7) % 1) - 0.5);
        roundRect(ctx, -9, -3, 18, 6, 3);
        ctx.fill();
        ctx.restore();
      }
    }

    // Sizzle Steam & Falling Shaved Meat Particles
    state.spitParticles.forEach((p) => {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      if (p.kind === 'meat') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = '#c95c24';
        roundRect(ctx, -7, -2.5, 14, 5, 2);
        ctx.fill();
      } else if (p.kind === 'steam') {
        ctx.fillStyle = 'rgba(255, 240, 220, 0.35)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'spark') {
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });

    // Gleaming Knife Slash Arc when Slicing!
    if (state.knifeTrail.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < state.knifeTrail.length; i++) {
        const p0 = state.knifeTrail[i - 1];
        const p1 = state.knifeTrail[i];
        ctx.strokeStyle = `rgba(255, 248, 220, ${(i / state.knifeTrail.length) * 0.9})`;
        ctx.lineWidth = (i / state.knifeTrail.length) * 7;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Subtle Guide Prompt when Meat Tray is Low
    if (state.meatTray <= 1) {
      const pulse = 0.65 + 0.35 * Math.sin(time * 7);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = 'rgba(0,0,0,0.72)';
      roundRect(ctx, w * 0.5 - 52, h * 0.04, 104, 20, 10);
      ctx.fill();
      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🔪 こすって肉を削ぐ!', w * 0.5, h * 0.04 + 13);
      ctx.restore();
    }
  }

  // ==========================================================================
  // 3. LIVE ASSEMBLY MAT CANVAS (Layered Kebab + Sauce Splatter + Foil Roll)
  // ==========================================================================
  function renderMat(canvas, state, time) {
    const { ctx, w, h } = syncCanvasSize(canvas);
    if (!ctx || w < 10 || h < 10) return;

    // Warm Wooden/Stainless Prep Board + Wax Butcher Paper
    ctx.fillStyle = '#2d221e';
    ctx.fillRect(0, 0, w, h);

    // Checkered Butcher Wax Paper
    const px = 8, py = 6, pw = w - 16, ph = h - 12;
    ctx.fillStyle = '#faf3e3';
    roundRect(ctx, px, py, pw, ph, 10);
    ctx.fill();

    // Subtle red deli paper grid lines
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, px, py, pw, ph, 10);
    ctx.clip();
    ctx.strokeStyle = 'rgba(220, 68, 55, 0.10)';
    ctx.lineWidth = 1;
    for (let x = px; x < px + pw; x += 16) {
      ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x, py + ph); ctx.stroke();
    }
    for (let y = py; y < py + ph; y += 16) {
      ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(px + pw, y); ctx.stroke();
    }
    ctx.restore();

    const cx = w * 0.5;
    const cy = h * 0.52;
    const cur = state.assembly;

    if (!cur.bread && state.wrapAnim <= 0) {
      // Empty Mat Guide (cleanly wraps on narrow mobile mat!)
      ctx.fillStyle = '#7c6650';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (w < 230) {
        ctx.font = 'bold 10.5px sans-serif';
        ctx.fillText('🫓ピタ / 🌯ラップ', cx, cy - 8);
        ctx.fillText('を選んで調理開始！', cx, cy + 8);
      } else {
        ctx.font = 'bold 12.5px sans-serif';
        ctx.fillText('🫓 ピタ または 🌯 ラップを選んで調理開始！', cx, cy);
      }
      return;
    }

    // Wrap & Foil Roll Animation!
    if (state.wrapAnim > 0) {
      const p = 1 - state.wrapAnim; // 0 -> 1
      ctx.save();
      ctx.translate(cx, cy);
      const rollW = Math.min(w * 0.52, 130);
      const rollH = Math.min(h * 0.55, 44);
      // Shiny silver-gold aluminum foil cylinder
      const fg = ctx.createLinearGradient(-rollW / 2, -rollH / 2, rollW / 2, rollH / 2);
      fg.addColorStop(0, '#cbd5e1');
      fg.addColorStop(0.35, '#f8fafc');
      fg.addColorStop(0.65, '#94a3b8');
      fg.addColorStop(1, '#e2e8f0');
      ctx.scale(0.85 + Math.sin(p * Math.PI) * 0.22, 1);
      ctx.fillStyle = fg;
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 2;
      roundRect(ctx, -rollW / 2, -rollH / 2, rollW, rollH, 16);
      ctx.fill();
      ctx.stroke();

      // Gold band sticker
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(-14, -rollH / 2, 28, rollH);
      ctx.fillStyle = '#fff';
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('包完了!', 0, 0);
      ctx.restore();
      return;
    }

    // Draw Base Flatbread (Pita Pocket vs Lavash Wrap)
    const rx = Math.min(w * 0.40, 118);
    const ry = Math.min(h * 0.42, 54);
    ctx.save();
    ctx.translate(cx, cy);

    if (cur.bread === 'pita') {
      // Golden fluffy Pita semi-pocket circle
      const bg = ctx.createRadialGradient(-10, -8, 6, 0, 0, rx);
      bg.addColorStop(0, '#f7deb0');
      bg.addColorStop(0.75, '#e2b166');
      bg.addColorStop(1, '#c4893b');
      ctx.fillStyle = bg;
      ctx.strokeStyle = '#a46922';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * 0.92, ry * 1.02, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Charred oven bubbles
      ctx.fillStyle = 'rgba(138, 72, 18, 0.28)';
      [[-24, -12, 7], [28, 10, 6], [-12, 18, 5], [16, -16, 6]].forEach(([bx, by, br]) => {
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
      });
    } else {
      // Wide thin Lavash flatbread
      const bg = ctx.createLinearGradient(-rx, -ry, rx, ry);
      bg.addColorStop(0, '#fbf0d9');
      bg.addColorStop(0.5, '#f0d49c');
      bg.addColorStop(1, '#dfb872');
      ctx.fillStyle = bg;
      ctx.strokeStyle = '#c49852';
      ctx.lineWidth = 2;
      roundRect(ctx, -rx, -ry * 0.92, rx * 2, ry * 1.84, 24);
      ctx.fill();
      ctx.stroke();
      // Toasted flatbread spots
      ctx.fillStyle = 'rgba(164, 102, 34, 0.22)';
      [[-34, -8, 8], [32, 14, 7], [0, -18, 6], [-22, 16, 5]].forEach(([bx, by, br]) => {
        ctx.beginPath(); ctx.ellipse(bx, by, br, br * 0.6, 0.3, 0, Math.PI * 2); ctx.fill();
      });
    }

    // Layer 1: Shredded Cabbage
    if (cur.toppings.includes('cabbage')) {
      for (let i = 0; i < 26; i++) {
        ctx.strokeStyle = i % 3 === 0 ? '#22c55e' : (i % 3 === 1 ? '#4ade80' : '#86efac');
        ctx.lineWidth = 3.2;
        const sx = ((i * 31) % (rx * 1.25)) - rx * 0.62;
        const sy = ((i * 23) % (ry * 1.05)) - ry * 0.52;
        ctx.beginPath();
        ctx.moveTo(sx - 11, sy - 3);
        ctx.quadraticCurveTo(sx, sy + 6, sx + 12, sy - 2);
        ctx.stroke();
      }
    }

    // Layer 2: Juicy Shaved Kebab Meat (1x or Double 肉増し!)
    if (cur.meat > 0) {
      const stripCount = cur.meat >= 2 ? 32 : 17;
      for (let i = 0; i < stripCount; i++) {
        const ang = (i * 2.399);
        const rFrac = Math.sqrt((i + 0.5) / stripCount);
        const mx = Math.cos(ang) * rFrac * (rx * 0.58);
        const my = Math.sin(ang) * rFrac * (ry * 0.50);
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate((i * 1.1) % 3.14);
        ctx.fillStyle = i % 3 === 0 ? '#852e10' : (i % 3 === 1 ? '#c75822' : '#e08338');
        roundRect(ctx, -11, -3.5, 22, 7, 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 224, 175, 0.28)';
        ctx.fillRect(-6, -1.8, 10, 1.8);
        ctx.restore();
      }
      if (cur.meat >= 2) {
        // Golden "肉増し×2" stamp
        ctx.fillStyle = 'rgba(180, 45, 0, 0.92)';
        roundRect(ctx, rx - 46, -ry + 2, 48, 17, 6);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.font = '900 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('肉増し×2', rx - 22, -ry + 14);
      }
    }

    // Layer 3: Tomato Slices
    if (cur.toppings.includes('tomato')) {
      [[-24, -6], [6, -12], [24, 5], [-6, 12]].forEach(([tx, ty]) => {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(tx, ty, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.beginPath();
        ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Layer 4: Pickles
    if (cur.toppings.includes('pickles')) {
      [[-18, 9], [16, -8], [-2, -2], [26, -3]].forEach(([px2, py2]) => {
        ctx.fillStyle = '#65a30d';
        ctx.strokeStyle = '#3f6212';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px2, py2, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
    }

    // Layer 5: Inside Fries (Authentic Shawarma style!)
    if (cur.toppings.includes('fries')) {
      for (let f = 0; f < 7; f++) {
        ctx.save();
        ctx.translate(-26 + f * 9, ((f * 7) % 12) - 6);
        ctx.rotate(-0.35 + (f % 3) * 0.25);
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1;
        roundRect(ctx, -3, -12, 6, 24, 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Layer 6: VIP Cheese Waterfall Pour!
    if (cur.toppings.includes('cheese')) {
      ctx.fillStyle = 'rgba(255, 202, 40, 0.88)';
      ctx.beginPath();
      ctx.moveTo(-rx * 0.55, -8);
      ctx.bezierCurveTo(-rx * 0.3, -24, rx * 0.3, -22, rx * 0.55, -4);
      ctx.bezierCurveTo(rx * 0.45, 20, rx * 0.1, 24, -rx * 0.1, 14);
      ctx.bezierCurveTo(-rx * 0.35, 26, -rx * 0.6, 12, -rx * 0.55, -8);
      ctx.fill();
      // Glossy cheddar highlight
      ctx.fillStyle = 'rgba(255, 250, 210, 0.55)';
      ctx.beginPath();
      ctx.ellipse(-8, -8, 16, 4, -0.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Layer 7: VIP Shaved Black Truffle & Wagyu Gold Leaf!
    if (cur.toppings.includes('wagyu')) {
      [[-20, -4], [0, 6], [18, -10], [8, 10], [-10, -14]].forEach(([tx, ty]) => {
        ctx.fillStyle = '#2e1065';
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(tx, ty, 7, 4, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
      // Edible gold leaf sparkles
      ctx.fillStyle = '#fde047';
      [[-12, 2], [12, -4], [2, -10]].forEach(([gx, gy]) => {
        ctx.fillRect(gx, gy, 4, 4);
      });
    }

    // Layer 8: Zigzag Squeezed Sauce Drizzle!
    if (cur.sauce) {
      const sd = D.SAUCES.find((x) => x.id === cur.sauce);
      if (sd) {
        ctx.save();
        ctx.strokeStyle = sd.color;
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = 'rgba(0,0,0,0.22)';
        ctx.shadowBlur = 3;
        ctx.beginPath();
        const zigW = rx * 0.62;
        ctx.moveTo(-zigW, -12);
        ctx.lineTo(-zigW * 0.45, 14);
        ctx.lineTo(0, -14);
        ctx.lineTo(zigW * 0.45, 14);
        ctx.lineTo(zigW, -10);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();

    // Sauce Splatter & Topping Pop Particles on Mat
    state.matParticles.forEach((p) => {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  return {
    renderStreet,
    renderSpit,
    renderMat
  };
})();
