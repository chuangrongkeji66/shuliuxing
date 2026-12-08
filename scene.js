/**
 * scene.js —— 北极夜空场景：银河、密集星空、流动极光、雪山、两个卡通角色
 * 性能策略：天空/银河/雪山预渲染到离屏画布，每帧只画少量闪烁星 + 极光条带(约 3x28 次 drawImage)。
 */
function rng(seed) { // 稳定的伪随机，保证每次进入场景一样
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) { return (r() + r() + r() + r() - 2) / 2; }

const CHARS = {
  boy: {
    name: '北北', skin: '#ffdcb8', hair: '#3a2a22', hat: '#e8473d', hatFold: '#ff7b6e', pom: '#ffffff',
    jacket: '#2f7dd8', jacketDark: '#2562b0', pants: '#2c3a68', boots: '#6b4a2f', scarf: '#ffd24a'
  },
  girl: {
    name: '极极', skin: '#ffe0c4', hair: '#8a4a30', hat: '#ff7fa8', hatFold: '#ffa8c4', pom: '#ffffff',
    jacket: '#7a5cff', jacketDark: '#5f43d9', pants: '#38406e', boots: '#a24b5f', scarf: '#fff1c9'
  }
};

function create(W, H, K, makeCanvas) {
  const R = rng(20261208);
  const peakX = W * 0.5, peakY = H * 0.665, plateau = W * 0.2;
  const charScale = Math.max(0.8, Math.min(1.3, W / 390)) * 1.15;

  function groundY(x) {
    const dx = x - peakX, side = dx < 0 ? 0.25 : 0.3;
    const dd = Math.max(0, Math.abs(dx) - plateau) / W;
    return peakY + H * 0.34 * (1 - Math.exp(-Math.pow(dd / side, 1.5)));
  }

  function layer() {
    const c = makeCanvas(); c.width = Math.round(W * K); c.height = Math.round(H * K);
    const x = c.getContext('2d'); x.scale(K, K); return { c, x };
  }

  // ---------------- 天空 + 银河 + 密集静态星 ----------------
  const sky = layer();
  (function () {
    const x = sky.x;
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#01030c'); g.addColorStop(0.35, '#061230'); g.addColorStop(0.58, '#0d2a4c');
    g.addColorStop(0.72, '#1d5266'); g.addColorStop(0.82, '#3a8394'); g.addColorStop(1, '#10304a');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // 银河：斜向光带
    x.save(); x.translate(W * 0.55, H * 0.32); x.rotate(-0.62);
    const L = Math.hypot(W, H) * 0.8;
    [[H * 0.22, 0.10], [H * 0.12, 0.13], [H * 0.05, 0.16]].forEach(([wd, a]) => {
      const mg = x.createLinearGradient(0, -wd, 0, wd);
      mg.addColorStop(0, 'rgba(170,190,255,0)'); mg.addColorStop(0.5, 'rgba(200,215,255,' + a + ')'); mg.addColorStop(1, 'rgba(170,190,255,0)');
      x.fillStyle = mg; x.fillRect(-L / 2, -wd, L, wd * 2);
    });
    // 银河尘埃(暗带)
    x.strokeStyle = 'rgba(2,6,20,0.1)'; x.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      x.lineWidth = 2 + R() * 6; x.beginPath();
      const sx = (R() - 0.5) * L * 0.8; x.moveTo(sx, (R() - 0.5) * 20); x.lineTo(sx + 40 + R() * 80, (R() - 0.5) * 30); x.stroke();
    }
    // 银河中的密集小星
    for (let i = 0; i < 700; i++) {
      const px = (R() - 0.5) * L, py = gauss(R) * H * 0.2;
      x.fillStyle = 'rgba(' + (200 + R() * 55 | 0) + ',' + (210 + R() * 45 | 0) + ',255,' + (0.15 + R() * 0.5) + ')';
      const s = R() < 0.06 ? 1.4 : 0.8; x.fillRect(px, py, s, s);
    }
    x.restore();
    // 全天空的静态星（越靠上越密）
    for (let i = 0; i < 380; i++) {
      const px = R() * W, py = Math.pow(R(), 1.35) * H * 0.78;
      const big = R() < 0.07, s = big ? 1.6 : (R() < 0.3 ? 1.1 : 0.7);
      const warm = R() < 0.2;
      x.fillStyle = warm ? 'rgba(255,236,200,' + (0.4 + R() * 0.5) + ')' : 'rgba(210,225,255,' + (0.4 + R() * 0.5) + ')';
      x.fillRect(px, py, s, s);
    }
  })();

  // 会闪烁的动态星
  const twinkle = [];
  for (let i = 0; i < 70; i++) {
    twinkle.push({
      x: R() * W, y: Math.pow(R(), 1.3) * H * 0.7, r: 0.7 + R() * 1.3,
      p: R() * 6.28, sp: 0.8 + R() * 2.2, cross: R() < 0.18, warm: R() < 0.25
    });
  }

  // ---------------- 极光精灵（小图，按条带拉伸绘制） ----------------
  function auroraSprite(rgb) {
    const c = makeCanvas(); c.width = 8; c.height = 128;
    const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(' + rgb + ',0)'); g.addColorStop(0.35, 'rgba(' + rgb + ',0.16)');
    g.addColorStop(0.78, 'rgba(' + rgb + ',0.7)'); g.addColorStop(0.93, 'rgba(255,255,255,0.28)'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
    x.fillStyle = g; x.fillRect(0, 0, 8, 128); return c;
  }
  const bands = [
    { spr: auroraSprite('60,255,170'), y: 0.2, h: 0.28, k: 0.011, sp: 0.22, ph: 0 },
    { spr: auroraSprite('50,220,225'), y: 0.27, h: 0.24, k: 0.014, sp: -0.17, ph: 2 },
    { spr: auroraSprite('170,110,255'), y: 0.15, h: 0.22, k: 0.009, sp: 0.13, ph: 4 }
  ];
  const strip = W < 330 ? 9 : 7;

  function drawSky(ctx, t) {
    ctx.drawImage(sky.c, 0, 0, W, H);
    // 闪烁星
    for (let i = 0; i < twinkle.length; i++) {
      const s = twinkle[i], a = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * s.sp + s.p));
      ctx.globalAlpha = a; ctx.fillStyle = s.warm ? '#ffeccc' : '#e6efff';
      if (s.cross) {
        const l = s.r * 3.2 * a;
        ctx.fillRect(s.x - l, s.y - 0.4, l * 2, 0.8); ctx.fillRect(s.x - 0.4, s.y - l, 0.8, l * 2);
      }
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * (0.7 + 0.3 * a), 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // 极光：先画到 1/3 分辨率的离屏画布（每列 1px），再平滑放大 → 没有竖条纹
  const AS = 3, AH = H * 0.66, aur = makeCanvas(); aur.width = Math.ceil(W / AS); aur.height = Math.ceil(AH / AS);
  const ax = aur.getContext('2d');
  function drawAurora(ctx, t) {
    ax.globalCompositeOperation = 'source-over'; ax.globalAlpha = 1; ax.clearRect(0, 0, aur.width, aur.height);
    ax.globalCompositeOperation = 'lighter';
    for (let b = 0; b < bands.length; b++) {
      const B = bands[b];
      for (let i = 0; i < aur.width; i++) {
        const x = i * AS;
        const w1 = Math.sin(x * B.k + t * B.sp + B.ph), w2 = Math.sin(x * 0.0043 + t * 0.11 + B.ph * 1.7);
        const yb = H * (B.y + 0.1) + w1 * H * 0.035 + w2 * H * 0.045;
        const hh = H * B.h * (0.62 + 0.38 * Math.sin(x * 0.019 - t * 0.35 + B.ph));
        const al = 0.34 + 0.3 * Math.sin(x * 0.0125 + t * 0.27 + B.ph * 1.3) + 0.12 * w2;
        if (al < 0.05) continue;
        ax.globalAlpha = Math.min(0.55, al * 0.55);
        ax.drawImage(B.spr, 0, 0, 8, 128, i - 0.5, (yb - hh) / AS, 2, hh / AS);
      }
    }
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.imageSmoothingEnabled = true; ctx.drawImage(aur, 0, 0, W, AH); ctx.restore(); ctx.globalAlpha = 1;
  }

  // ---------------- 雪山 ----------------
  const mtn = { c: null };
  (false) && (function () {
    const x = mtn.x, M = rng(77);
    function range(baseY, amp, step, c1, c2, capK, capCol) {
      const pts = []; let up = true;
      for (let px = -step; px <= W + step * 1.5; px += step * (0.7 + M() * 0.6)) {
        pts.push([px, up ? baseY - amp * (0.55 + M() * 0.45) : baseY - amp * M() * 0.25]); up = !up;
      }
      const g = x.createLinearGradient(0, baseY - amp, 0, H);
      g.addColorStop(0, c1); g.addColorStop(1, c2);
      x.fillStyle = g; x.beginPath(); x.moveTo(pts[0][0], H);
      pts.forEach(p => x.lineTo(p[0], p[1])); x.lineTo(pts[pts.length - 1][0], H); x.closePath(); x.fill();
      // 雪冠
      x.fillStyle = capCol;
      for (let i = 1; i < pts.length - 1; i++) {
        const P = pts[i], A = pts[i - 1], B = pts[i + 1];
        if (!(P[1] < A[1] && P[1] < B[1])) continue;
        const lerp = (u, v, k) => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k];
        const L = lerp(P, A, capK), Rr = lerp(P, B, capK);
        x.beginPath(); x.moveTo(P[0], P[1]); x.lineTo(Rr[0], Rr[1]);
        x.lineTo(Rr[0] - (Rr[0] - L[0]) * 0.22, Rr[1] - 4 + (Rr[1] - P[1]) * 0.12);
        x.lineTo(P[0] + (Rr[0] - L[0]) * 0.12, P[1] + (Rr[1] - P[1]) * 0.55);
        x.lineTo(P[0] - (Rr[0] - L[0]) * 0.12, P[1] + (L[1] - P[1]) * 0.6);
        x.lineTo(L[0] + (Rr[0] - L[0]) * 0.2, L[1] - 3 + (L[1] - P[1]) * 0.1);
        x.lineTo(L[0], L[1]); x.closePath(); x.fill();
      }
      // 山脊边缘冷光
      x.strokeStyle = 'rgba(190,225,255,0.35)'; x.lineWidth = 1; x.beginPath();
      pts.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.stroke();
    }
    range(H * 0.70, H * 0.12, W * 0.2, '#35588a', '#1b3358', 0.38, 'rgba(235,246,255,0.92)');
    range(H * 0.76, H * 0.10, W * 0.17, '#2a4772', '#14284a', 0.34, 'rgba(225,240,255,0.95)');

    // 前景主峰：整座雪山
    const g = x.createLinearGradient(0, peakY, 0, H);
    g.addColorStop(0, '#f4faff'); g.addColorStop(0.18, '#d8e9f8'); g.addColorStop(0.55, '#8fb0d6'); g.addColorStop(1, '#3c5f93');
    x.fillStyle = g; x.beginPath(); x.moveTo(-5, H);
    for (let px = -5; px <= W + 5; px += 4) x.lineTo(px, groundY(px));
    x.lineTo(W + 5, H); x.closePath(); x.fill();
    // 背光面阴影
    x.save(); x.clip();
    const sh = x.createLinearGradient(peakX, 0, W, 0);
    sh.addColorStop(0, 'rgba(40,80,140,0)'); sh.addColorStop(1, 'rgba(30,60,120,0.5)');
    x.fillStyle = sh; x.fillRect(peakX, peakY - 5, W, H);
    // 岩石/冰裂纹
    x.fillStyle = 'rgba(40,75,125,0.28)';
    [[0.3, 0.80, 0.07], [0.67, 0.78, 0.08], [0.83, 0.87, 0.07], [0.15, 0.91, 0.09], [0.52, 0.9, 0.08]].forEach(([fx, fy, s]) => {
      const cx = W * fx, cy = H * fy, w = W * s;
      x.beginPath(); x.moveTo(cx - w, cy + w * 0.5); x.lineTo(cx - w * 0.1, cy - w * 0.9); x.lineTo(cx + w, cy + w * 0.5); x.closePath(); x.fill();
    });
    // 积雪闪点
    for (let i = 0; i < 90; i++) {
      const px = M() * W, py = groundY(px) + 4 + M() * H * 0.28;
      x.fillStyle = 'rgba(255,255,255,' + (0.3 + M() * 0.5) + ')'; x.fillRect(px, py, 1.2, 1.2);
    }
    x.restore();
    // 山顶高光描边
    x.strokeStyle = 'rgba(255,255,255,0.75)'; x.lineWidth = 1.5; x.beginPath();
    for (let px = -5; px <= W + 5; px += 4) px === -5 ? x.moveTo(px, groundY(px)) : x.lineTo(px, groundY(px));
    x.stroke();
    // 雪松
    function pine(px, py, s) {
      for (let i = 0; i < 3; i++) {
        const w = s * (1 - i * 0.22), y = py - i * s * 0.55;
        x.fillStyle = '#12414d'; x.beginPath(); x.moveTo(px - w * 0.55, y); x.lineTo(px, y - s * 0.9); x.lineTo(px + w * 0.55, y); x.closePath(); x.fill();
        x.fillStyle = 'rgba(245,252,255,0.95)'; x.beginPath(); x.moveTo(px - w * 0.3, y - s * 0.45); x.lineTo(px, y - s * 0.9); x.lineTo(px + w * 0.3, y - s * 0.45);
        x.lineTo(px + w * 0.12, y - s * 0.38); x.lineTo(px - w * 0.1, y - s * 0.46); x.closePath(); x.fill();
      }
      x.fillStyle = '#3b2a22'; x.fillRect(px - 1.5, py, 3, s * 0.25);
    }
    const ps = W / 390;
    [[0.06, 24], [0.14, 18], [0.22, 26], [0.8, 22], [0.89, 28], [0.96, 19]].forEach(([fx, s]) => {
      const px = W * fx; pine(px, groundY(px) + H * 0.045 + s * 0.2, s * ps);
    });
  })();

  // ---------------- 角色 ----------------
  function drawHead(ctx, kind, cx, cy, r, look, blink) {
    const c = CHARS[kind]; look = look || { x: 0, y: 0 };
    ctx.save();
    // 脑后的头发
    ctx.fillStyle = c.hair;
    if (kind === 'girl') {
      ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.15, r * 1.12, r * 1.08, 0, 0, 6.283); ctx.fill();
      [-1, 1].forEach(sd => { // 两条小辫
        ctx.beginPath(); ctx.ellipse(cx + sd * r * 1.05, cy + r * 0.85, r * 0.3, r * 0.62, sd * 0.25, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#ff7fa8'; ctx.beginPath(); ctx.arc(cx + sd * r * 1.0, cy + r * 0.38, r * 0.17, 0, 6.283); ctx.fill(); ctx.fillStyle = c.hair;
      });
    } else {
      ctx.beginPath(); ctx.ellipse(cx, cy, r * 1.04, r * 1.02, 0, 0, 6.283); ctx.fill();
    }
    // 脸
    ctx.fillStyle = c.skin; ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.12, r * 0.95, r * 0.9, 0, 0, 6.283); ctx.fill();
    // 帽子
    ctx.fillStyle = c.hat; ctx.beginPath(); ctx.arc(cx, cy - r * 0.05, r * 1.08, Math.PI * 1.0, Math.PI * 2.0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = c.hatFold; ctx.beginPath();
    ctx.moveTo(cx - r * 1.08, cy - r * 0.05); ctx.quadraticCurveTo(cx, cy - r * 0.42, cx + r * 1.08, cy - r * 0.05);
    ctx.lineTo(cx + r * 1.05, cy + r * 0.12); ctx.quadraticCurveTo(cx, cy - r * 0.22, cx - r * 1.05, cy + r * 0.12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = c.pom; ctx.beginPath(); ctx.arc(cx, cy - r * 1.14, r * 0.27, 0, 6.283); ctx.fill();
    // 鬓角/刘海
    ctx.fillStyle = c.hair;
    if (kind === 'girl') {
      ctx.beginPath(); ctx.ellipse(cx - r * 0.82, cy + r * 0.28, r * 0.2, r * 0.45, 0.1, 0, 6.283); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + r * 0.82, cy + r * 0.28, r * 0.2, r * 0.45, -0.1, 0, 6.283); ctx.fill();
    } else {
      ctx.beginPath(); ctx.ellipse(cx - r * 0.86, cy + r * 0.2, r * 0.14, r * 0.3, 0.1, 0, 6.283); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + r * 0.86, cy + r * 0.2, r * 0.14, r * 0.3, -0.1, 0, 6.283); ctx.fill();
    }
    // 眼睛
    const ex = r * 0.38, ey = cy + r * 0.2;
    [-1, 1].forEach(sd => {
      const px = cx + sd * ex;
      if (blink) {
        ctx.strokeStyle = '#2a1a14'; ctx.lineWidth = Math.max(1, r * 0.09); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(px, ey, r * 0.16, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      } else {
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(px, ey, r * 0.22, r * 0.27, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#2a1a14'; ctx.beginPath(); ctx.ellipse(px + look.x * r * 0.09, ey + look.y * r * 0.09, r * 0.15, r * 0.2, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px + look.x * r * 0.09 + r * 0.05, ey + look.y * r * 0.09 - r * 0.07, r * 0.055, 0, 6.283); ctx.fill();
      }
    });
    // 腮红 + 嘴
    ctx.fillStyle = 'rgba(255,120,140,0.45)';
    [-1, 1].forEach(sd => { ctx.beginPath(); ctx.ellipse(cx + sd * r * 0.62, cy + r * 0.52, r * 0.18, r * 0.11, 0, 0, 6.283); ctx.fill(); });
    ctx.strokeStyle = '#b04a4a'; ctx.lineWidth = Math.max(1, r * 0.07); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.5, r * 0.15, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
    ctx.restore();
  }

  function drawLying(ctx, kind, x, y, s, t, look, blink) {
    const c = CHARS[kind];
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    const br = Math.sin(t * 1.6) * 0.5; // 呼吸
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // 地面软阴影
    ctx.fillStyle = 'rgba(40,80,140,0.25)'; ctx.beginPath(); ctx.ellipse(2, 1, 62, 5, 0, 0, 6.283); ctx.fill();
    // 后面的直腿
    ctx.strokeStyle = c.pants; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(18, -7); ctx.lineTo(50, -7); ctx.stroke();
    ctx.fillStyle = c.boots; ctx.beginPath(); ctx.ellipse(56, -8, 8, 6, -0.2, 0, 6.283); ctx.fill();
    // 屈起的腿
    ctx.strokeStyle = c.pants; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(18, -9); ctx.lineTo(34, -27 + br * 0.4); ctx.lineTo(50, -12); ctx.stroke();
    ctx.fillStyle = c.boots; ctx.beginPath(); ctx.ellipse(55, -11, 8, 5.5, 0.5, 0, 6.283); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(48, -9, 3, 7);
    // 身体
    ctx.fillStyle = c.jacket; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-24, -21 - br * 0.3, 48, 21 + br * 0.3, 10) : ctx.rect(-24, -21, 48, 21); ctx.fill();
    ctx.fillStyle = c.jacketDark; ctx.fillRect(-24, -6, 48, 3);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-8, -20); ctx.lineTo(-8, -1); ctx.stroke();
    // 围巾 + 尾巴
    ctx.fillStyle = c.scarf; ctx.beginPath(); ctx.ellipse(-24, -12, 7, 11, 0, 0, 6.283); ctx.fill();
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-30, -9, 9, 15, 4) : ctx.rect(-30, -9, 9, 15); ctx.fill();
    // 手臂：枕在脑后
    ctx.strokeStyle = c.jacketDark; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(-14, -16); ctx.lineTo(-20, -33); ctx.lineTo(-40, -35); ctx.stroke();
    ctx.fillStyle = c.skin; ctx.beginPath(); ctx.arc(-44, -35, 4.6, 0, 6.283); ctx.fill();
    // 头
    drawHead(ctx, kind, -42, -18, 17, look, blink);
    ctx.restore();
  }

  return { W, H, peakX, peakY, charScale, groundY, drawSky, drawAurora, mtn, drawHead, drawLying, CHARS };
}

module.exports = { create, CHARS, rng };
