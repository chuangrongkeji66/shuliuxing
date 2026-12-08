/**
 * 三层北极雪山（v1.1）：远景淡山 → 雾 → 中景山脉 → 雾 → 前景主峰（角色站立处）+ 极光在雪上的反光。
 * 山体是 AI 生成的原创绘画层（images/mtn_*.png，已抠图压缩），雾和反光用代码实时画。
 */
const FRONT = { w: 640, h: 740, px: 315 / 640, py: 30 / 740 };   // make_art2.py 打印的山顶位置   // 前景图尺寸与山顶位置（归一化）
function create(W, H, K, makeCanvas) {
  const peakY = Math.round(H * 0.625);
  const fw = W * 1.04, fh = fw * FRONT.h / FRONT.w;
  const fx = (W - fw) / 2, fy = peakY - FRONT.py * fh;
  const peakX = fx + FRONT.px * fw;
  const midW = W * 1.9, midH = midW * 287 / 900, midX = (W - midW) / 2 - W * 0.12, midY = H * 0.585;
  const farW = W * 2.1, farH = farW * 137 / 900, farX = (W - farW) / 2 + W * 0.2, farY = H * 0.57;

  // 雾：离屏柔光团，横向平铺缓慢漂移
  const mist = makeCanvas(); const mw = Math.round(W * 1.5), mh = 120; mist.width = mw * K; mist.height = mh * K;
  (function () {
    const x = mist.getContext('2d'); x.scale(K, K); let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 40; i++) {
      const cx = r() * mw, cy = mh * (0.42 + r() * 0.16), ry = 14 + r() * 22, sx = 2.2 + r() * 1.6;
      for (const dx of [0, -mw, mw]) {
        x.save(); x.translate(cx + dx, cy); x.scale(sx, 1);
        const g = x.createRadialGradient(0, 0, 0, 0, 0, ry);
        g.addColorStop(0, 'rgba(200,220,255,0.14)'); g.addColorStop(1, 'rgba(200,220,255,0)');
        x.fillStyle = g; x.fillRect(-ry, -ry, ry * 2, ry * 2); x.restore();
      }
    }
  })();
  function drawMist(ctx, y, t, sp, a, sc) {
    const off = ((t * sp) % mw + mw) % mw;
    ctx.globalAlpha = a;
    for (let x0 = -off; x0 < W; x0 += mw) ctx.drawImage(mist, x0, y - mh * (sc || 1) / 2, mw, mh * (sc || 1));
    ctx.globalAlpha = 1;
  }
  // 极光反光：前景山染成青绿，lighter 叠加，强度随时间呼吸
  let glow = null;
  function makeGlow(img) {
    const c = makeCanvas(); c.width = Math.round(fw * K); c.height = Math.round(fh * K);
    const x = c.getContext('2d'); x.scale(K, K); x.drawImage(img, 0, 0, fw, fh);
    x.globalCompositeOperation = 'source-atop';
    const g = x.createLinearGradient(0, 0, fw, fh * 0.6); g.addColorStop(0, 'rgba(70,255,190,1)'); g.addColorStop(0.5, 'rgba(60,200,255,0.8)'); g.addColorStop(1, 'rgba(150,110,255,0.6)');
    x.fillStyle = g; x.fillRect(0, 0, fw, fh);
    const v = x.createLinearGradient(0, 0, 0, fh); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(0.55, 'rgba(0,0,0,0.6)'); v.addColorStop(1, 'rgba(0,0,0,1)');
    x.globalCompositeOperation = 'destination-out'; x.fillStyle = v; x.fillRect(0, 0, fw, fh);
    glow = c;
  }
  function draw(ctx, t, IMG) {
    // 地平线辉光
    const hg = ctx.createLinearGradient(0, H * 0.5, 0, H * 0.72); hg.addColorStop(0, 'rgba(90,140,220,0)'); hg.addColorStop(1, 'rgba(90,140,220,0.22)');
    ctx.fillStyle = hg; ctx.fillRect(0, H * 0.5, W, H * 0.22);
    if (IMG.mtnFar) { ctx.globalAlpha = 0.55; ctx.drawImage(IMG.mtnFar, farX, farY, farW, farH); ctx.globalAlpha = 1; }
    drawMist(ctx, H * 0.62, t, 4, 0.55);
    if (IMG.mtnMid) {
      ctx.drawImage(IMG.mtnMid, midX, midY, midW, midH);
      const y0 = midY + midH * 0.6, y1 = midY + midH, k1 = (y1 - y0) / (H - y0);
      const bg = ctx.createLinearGradient(0, y0, 0, H); bg.addColorStop(0, 'rgba(110,135,195,0)'); bg.addColorStop(k1, 'rgba(96,120,182,0.92)'); bg.addColorStop(Math.min(1, k1 + 0.25), 'rgba(52,70,132,1)'); bg.addColorStop(1, 'rgba(26,38,86,1)');
      ctx.fillStyle = bg; ctx.fillRect(0, y0, W, H - y0);
    }
    // 中景底部雾海
    const fg2 = ctx.createLinearGradient(0, midY + midH * 0.45, 0, midY + midH); fg2.addColorStop(0, 'rgba(120,150,210,0)'); fg2.addColorStop(1, 'rgba(90,120,190,0.45)');
    ctx.fillStyle = fg2; ctx.fillRect(0, midY + midH * 0.45, W, midH * 0.56);
    drawMist(ctx, H * 0.67, t, -7, 0.8, 1.3);
    if (IMG.mtnFront) {
      ctx.drawImage(IMG.mtnFront, fx, fy, fw, fh);
      if (!glow) makeGlow(IMG.mtnFront);
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.07 + 0.06 * (0.5 + 0.5 * Math.sin(t * 0.27)); ctx.drawImage(glow, fx, fy, fw, fh); ctx.restore();
    }
    drawMist(ctx, H * 0.8, t, 10, 0.75, 1.6);
  }
  return { peakX, peakY, draw, front: { fx, fy, fw, fh } };
}
module.exports = { create };
