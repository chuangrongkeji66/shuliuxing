/**
 * 数流星 —— 微信小游戏（Canvas 2D，无第三方引擎）
 * 躺在北极雪山顶看极光和流星；点流星 +1；金色「广告」流星里藏着商家优惠券。
 */
const Scene = require('./scene.js');
const Merchants = require('./merchants.js');
const AudioMod = require('./audio.js');
const Cloud = require('./cloud.js');
const config = require('./config.js');
const qrcode = require('./libs/qrcode.js');

const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
const KEY = { total: 'meteor_total', bag: 'meteor_bag', char: 'meteor_char', session: 'meteor_session', profile: 'meteor_profile' };
const GAME_NAME = '数流星';

// ---------------- 屏幕 / 画布 ----------------
const sys = wx.getSystemInfoSync();
const W = sys.windowWidth, H = sys.windowHeight;
const canvas = wx.createCanvas();               // 第一个 createCanvas 是上屏画布
const dpr = sys.pixelRatio || 1;
if (!canvas.width || Math.abs(canvas.width - W * dpr) > 2) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
const K = canvas.width / W;
const ctx = canvas.getContext('2d');
let menu = { top: 26, bottom: 58, left: W - 95, right: W - 7, height: 32 };
try { const m = wx.getMenuButtonBoundingClientRect(); if (m && m.top) menu = m; } catch (e) {}
const safeBottom = sys.safeArea ? Math.max(0, H - sys.safeArea.bottom) : 0;

const scene = Scene.create(W, H, K, () => wx.createCanvas());
const Land = require('./land.js');
const land = Land.create(W, H, K, () => wx.createCanvas());
const audio = AudioMod.create();

// ---------------- 存档 ----------------
function load(key, def) { try { const v = wx.getStorageSync(key); return (v === '' || v == null) ? def : v; } catch (e) { return def; } }
function save(key, v) { try { wx.setStorageSync(key, v); } catch (e) {} }
let total = parseInt(load(KEY.total, 0), 10) || 0;
let bag = load(KEY.bag, []); if (!Array.isArray(bag)) bag = [];
let charKind = load(KEY.char, null); if (charKind !== 'boy' && charKind !== 'girl') charKind = null;
// 美术资源（原创 AI 生成卡通图，抠图后打包；加载失败时自动退回程序绘制的角色）
const IMG = {};
function loadImg(key, src) { try { const im = wx.createImage(); im.onload = () => { IMG[key] = im; }; im.src = src; } catch (e) {} }
loadImg('boy', 'characters/boy_back.png'); loadImg('girl', 'characters/girl_back.png');
loadImg('mtnFar', 'images/mtn_far.png'); loadImg('mtnMid', 'images/mtn_mid.png'); loadImg('mtnFront', 'images/mtn_front.png');
const DOG_META = require('./dogs/meta.js');
['shiba', 'corgi', 'husky'].forEach(b => ['base', 'tail', 'earL', 'earR'].forEach(p => loadImg(b + '_' + p, 'dogs/' + b + '_' + p + '.png')));
for (let i = 0; i < 10; i++) loadImg('a' + i, 'avatars/a' + i + '.png');

// 玩家资料：昵称(2-12字) + 10 个预设头像（0-4 男生，5-9 女生）
let profile = load(KEY.profile, null);
// 狗狗：{ breed, name }，默认柴犬「小柴」
function breedOf(id) { return config.DOG_BREEDS.find(b => b.id === id) || config.DOG_BREEDS[0]; }
let dog = load('meteor_dog', null); if (!dog || !dog.breed) dog = { breed: 'shiba', name: '小柴' };
function saveDog() { save('meteor_dog', dog); }
if (!profile || typeof profile.name !== 'string' || !(profile.avatar >= 0 && profile.avatar < 10)) profile = null;
const RANDOM_NAMES = ['星河旅人', '山顶小熊', '极光少年', '追星小狐', '晚风入梦', '雪夜听星', '小北极星', '流星收集员', '云上看星', '月亮同桌', '躺平观星', '北极小雪'];
function nameLen(n) { return Array.from(n).length; }
let merchantList = [];
Merchants.fetchMerchants().then(l => { merchantList = l || []; }).catch(() => {});

// ---------------- 隐私同意 / 个人信息（精准投放用） ----------------
// 原则：先征得同意再处理个人信息；拒绝也能正常玩（游客模式：不上传、不推荐、不定位）。
const KEY2 = { privacy: 'meteor_privacy', behavior: 'meteor_behavior', locOn: 'meteor_loc_on' };
let privacy = load(KEY2.privacy, null);                                   // { agreed, v, at }
let behavior = load(KEY2.behavior, null); if (!behavior || !behavior.cat) behavior = { cat: {}, merchant: {} };
let locOn = load(KEY2.locOn, true); locOn = !(locOn === false || locOn === 0);
let loc = null, locState = 'unknown';                                     // unknown | ok | denied | off
function consent() { return !!(privacy && privacy.agreed && privacy.v === config.PRIVACY_VERSION); }
function privacyUnknown() { return !privacy || privacy.v !== config.PRIVACY_VERSION; }
const AGE_MINOR = '18以下';
function playerCtx() { // 投放评分用的玩家画像；未同意 = 空画像（按「年龄未知」处理，不发 adultOnly 券）
  const empty = { age: null, isMinor: null, gender: '', interests: [], loc: null, behavior: { cat: {}, merchant: {} } };
  if (!consent() || !profile) return empty;
  const age = profile.age || null;
  return { age, isMinor: age ? age === AGE_MINOR : null, gender: (profile.gender === '男' || profile.gender === '女') ? profile.gender : '', interests: profile.interests || [], loc: (locOn && locState === 'ok') ? loc : null, behavior };
}
function recordBehavior(c, w) { // 行为推断：只记在本机，不上传；未同意不记录
  if (!consent() || !c) return;
  behavior.cat[c.category] = (behavior.cat[c.category] || 0) + w;
  behavior.merchant[c.merchantId] = (behavior.merchant[c.merchantId] || 0) + w;
  save(KEY2.behavior, behavior);
}
function fetchLocation(cb) { // 模糊定位（wx.getFuzzyLocation）：同意隐私 + 开启开关才请求；拒绝 → 不按距离过滤
  loc = null;
  if (!consent() || !locOn || !config.TARGETING.useLocation) { locState = 'off'; if (cb) cb(); return; }
  try {
    wx.getFuzzyLocation({ type: 'wgs84', success: r => { loc = { lat: r.latitude, lng: r.longitude }; locState = 'ok'; if (cb) cb(); }, fail: () => { locState = 'denied'; if (cb) cb(); } });
  } catch (e) { locState = 'denied'; if (cb) cb(); }
}

// ---------------- 登录（静默，无需授权弹窗） ----------------
const session = { code: null, openid: null };
function silentLogin() {
  try {
    wx.login({
      success: r => {
        session.code = r && r.code; save(KEY.session, { code: session.code, at: Date.now() });
        // 正式版：把 code 交给云函数 login（或自有后端 code2Session）换 openid；离线原型只记录
        Cloud.login().then(res => { if (res && res.openid) session.openid = res.openid; });
      },
      fail: () => {}
    });
  } catch (e) {}
}
if (consent()) silentLogin();   // 同意隐私保护指引之后才登录

// ---------------- 云端同步（防抖） ----------------
let dirtySync = false, lastSync = 0;
function syncScore(force) {
  if (!consent()) return;   // 游客模式：不上传任何数据
  const now = Date.now();
  if (!force && now - lastSync < 4000) return;
  lastSync = now; dirtySync = false;
  try {
    wx.setUserCloudStorage && wx.setUserCloudStorage({
      KVDataList: [{ key: 'meteors', value: String(total) }, { key: 'coupons', value: String(bag.length) }].concat(profile ? [{ key: 'profile', value: JSON.stringify({ n: profile.name, a: profile.avatar, d: dog.name, b: dog.breed }) }] : []),
      success: () => {}, fail: () => {}
    });
  } catch (e) {}
  Cloud.syncScore(total, profile && Object.assign({ dogName: dog.name, dogBreed: dog.breed }, profile));
}

// ---------------- 工具函数 ----------------
function rr(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function font(sz, w) { ctx.font = (w ? w + ' ' : '') + sz + 'px ' + FONT; }
function text(s, x, y, sz, color, align, weight) {
  font(sz, weight); ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y);
}
function fit(s, maxW, sz, weight) { font(sz, weight); if (ctx.measureText(s).width <= maxW) return s; while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1); return s + '…'; }
function toast(t) { try { wx.showToast({ title: t, icon: 'none', duration: 2000 }); } catch (e) {} }
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function fmtDate(ms) { const d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function rand(a, b) { return a + Math.random() * (b - a); }

function statusOf(c) { if (c.status === 'used') return 'used'; if (Date.now() > c.expireAt) return 'expired'; return 'unused'; }
const STATUS_TXT = { unused: '未使用', used: '已使用', expired: '已过期' };
const STATUS_COL = { unused: '#3ddc97', used: '#9aa7bd', expired: '#ff7a7a' };

// ---------------- UI 点击区域 ----------------
let hits = [];
function addHit(x, y, w, h, fn, isBtn) { hits.push({ x, y, w, h, fn, btn: !!isBtn }); }
function inRect(h, px, py) { return px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h; }

// ---------------- 游戏状态 ----------------
let t = 0, last = Date.now(), playTime = 0;
let meteors = [], particles = [], popups = [], ripples = [];
let modal = !charKind ? 'pick' : null;   // null | pick | privacy | profile | coupon | bag | rank   （其余由 startFlow() 决定）
let pickFirst = !charKind;
const pf = { name: '', avatar: 0, first: false, editing: false, busy: false, step: 1, age: '', gender: '', interests: [], dogName: '', kb: 'name' };
let modalT = 0;
let gotCoupon = null, bagScroll = 0, detailUid = null;
let nextSpawn = 0.4, sinceCoupon = 0, bump = 0, blinkT = 3, look = { x: 0, y: -0.6 };
let rankArea = null;
const openCtx = (function () { try { return wx.getOpenDataContext ? wx.getOpenDataContext() : null; } catch (e) { return null; } })();

function openModal(m) { modal = m; modalT = 0; }
function startFlow() { // 首次启动顺序：选角色 → 隐私保护提示（同意前不收集任何信息）→ 昵称头像 → 年龄/性别/兴趣
  if (!charKind) { modal = 'pick'; return; }
  if (privacyUnknown()) { ensurePrivacy(ok => { if (ok) openProfile(true); else modal = null; }); return; }
  if (consent() && !profile) { openProfile(true); return; }
  if (consent() && profile && !profile.age) { openProfile(false, null, 2); pf.first = true; return; }  // 旧版本存档：补填年龄段
  modal = null;
}

// ---------------- 流星雨 ----------------
const SH = config.SHOWER;
const shower = { on: false, left: 0, dir: 1, ang: 40, coupons: 0, next: 0, banner: 0 };
function inDailyWindow() {
  const w = SH.dailyWindow; if (!w) return false;
  const d = new Date(Date.now() + w.tzOffsetHours * 3600000);
  const hh = d.getUTCHours() + d.getUTCMinutes() / 60;
  return hh >= w.startHour && hh < w.endHour;
}
function scheduleShower(first) {
  const iv = inDailyWindow() ? SH.dailyIntervalSec : SH.randomIntervalSec;
  shower.next = playTime + (first && inDailyWindow() ? 8 : rand(iv[0], iv[1]));
}
function startShower() {
  shower.on = true; shower.left = SH.durationSec; shower.dir = Math.random() < 0.5 ? 1 : -1;
  shower.ang = rand(32, 52); shower.coupons = 0; shower.banner = 0; shower.spawnT = 0;
  audio.play('whoosh');
}
scheduleShower(true);

// ---------------- 流星 ----------------
function hasActiveCoupons() {
  return Merchants.eligibleCount(merchantList, playerCtx()) > 0;   // 按玩家画像（年龄/性别/半径/adultOnly）算还有没有可发的券
}
function spawnMeteor(o) {
  o = o || {};
  const coupon = !!o.coupon;
  const dir = o.dir || (Math.random() < 0.5 ? 1 : -1);
  const ang = (o.ang != null ? o.ang : rand(24, 62)) * Math.PI / 180;
  const speed = o.speed || (coupon ? rand(115, 145) : rand(150, 245));
  let x, y;
  if (!o.side && Math.random() < 0.72) { y = -30 - Math.random() * 40; x = dir > 0 ? rand(-0.15 * W, 0.62 * W) : rand(0.38 * W, 1.15 * W); }
  else { x = dir > 0 ? -30 : W + 30; y = rand(0, H * 0.3); }
  if (o.adv) { x += dir * Math.cos(ang) * speed * o.adv; y += Math.sin(ang) * speed * o.adv; }
  const hues = [[255, 255, 255], [190, 225, 255], [200, 255, 240], [255, 215, 235]];
  meteors.push({
    x, y, vx: dir * Math.cos(ang) * speed, vy: Math.sin(ang) * speed, dir, ang,
    len: coupon ? 120 : rand(70, 120) * (o.small ? 0.7 : 1), r: coupon ? 7.5 : (o.small ? rand(2, 3) : rand(3, 4.5)),
    coupon, age: 0, col: coupon ? [255, 205, 70] : hues[Math.floor(Math.random() * hues.length)], dead: false, alpha: 1
  });
  if (!coupon && !o.quiet) audio.play('whoosh');
}
function nextIsCoupon() {
  if (!hasActiveCoupons()) return false;
  if (meteors.some(m => m.coupon)) return false;
  if (shower.on && shower.coupons >= 1) return false;
  sinceCoupon++;
  const cr = inDailyWindow() ? config.COUPON_RATE.dailyWindow : config.COUPON_RATE.normal;
  if (Math.random() < cr.p || sinceCoupon >= cr.pity) { sinceCoupon = 0; if (shower.on) shower.coupons++; return true; }
  return false;
}

function updateMeteors(dt) {
  if (shower.on) {
    shower.left -= dt; shower.banner += dt;
    shower.spawnT -= dt;
    while (shower.spawnT <= 0) {
      shower.spawnT += rand(0.09, 0.2);
      if (meteors.length < 26) spawnMeteor({ dir: shower.dir, ang: shower.ang + rand(-5, 5), speed: rand(200, 320), small: true, quiet: true, coupon: nextIsCoupon() });
    }
    if (shower.left <= 0) { shower.on = false; shower.bannerOut = 1.2; scheduleShower(); }
  } else {
    if (shower.bannerOut > 0) shower.bannerOut -= dt;
    if (playTime >= shower.next) startShower();
    nextSpawn -= dt;
    if (nextSpawn <= 0) {
      nextSpawn = rand(0.7, 1.5);
      if (meteors.length < 8) spawnMeteor({ coupon: nextIsCoupon() });
    }
  }
  for (const m of meteors) {
    m.age += dt; m.x += m.vx * dt; m.y += m.vy * dt;
    if (m.y > H * 0.6 && m.dogT == null) m.alpha = Math.max(0, 1 - (m.y - H * 0.6) / (H * 0.07));
    if (m.alpha <= 0 || m.x < -220 || m.x > W + 220 || m.y > H) m.dead = true;
    if (m.coupon && Math.random() < dt * 22) particles.push({ x: m.x, y: m.y, vx: rand(-15, 15), vy: rand(-15, 15), life: 0.7, max: 0.7, size: rand(1, 2.2), color: '255,214,102' });
  }
  meteors = meteors.filter(m => !m.dead);
}

function burst(x, y, coupon) {
  const n = coupon ? 30 : 16;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, s = rand(40, coupon ? 190 : 140);
    particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.5, 0.95), max: 0.95, size: rand(1.2, coupon ? 3.4 : 2.8),
      color: coupon ? '255,210,90' : (Math.random() < 0.5 ? '255,255,255' : '160,225,255'), star: Math.random() < 0.3 });
  }
  ripples.push({ x, y, r: 6, a: 0.8, col: coupon ? '255,214,102' : '200,235,255' });
}
function updateFx(dt) {
  for (const p of particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.97; p.vy = p.vy * 0.97 + 60 * dt; }
  particles = particles.filter(p => p.life > 0); if (particles.length > 260) particles.splice(0, particles.length - 260);
  for (const p of popups) p.t += dt; popups = popups.filter(p => p.t < 1);
  for (const r of ripples) { r.r += 120 * dt; r.a -= 1.8 * dt; } ripples = ripples.filter(r => r.a > 0);
  if (bump > 0) bump = Math.max(0, bump - dt * 4);
}

// ---------------- 点击流星 ----------------
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const u = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
  return Math.hypot(px - (ax + u * dx), py - (ay + u * dy));
}
function hitMeteor(px, py) {
  let best = null, bd = 1e9;
  for (const m of meteors) {
    if (m.alpha < 0.25) continue;
    const L = m.len * 0.4, ux = m.vx / Math.hypot(m.vx, m.vy), uy = m.vy / Math.hypot(m.vx, m.vy);
    const d = distSeg(px, py, m.x, m.y, m.x - ux * L, m.y - uy * L);
    const rad = m.coupon ? 44 : (shower.on ? 36 : 34);
    if (d <= rad && d < bd) { bd = d; best = m; }
  }
  return best;
}
function catchMeteor(m) {
  m.dead = true; lookAt(m.x);
  burst(m.x, m.y, m.coupon);
  total++; bump = 1; save(KEY.total, total); dirtySync = true;
  popups.push({ x: m.x, y: m.y, t: 0, txt: '+1', gold: m.coupon });
  try { wx.vibrateShort && wx.vibrateShort({ type: 'light' }); } catch (e) {}
  if (m.coupon) {
    audio.play('chime');
    const pc = playerCtx();
    const local = () => Merchants.pickCoupon(merchantList, pc);
    const p = (Cloud.isEnabled() && consent()) ? Cloud.drawCoupon(pc).then(r => (r && r.ok && r.coupon) || local()) : Promise.resolve(local());
    p.then(c => {
      if (!c) return;
      recordBehavior(c, 1);   // 行为推断：点到了这类券
      bag.unshift(c); save(KEY.bag, bag);
      gotCoupon = c; openModal('coupon');
    });
  } else audio.play('sparkle');
}

// ---------------- 绘制：流星 / 特效 ----------------
function drawMeteors() {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (const m of meteors) {
    const sp = Math.hypot(m.vx, m.vy), ux = m.vx / sp, uy = m.vy / sp;
    const tx = m.x - ux * m.len, ty = m.y - uy * m.len, c = m.col.join(',');
    const g = ctx.createLinearGradient(m.x, m.y, tx, ty);
    g.addColorStop(0, 'rgba(' + c + ',' + (0.95 * m.alpha) + ')'); g.addColorStop(0.35, 'rgba(' + c + ',' + (0.35 * m.alpha) + ')'); g.addColorStop(1, 'rgba(' + c + ',0)');
    ctx.strokeStyle = g; ctx.lineWidth = m.r * 1.5; ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tx, ty); ctx.stroke();
    const gr = m.r * (m.coupon ? 5.5 : 4.2);
    const rg = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, gr);
    rg.addColorStop(0, 'rgba(255,255,255,' + m.alpha + ')'); rg.addColorStop(0.3, 'rgba(' + c + ',' + (0.6 * m.alpha) + ')'); rg.addColorStop(1, 'rgba(' + c + ',0)');
    ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(m.x, m.y, gr, 0, 6.283); ctx.fill();
    if (m.coupon) { // 呼吸光圈，提示可点
      const pr = 18 + 5 * Math.sin(t * 6);
      ctx.strokeStyle = 'rgba(255,214,102,' + (0.45 * m.alpha) + ')'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(m.x, m.y, pr, 0, 6.283); ctx.stroke();
    }
  }
  ctx.restore();
  // 优惠券流星的「广告」标识（广告法要求，须清晰可辨）
  for (const m of meteors) {
    if (!m.coupon) continue;
    ctx.globalAlpha = m.alpha;
    const tx = m.x + 14, ty = m.y - 24;
    rr(tx, ty, 30, 16, 4); ctx.fillStyle = 'rgba(20,24,48,0.78)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,102,0.95)'; ctx.lineWidth = 1; ctx.stroke();
    text('广告', tx + 15, ty + 8.5, 11, '#ffd666', 'center', 'bold');
    ctx.globalAlpha = 1;
  }
}
function drawFx() {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const r of ripples) { ctx.strokeStyle = 'rgba(' + r.col + ',' + r.a + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, 6.283); ctx.stroke(); }
  for (const p of particles) {
    const a = clamp(p.life / p.max, 0, 1); ctx.fillStyle = 'rgba(' + p.color + ',' + a + ')';
    if (p.star) { const s = p.size * 2.2 * a; ctx.fillRect(p.x - s, p.y - 0.5, s * 2, 1); ctx.fillRect(p.x - 0.5, p.y - s, 1, s * 2); }
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, 6.283); ctx.fill();
  }
  ctx.restore();
  for (const p of popups) {
    const k = p.t, a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3, y = p.y - 18 - 46 * (1 - Math.pow(1 - k, 2)), sc = 1 + 0.35 * Math.max(0, 1 - k * 5);
    ctx.save(); ctx.globalAlpha = a; ctx.translate(p.x, y); ctx.scale(sc, sc);
    font(26, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(10,20,50,0.75)'; ctx.strokeText(p.txt, 0, 0);
    ctx.fillStyle = p.gold ? '#ffd666' : '#ffffff'; ctx.fillText(p.txt, 0, 0); ctx.restore();
  }
}

// ---------------- 绘制：角色、HUD、按钮 ----------------
function drawAvatarImg(idx, cx, cy, r) {
  const im = IMG['a' + idx];
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.283); ctx.clip();
  if (im) ctx.drawImage(im, cx - r, cy - r, r * 2, r * 2); else { ctx.fillStyle = '#3a5a8a'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); }
  ctx.restore();
}
function myAvatarIdx() { return profile ? profile.avatar : (charKind === 'girl' ? 5 : 0); }

// ---------------- 角色（背影站立）+ 狗狗 ----------------
const CHAR_CFG = { boy: { headCut: 0.43, scarf: '#f2b631', scarfY: 0.45, hRatio: 1 }, girl: { headCut: 0.43, scarf: '#f6ecda', scarfY: 0.47, hRatio: 0.93 } };
const tilt = { cur: 0, target: 0, hold: 0 };
function lookAt(x) { tilt.target = clamp((x - land.peakX) / (W * 0.5), -1, 1) * 0.13; tilt.hold = 2.4; dogFx.ear = 1; }
function charHeight() { return clamp(H * 0.122, 88, 124); }
function drawCharacterAt(kind, cx, gy, hc, tt, tiltA) {
  const im = IMG[kind]; if (!im) return;
  const C = CHAR_CFG[kind], h = hc * C.hRatio, w = h * im.width / im.height;
  const breath = 1 + 0.01 * Math.sin(tt * 1.7);
  ctx.save(); ctx.translate(cx, gy); ctx.scale(1, breath);
  // 脚下阴影
  ctx.fillStyle = 'rgba(30,50,110,0.28)'; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.55, 3.2, 0, 0, 6.283); ctx.fill();
  const cut = Math.round(im.height * C.headCut), ov = Math.round(im.height * 0.025);
  ctx.drawImage(im, 0, cut, im.width, im.height - cut, -w / 2, -h + h * C.headCut, w, h * (1 - C.headCut));
  // 围巾随风飘（从颈侧向下风方向）
  const sy = -h + h * C.scarfY, sx = w * 0.18, wv = Math.sin(tt * 3.1), wv2 = Math.sin(tt * 4.3 + 1);
  const sw = Math.max(2.2, w * 0.085), ex = sx + w * 0.34 + wv2 * 1.5, ey = sy + h * 0.15 + wv * 1.2;
  const path = () => { ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + w * 0.3, sy + h * 0.02 + wv * 1.4, ex, ey); };
  ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(40,24,10,0.55)'; ctx.lineWidth = sw + 1.4; path(); ctx.stroke();
  ctx.strokeStyle = C.scarf; ctx.lineWidth = sw; path(); ctx.stroke();
  ctx.strokeStyle = C.scarf; ctx.lineWidth = 0.9; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(ex + i * sw * 0.3, ey); ctx.lineTo(ex + i * sw * 0.3 + 1.5 + wv * 0.8, ey + sw * 0.9); ctx.stroke(); }
  // 头部（含帽子/头发）：绕脖子轻微倾斜，看向被点的流星
  const piv = -h + h * C.headCut;
  ctx.save(); ctx.translate(0, piv); ctx.rotate(tiltA + Math.sin(tt * 0.9) * 0.015);
  ctx.drawImage(im, 0, 0, im.width, cut + ov, -w / 2, -h * C.headCut, w, h * (C.headCut + ov / im.height));
  ctx.restore();
  ctx.restore();
}
const dogFx = { ear: 0, wag: 0, jump: -1, target: null, nextCatch: 0, paws: [] };
function scheduleDogCatch() { const r = config.DOG_HELPER.intervalSec; dogFx.nextCatch = playTime + rand(r[0], r[1]); }
scheduleDogCatch();
function dogPos() { const hc = charHeight(); return { x: land.peakX + hc * 0.2, y: land.peakY + 4, h: hc * 0.42 }; }
function drawDogAt(breed, x, gy, h, tt, fx) {
  const M = DOG_META[breed], base = IMG[breed + '_base']; if (!M || !base) return;
  const w = h * M.w / M.h;
  let jy = 0, sq = 1, flip = 1;
  if (fx && fx.jump >= 0) { const p = fx.jump; jy = -Math.sin(Math.PI * p) * h * 1.25; sq = p < 0.12 ? 1 - p * 1.5 : (p > 0.88 ? 1 - (1 - p) * 1.5 : 1.04); flip = Math.cos(p * Math.PI * 2) < 0 ? -1 : 1; }
  ctx.save(); ctx.translate(x, gy);
  ctx.fillStyle = 'rgba(30,50,110,0.25)'; ctx.beginPath(); ctx.ellipse(0, 0, w * 0.45 * (1 + jy / (h * 3)), 2.4, 0, 0, 6.283); ctx.fill();
  ctx.translate(0, jy); ctx.scale(flip * (2 - sq) , sq * (1 + 0.012 * Math.sin(tt * 2.2)));
  const L = (img, pv, ang) => { if (!img) return; ctx.save(); ctx.translate(-w / 2 + pv[0] * w, -h + pv[1] * h); ctx.rotate(ang); ctx.drawImage(img, -pv[0] * w, -pv[1] * h, w, h); ctx.restore(); };
  ctx.drawImage(base, -w / 2, -h, w, h);
  const wagSp = fx && fx.wag > 0 ? 16 : 7, wagA = (fx && fx.wag > 0 ? 0.32 : 0.16) * Math.sin(tt * wagSp);
  L(IMG[breed + '_tail'], M.tail, wagA);
  const e = fx ? fx.ear : 0, tw = e > 0 ? Math.sin((1 - e) * Math.PI * 4) * 0.28 * e : Math.sin(tt * 0.7) * 0.02;
  L(IMG[breed + '_earL'], M.earL, -tw); L(IMG[breed + '_earR'], M.earR, tw);
  ctx.restore();
}
function updateDog(dt) {
  if (dogFx.ear > 0) dogFx.ear = Math.max(0, dogFx.ear - dt * 1.6);
  if (dogFx.wag > 0) dogFx.wag -= dt;
  if (tilt.hold > 0) tilt.hold -= dt; else tilt.target *= 0.96;
  tilt.cur += (tilt.target - tilt.cur) * Math.min(1, dt * 5);
  const P = dogPos();
  // 狗狗助手：到点就召来一颗「低空普通流星」，跳起来接住它
  if (config.DOG_HELPER.enabled && modal === null && !dogFx.target && dogFx.jump < 0 && playTime >= dogFx.nextCatch) {
    const dir = Math.random() < 0.5 ? 1 : -1, ang = rand(28, 40) * Math.PI / 180, sp = 210, T0 = 1.9;
    const tx = P.x, ty = P.y - P.h * 2.1;
    const m = { x: tx - dir * Math.cos(ang) * sp * T0, y: ty - Math.sin(ang) * sp * T0, vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, dir, ang, len: 90, r: 3.6,
      coupon: false, age: 0, col: [255, 255, 255], dead: false, alpha: 1, dogT: T0 };
    meteors.push(m); dogFx.target = m;
  }
  const m = dogFx.target;
  if (m) {
    m.dogT -= dt;
    if (m.dead && dogFx.jump < 0) { dogFx.target = null; scheduleDogCatch(); }
    else if (m.dogT <= 0.32 && dogFx.jump < 0) { dogFx.jump = 0; dogFx.ear = 1; }
  }
  if (dogFx.jump >= 0) {
    dogFx.jump += dt / 0.66;
    if (dogFx.target && dogFx.jump >= 0.5) { // 空中接住
      const t2 = dogFx.target; t2.dead = true; dogFx.target = null;
      total++; bump = 1; save(KEY.total, total); dirtySync = true; dogFx.wag = 2.2;
      for (let i = 0; i < 7; i++) { const a = -Math.PI / 2 + rand(-1.3, 1.3), s = rand(30, 80); dogFx.paws.push({ x: P.x, y: P.y - P.h * 2.1, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, rot: rand(-0.6, 0.6), s: rand(3.2, 5) }); }
      audio.play('sparkle'); scheduleDogCatch();
    }
    if (dogFx.jump >= 1) dogFx.jump = -1;
  }
  for (const p of dogFx.paws) { p.life -= dt * 0.7; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 40 * dt; }
  dogFx.paws = dogFx.paws.filter(p => p.life > 0);
}
function drawPaw(x, y, s, rot, a) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.globalAlpha = a; ctx.fillStyle = '#ffe9b0';
  ctx.beginPath(); ctx.ellipse(0, s * 0.35, s * 0.62, s * 0.5, 0, 0, 6.283); ctx.fill();
  [[-0.62, -0.25], [-0.22, -0.62], [0.22, -0.62], [0.62, -0.25]].forEach(q => { ctx.beginPath(); ctx.arc(q[0] * s, q[1] * s, s * 0.24, 0, 6.283); ctx.fill(); });
  ctx.restore();
}
function drawCharacter() {
  if (!charKind) return;
  const hc = charHeight(), P = dogPos();
  drawCharacterAt(charKind, land.peakX - hc * 0.14, land.peakY + 4, hc, t, tilt.cur);
  drawDogAt(dog.breed, P.x, P.y, P.h, t, dogFx);
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; for (const p of dogFx.paws) drawPaw(p.x, p.y, p.s, p.rot, Math.min(1, p.life * 1.5)); ctx.restore(); ctx.globalAlpha = 1;
}

function iconBtn(cx, cy, w, h, label, kind, onTap, badge) {
  const x = cx - w / 2, y = cy - h / 2;
  const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(24,40,86,0.78)'); g.addColorStop(1, 'rgba(10,20,50,0.82)');
  rr(x, y, w, h, 16); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(190,225,255,0.42)'; ctx.lineWidth = 1; ctx.stroke();
  const ix = cx, iy = y + 20;
  ctx.save(); ctx.strokeStyle = '#ffe9a8'; ctx.fillStyle = '#ffe9a8'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'bag') {
    rr(ix - 9, iy - 7, 18, 17, 5); ctx.stroke(); ctx.beginPath(); ctx.arc(ix, iy - 7, 5, Math.PI, 0); ctx.stroke();
    rr(ix - 4.5, iy + 1, 9, 5, 2); ctx.stroke();
  } else if (kind === 'rank') {
    ctx.fillRect(ix - 11, iy + 1, 6, 9); ctx.fillRect(ix - 3, iy - 6, 6, 16); ctx.fillRect(ix + 5, iy - 2, 6, 12);
  } else if (kind === 'char') {
    ctx.beginPath(); ctx.arc(ix, iy - 3, 5.5, 0, 6.283); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix, iy + 11, 9, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  } else if (kind === 'share') {
    ctx.beginPath(); ctx.arc(ix - 8, iy + 1, 3.2, 0, 6.283); ctx.arc(ix + 8, iy - 6, 3.2, 0, 6.283); ctx.arc(ix + 8, iy + 8, 3.2, 0, 6.283); ctx.fill();
    ctx.beginPath(); ctx.moveTo(ix - 8, iy + 1); ctx.lineTo(ix + 8, iy - 6); ctx.moveTo(ix - 8, iy + 1); ctx.lineTo(ix + 8, iy + 8); ctx.stroke();
  }
  ctx.restore();
  text(label, cx, y + h - 13, 12, '#ffffff', 'center', 'bold');
  if (badge) {
    const bw = 18 + (String(badge).length - 1) * 6;
    rr(x + w - bw + 4, y - 6, bw, 17, 8.5); ctx.fillStyle = '#ff5a5f'; ctx.fill();
    text(String(badge), x + w - bw / 2 + 4, y + 2.5, 11, '#fff', 'center', 'bold');
  }
  addHit(x, y, w, h, onTap, true);
}

function drawHud() {
  // 喇叭开关（左上）
  const sx = 14, sy = menu.top, sd = menu.height || 32;
  ctx.beginPath(); ctx.arc(sx + sd / 2, sy + sd / 2, sd / 2, 0, 6.283); ctx.fillStyle = 'rgba(10,20,50,0.6)'; ctx.fill();
  ctx.strokeStyle = 'rgba(190,225,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
  const on = audio.isOn(), ix = sx + sd / 2, iy = sy + sd / 2;
  ctx.save(); ctx.strokeStyle = on ? '#ffe9a8' : 'rgba(255,255,255,0.7)'; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(ix - 8, iy - 3); ctx.lineTo(ix - 4, iy - 3); ctx.lineTo(ix + 1, iy - 7); ctx.lineTo(ix + 1, iy + 7); ctx.lineTo(ix - 4, iy + 3); ctx.lineTo(ix - 8, iy + 3); ctx.closePath(); ctx.fill();
  if (on) { ctx.beginPath(); ctx.arc(ix + 1, iy, 5, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(ix + 1, iy, 9, -0.9, 0.9); ctx.stroke(); }
  else { ctx.beginPath(); ctx.moveTo(ix + 5, iy - 4); ctx.lineTo(ix + 11, iy + 4); ctx.moveTo(ix + 11, iy - 4); ctx.lineTo(ix + 5, iy + 4); ctx.stroke(); }
  ctx.restore();
  addHit(sx - 4, sy - 4, sd + 8, sd + 8, () => { audio.toggle(); }, true);

  // 头像 + 昵称 + 计数徽章（点击可修改资料）
  const ar = 26, ay = menu.bottom + 12 + ar, ax = 14 + ar;
  const num = String(total); font(20, 'bold'); const nw = ctx.measureText(num).width;
  font(12); const lw = ctx.measureText('颗流星').width;
  const nm = fit(profile ? profile.name : '小旅人', 112, 12, 'bold'); font(12, 'bold'); const nmw = ctx.measureText(nm).width;
  const pw = ar + 12 + Math.max(nmw, nw + 4 + lw) + 16, ph = 44, bs = 1 + 0.18 * Math.sin(bump * Math.PI);
  const pg = ctx.createLinearGradient(0, ay - ph / 2, 0, ay + ph / 2); pg.addColorStop(0, 'rgba(20,34,80,0.84)'); pg.addColorStop(1, 'rgba(8,16,46,0.88)');
  rr(ax, ay - ph / 2, pw, ph, 22); ctx.fillStyle = pg; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,102,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
  const tx0 = ax + ar + 8;
  text(nm, tx0, ay - 9, 12, 'rgba(255,255,255,0.88)', 'left', 'bold');
  ctx.save(); ctx.translate(tx0, ay + 9); ctx.scale(bs, bs); text(num, 0, 0, 20, '#ffd666', 'left', 'bold'); ctx.restore();
  text('颗流星', tx0 + nw * bs + 4, ay + 12, 12, 'rgba(255,255,255,0.75)', 'left');
  drawAvatarImg(myAvatarIdx(), ax, ay, ar - 1.5);
  ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, 6.283); ctx.stroke();
  addHit(ax - ar, ay - ph / 2, pw + ar, ph, () => editProfile(), true);

  // 底部按钮行
  const bw = Math.min(76, (W - 28 - 24) / 4), bh2 = 56, gap = 8, rowW = bw * 4 + gap * 3;
  const cy = H - safeBottom - 14 - bh2 / 2; let cx = W / 2 - rowW / 2 + bw / 2;
  const bagN = bag.filter(c => statusOf(c) === 'unused').length;
  iconBtn(cx, cy, bw, bh2, '背包', 'bag', () => { bagScroll = 0; detailUid = null; openModal('bag'); }, bagN || 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '排行榜', 'rank', () => openRank(), 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '换角色', 'char', () => { pickFirst = false; openModal('pick'); }, 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '分享', 'share', () => shareGame(), 0);

}

function shareGame() {
  // 普通分享：没有任何分享奖励（微信禁止诱导分享）
  try { wx.shareAppMessage({ title: config.SHARE_TITLE, imageUrl: config.SHARE_IMAGE }); } catch (e) { toast('当前环境暂不支持分享'); }
}
try {
  wx.showShareMenu && wx.showShareMenu({ withShareTicket: false, menus: ['shareAppMessage'] });
  wx.onShareAppMessage && wx.onShareAppMessage(() => ({ title: config.SHARE_TITLE, imageUrl: config.SHARE_IMAGE }));
} catch (e) {}

// ---------------- 弹层：通用 ----------------
function dim(a) { ctx.fillStyle = 'rgba(2,6,20,' + (a == null ? 0.66 : a) + ')'; ctx.fillRect(0, 0, W, H); }
function panelRect(big) { const h = Math.round(H * (big ? 0.84 : 0.74)); return { x: 14, w: W - 28, h, y: Math.round((H - h) / 2) - (big ? 0 : 6) }; }
function drawPanel(p, title) {
  const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h); g.addColorStop(0, 'rgba(26,44,96,0.97)'); g.addColorStop(1, 'rgba(10,20,52,0.98)');
  rr(p.x, p.y, p.w, p.h, 24); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,102,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  if (title) text(title, p.x + p.w / 2, p.y + 30, 19, '#fff', 'center', 'bold');
}
function closeX(x, y, fn) {
  ctx.beginPath(); ctx.arc(x, y, 15, 0, 6.283); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); ctx.stroke();
  addHit(x - 22, y - 22, 44, 44, fn, true);
}
function button(x, y, w, h, label, kind, fn) {
  rr(x, y, w, h, h / 2);
  if (kind === 'primary') { const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#ffe38a'); g.addColorStop(1, '#ffb62e'); ctx.fillStyle = g; ctx.fill(); text(label, x + w / 2, y + h / 2 + 1, 16, '#4a2c00', 'center', 'bold'); }
  else if (kind === 'demo') { ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fill(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.setLineDash([]); text(label, x + w / 2, y + h / 2 + 1, 14, 'rgba(255,255,255,0.88)', 'center'); }
  else { ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke(); text(label, x + w / 2, y + h / 2 + 1, 15, '#fff', 'center', 'bold'); }
  addHit(x, y, w, h, fn, true);
}
function tag(label, x, y, color, sz) { // 返回宽度
  sz = sz || 11; font(sz, 'bold'); const w = ctx.measureText(label).width + 10, h = sz + 6;
  rr(x, y - h / 2, w, h, 4); ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
  text(label, x + w / 2, y + 0.5, sz, color, 'center', 'bold'); return w;
}
function chip(label, cx, cy, color) { font(13, 'bold'); const w = ctx.measureText(label).width + 22; rr(cx - w / 2, cy - 13, w, 26, 13); ctx.fillStyle = color + '33'; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.stroke(); text(label, cx, cy + 1, 13, color, 'center', 'bold'); }

// ---------------- 商家卡片主题（按行业：图标 + 配色 + 花纹） ----------------
function hexRGB(hex) { const n = parseInt((hex || '#ffc94d').slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function hexA(hex, a) { const c = hexRGB(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
function shade(hex, k) { const c = hexRGB(hex).map(v => Math.round(clamp(v * k, 0, 255))); return 'rgb(' + c.join(',') + ')'; }
function drawCatIcon(cat, cx, cy, size, col) { // 图标来自 categories.js 的矢量描述（新增行业无需改代码）
  const def = Merchants.CAT[cat]; const ops = (def && def.icon) || ['O0 0 13', 'F0 0 3'];
  ctx.save(); ctx.translate(cx, cy); ctx.scale(size / 20, size / 20);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.4;
  ops.forEach(op => {
    const m = /^([MLQZOF])/.exec(op); if (!m) return;
    if (op[0] === 'O' || op[0] === 'F') { const n = op.slice(1).trim().split(/\s+/).map(Number); ctx.beginPath(); ctx.arc(n[0], n[1], n[2], 0, 6.283); if (op[0] === 'F') ctx.fill(); else ctx.stroke(); return; }
    ctx.beginPath(); const re = /([MLQZ])([^MLQZ]*)/g; let t;
    while ((t = re.exec(op))) { const n = t[2].trim() ? t[2].trim().split(/\s+/).map(Number) : []; if (t[1] === 'M') ctx.moveTo(n[0], n[1]); else if (t[1] === 'L') ctx.lineTo(n[0], n[1]); else if (t[1] === 'Q') ctx.quadraticCurveTo(n[0], n[1], n[2], n[3]); else ctx.closePath(); }
    ctx.stroke();
  });
  ctx.restore();
}
function catStyle(cat) { const d = Merchants.CAT[cat]; return (d && d.style) || { radius: 20, dash: false, pattern: 'bands' }; }
function drawStub(c, x, y, w, h, dead) { // 左侧券根：渐变 + 行业花纹 + 图标 + 行业名
  ctx.save(); rr(x, y, w, h, 12); ctx.clip();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  if (dead) { g.addColorStop(0, '#9aa3b5'); g.addColorStop(1, '#6f7889'); } else { g.addColorStop(0, c.color2 || '#ffe9a8'); g.addColorStop(1, c.color || '#ffb62e'); }
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 5;
  const pat = catStyle(c.category).pattern;
  if (pat === 'dots') { [[0.2, 0.15, 7], [0.75, 0.3, 5], [0.45, 0.85, 8], [0.85, 0.8, 4], [0.12, 0.62, 4]].forEach(a => { ctx.beginPath(); ctx.arc(x + w * a[0], y + h * a[1], a[2], 0, 6.283); ctx.fill(); }); }
  else if (pat === 'stripes') { for (let i = -2; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + i * 16, y + h); ctx.lineTo(x + i * 16 + h, y); ctx.stroke(); } }
  else { ctx.fillRect(x, y + h * 0.1, w, 5); ctx.fillRect(x, y + h * 0.9 - 5, w, 5); }
  ctx.restore();
  drawCatIcon(c.category, x + w / 2, y + h * 0.4, Math.min(w, h) * 0.3, '#ffffff');
  text(c.categoryName || '商家', x + w / 2, y + h - 11, 11, 'rgba(255,255,255,0.95)', 'center', 'bold');
}

// ---------------- 弹层：选角色 ----------------
function setBreed(id) {
  const old = breedOf(dog.breed), nb = breedOf(id);
  if (!dog.name || dog.name === old.defaultName) dog.name = nb.defaultName;   // 没改过名字 → 跟着换成新品种的默认名
  dog.breed = nb.id; saveDog(); dogFx.ear = 1; dogFx.wag = 1.2; syncScore(true);
}
function pickCard(x, y, w, h, sel) {
  const g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, 'rgba(48,80,150,0.9)'); g.addColorStop(1, 'rgba(14,28,68,0.95)');
  rr(x, y, w, h, 20); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = sel ? '#ffd666' : 'rgba(190,225,255,0.35)'; ctx.lineWidth = sel ? 3 : 1.2; ctx.stroke();
  if (sel) { rr(x + w - 30, y + 8, 22, 22, 11); ctx.fillStyle = '#ffd666'; ctx.fill(); ctx.strokeStyle = '#4a2c00'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x + w - 24.5, y + 19); ctx.lineTo(x + w - 20.5, y + 23); ctx.lineTo(x + w - 13.5, y + 14.5); ctx.stroke(); }
}
function drawPick() {
  dim(0.74);
  addHit(0, 0, W, H, () => {});
  const ty = Math.max(menu.bottom + 34, H * 0.1);
  ctx.save(); ctx.shadowColor = 'rgba(120,220,255,0.9)'; ctx.shadowBlur = 22; text(GAME_NAME, W / 2, ty, 42, '#ffffff', 'center', 'bold'); ctx.restore();
  text(GAME_NAME, W / 2, ty, 42, '#ffffff', 'center', 'bold');
  text('选一个小伙伴，和狗狗一起站在山顶看流星', W / 2, ty + 38, 14, 'rgba(255,255,255,0.82)', 'center');
  // 角色（背影）
  const gap = 14, cw = Math.min(160, (W - 48 - gap) / 2), ch = Math.min(232, H * 0.27); let y = ty + 62;
  ['boy', 'girl'].forEach((k, i) => {
    const x = W / 2 - cw - gap / 2 + i * (cw + gap), sel = charKind === k, C = Scene.CHARS[k];
    pickCard(x, y, cw, ch, sel);
    drawCharacterAt(k, x + cw / 2, y + ch - 52, ch - 74, t + i, 0);
    text(C.name, x + cw / 2, y + ch - 32, 18, '#fff', 'center', 'bold');
    text(k === 'boy' ? '活泼的小男孩' : '温柔的小女孩', x + cw / 2, y + ch - 12, 12, 'rgba(255,255,255,0.7)', 'center');
    addHit(x, y, cw, ch, () => { charKind = k; save(KEY.char, k); audio.play('sparkle'); }, true);
  });
  // 狗狗（背影坐姿）
  y += ch + 28;
  text('选一只狗狗', W / 2, y, 15, '#fff', 'center', 'bold'); y += 16;
  const dg = 10, dw = (cw * 2 + gap - dg * 2) / 3, dh = Math.min(132, H * 0.155), dx0 = W / 2 - cw - gap / 2;
  config.DOG_BREEDS.forEach((b, i) => {
    const x = dx0 + i * (dw + dg), sel = dog.breed === b.id;
    pickCard(x, y, dw, dh, sel);
    drawDogAt(b.id, x + dw / 2, y + dh - 30, dh - 46, t + i * 0.7, { ear: sel ? dogFx.ear : 0, wag: sel ? 1 : 0, jump: -1 });
    text(b.name, x + dw / 2, y + dh - 14, 14, sel ? '#ffd666' : '#fff', 'center', 'bold');
    addHit(x, y, dw, dh, () => { setBreed(b.id); audio.play('sparkle'); }, true);
  });
  y += dh + 22;
  const bw = cw * 2 + gap;
  button(W / 2 - bw / 2, y, bw, 48, pickFirst ? (charKind ? '下一步' : '先选一个小伙伴') : '完成', charKind ? 'primary' : 'plain', () => {
    if (!charKind) { toast('先选一个小伙伴'); return; }
    modal = null; if (pickFirst) { pickFirst = false; startFlow(); }
  });
  if (!pickFirst) closeX(W - 34, menu.top + 16, () => { modal = null; });
}

// ---------------- 弹层：隐私保护提示 ----------------
let privacyResolve = null, privacyDone = null;
function ensurePrivacy(done) { // done(agreed:boolean)；已同意则直接回调
  if (consent()) { done(true); return; }
  privacyDone = done;
  if (wx.requirePrivacyAuthorize) {
    try {
      wx.requirePrivacyAuthorize({ success: () => { if (privacyDone) finishPrivacy(true); }, fail: () => { if (privacyDone) finishPrivacy(false); } });
      setTimeout(() => { if (privacyDone && modal !== 'privacy') openModal('privacy'); }, 700);   // 兜底：平台没回调时用本地弹窗
      return;
    } catch (e) {}
  }
  openModal('privacy');
}
function finishPrivacy(agreed) {
  privacy = { agreed: !!agreed, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy);
  const d = privacyDone; privacyDone = null; if (modal === 'privacy') modal = null;
  if (agreed) silentLogin();
  if (d) d(!!agreed);
}
function onPrivacyChoice(agreed) { // 玩家点了弹窗按钮（必须有真实点击，微信才认可）
  if (privacyResolve) { const r = privacyResolve; privacyResolve = null; try { r(agreed ? { buttonId: 'agree-btn', event: 'agree' } : { event: 'disagree' }); } catch (e) {} }
  if (privacyDone) finishPrivacy(agreed); else { privacy = { agreed: !!agreed, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy); if (modal === 'privacy') modal = null; }
}
try {
  wx.onNeedPrivacyAuthorization && wx.onNeedPrivacyAuthorization(resolve => {
    privacyResolve = resolve; if (modal !== 'privacy') openModal('privacy');
    try { resolve({ event: 'exposureAuthorization' }); } catch (e) {}     // 告知平台：自定义隐私弹窗已曝光
  });
} catch (e) {}
function openPrivacyContract() { try { wx.openPrivacyContract({ fail: () => toast('请在 MP 后台配置隐私保护指引后查看') }); } catch (e) { toast('请在微信中查看《隐私保护指引》'); } }
function wrap(str, maxW, sz) { font(sz); const out = []; let line = ''; for (const ch of Array.from(str)) { if (ctx.measureText(line + ch).width > maxW) { out.push(line); line = ch; } else line += ch; } if (line) out.push(line); return out; }

function drawPrivacy() {
  dim(0.8);
  const cw = Math.min(W - 28, 360), ch = Math.min(H - 50, 478), x = W / 2 - cw / 2, y = Math.round((H - ch) / 2);
  addHit(0, 0, W, H, () => {});
  drawPanel({ x, y, w: cw, h: ch }, '隐私保护提示');
  const items = [
    ['昵称、头像', '你自己设置的预设头像和昵称，用于显示和好友排行榜'],
    ['年龄段（必填）', '用于判断能否展示不适合未成年人的广告；性别、兴趣为选填'],
    ['点击、使用优惠券的偏好', '只保存在你的手机本地，用来推荐更合适的优惠'],
    ['大致位置（模糊定位）', '用于推荐附近的商家，可随时关闭，不精确到街道'],
    ['好友关系链', '仅用于排行榜，由微信开放数据域处理']
  ];
  let yy = y + 62; const tx = x + 20, tw = cw - 40;
  text('征得你同意后，我们会处理以下信息：', tx, yy, 13, '#ffd666', 'left', 'bold'); yy += 24;
  items.forEach((it, i) => {
    text((i + 1) + '. ' + it[0], tx, yy, 14, '#fff', 'left', 'bold'); yy += 19;
    wrap(it[1], tw - 12, 12).forEach(l => { text(l, tx + 12, yy, 12, 'rgba(255,255,255,0.68)', 'left'); yy += 17; });
    yy += 5;
  });
  yy += 2;
  wrap('你可以拒绝：仍可正常游戏（游客模式：不上传任何信息、不做个性化推荐、不定位）。', tw, 12).forEach(l => { text(l, tx, yy, 12, '#8fe3b4', 'left'); yy += 17; });
  yy += 10;
  font(13, 'bold'); const lw = ctx.measureText('《隐私保护指引》').width;
  text('详见', tx, yy, 13, 'rgba(255,255,255,0.7)', 'left');
  text('《隐私保护指引》', tx + 34, yy, 13, '#7fc4ff', 'left', 'bold'); ctx.fillStyle = '#7fc4ff'; ctx.fillRect(tx + 34, yy + 9, lw, 1);
  addHit(tx + 30, yy - 12, lw + 10, 28, () => openPrivacyContract(), true);
  const bw = (cw - 52) / 2, by = y + ch - 66;
  button(x + 18, by, bw, 48, '拒绝，继续游戏', 'plain', () => onPrivacyChoice(false));
  button(x + 34 + bw, by, bw, 48, '同意', 'primary', () => onPrivacyChoice(true));
}

// ---------------- 弹层：昵称 + 头像 → 年龄/性别/兴趣 ----------------
function openProfile(first, kind, step) {
  pf.first = !!first; pf.editing = false; pf.busy = false; pf.step = step || 1;
  const base = (profile && !first) ? profile : null;
  pf.name = base ? base.name : RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
  pf.avatar = base ? base.avatar : ((kind || charKind) === 'girl' ? 5 : 0);
  pf.dogName = dog.name || breedOf(dog.breed).defaultName;
  pf.age = base && base.age ? base.age : ''; pf.gender = base && base.gender ? base.gender : ''; pf.interests = base && base.interests ? base.interests.slice() : [];
  openModal('profile');
}
function editProfile() { // 点 HUD：未同意隐私的先走同意流程
  if (!consent()) { ensurePrivacy(ok => { if (ok) openProfile(!profile); else toast('未同意隐私保护指引，将以游客身份游戏'); }); return; }
  openProfile(!profile);
}
function hideKb() { pf.editing = false; try { wx.hideKeyboard && wx.hideKeyboard({}); } catch (e) {} }
function showKb(target) {
  pf.editing = true; pf.kb = target || 'name';
  try { wx.showKeyboard({ defaultValue: pf.kb === 'dog' ? pf.dogName : pf.name, maxLength: pf.kb === 'dog' ? 8 : 12, multiple: false, confirmHold: false, confirmType: 'done' }); } catch (e) {}
}
try {
  wx.onKeyboardInput && wx.onKeyboardInput(r => { if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || ''; else pf.name = (r && r.value) || ''; } });
  wx.onKeyboardConfirm && wx.onKeyboardConfirm(r => { if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || pf.dogName; else pf.name = (r && r.value) || pf.name; hideKb(); } });
  wx.onKeyboardComplete && wx.onKeyboardComplete(() => { pf.editing = false; });
} catch (e) {}

function validName(n) {
  const len = nameLen(n);
  if (len < 2 || len > 12) return '昵称需要 2–12 个字';
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_·\-]+$/.test(n)) return '昵称只能包含中英文、数字和下划线';
  const bad = (config.BAD_WORDS || []).find(w => n.indexOf(w) >= 0);
  if (bad) return '昵称含有不合适的内容，请换一个';
  return '';
}
function validDogName(n) {
  const len = nameLen(n);
  if (len < 1 || len > 8) return '狗狗名字需要 1–8 个字';
  if (!/^[\u4e00-\u9fa5A-Za-z0-9_·\-]+$/.test(n)) return '狗狗名字只能包含中英文、数字和下划线';
  if ((config.BAD_WORDS || []).some(w => n.indexOf(w) >= 0)) return '狗狗名字含有不合适的内容，请换一个';
  return '';
}
function stepNext() { // 第 1 步「下一步」：检查昵称 + 狗狗名字（本地 + 云函数 security.msgSecCheck）
  if (pf.busy) return;
  const n = (pf.name || '').trim(); pf.name = n;
  const dn = (pf.dogName || '').trim(); pf.dogName = dn;
  const err = validName(n) || validDogName(dn); if (err) { toast(err); return; }
  hideKb(); pf.busy = true;
  Cloud.checkText(n).then(r => {
    if (r && r.ok === false) { pf.busy = false; toast('昵称含有不合适的内容，请换一个'); return; }
    return Cloud.checkText(dn).then(r2 => {
      pf.busy = false;
      if (r2 && r2.ok === false) { toast('狗狗名字含有不合适的内容，请换一个'); return; }
      dog.name = dn; saveDog();
      pf.step = 2; modalT = 0;
    });
  });
}
function finishProfile(skipOptional) {
  if (!pf.age) { toast('请先选择年龄段（必填）'); return; }
  const prevLoc = locOn;
  profile = { name: pf.name, avatar: pf.avatar, age: pf.age, gender: skipOptional ? '' : pf.gender, interests: skipOptional ? [] : pf.interests.slice() };
  save(KEY.profile, profile);
  modal = null; pickFirst = false; syncScore(true); audio.play('sparkle'); burst(W / 2, H * 0.3, false);
  fetchLocation();
}
function withdrawConsent() { // 撤回同意：清除本机个人信息，回到游客模式（《个人信息保护法》：撤回同意要同样便捷）
  privacy = { agreed: false, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy);
  profile = null; behavior = { cat: {}, merchant: {} }; loc = null; locState = 'off';
  try { wx.removeStorageSync(KEY.profile); wx.removeStorageSync(KEY2.behavior); } catch (e) {}
  modal = null; toast('已撤回同意，本机个人信息已清除');
}
function chipBtn(label, x, y, w, h, sel, fn) {
  rr(x, y, w, h, h / 2); ctx.fillStyle = sel ? 'rgba(255,214,102,0.95)' : 'rgba(255,255,255,0.1)'; ctx.fill();
  ctx.strokeStyle = sel ? '#ffd666' : 'rgba(190,225,255,0.4)'; ctx.lineWidth = sel ? 2 : 1; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, 13, sel ? '#4a2c00' : '#fff', 'center', sel ? 'bold' : '');
  addHit(x, y, w, h, fn, true);
}

function drawProfile() {
  dim(0.74);
  const p = panelRect(true), cx = p.x + p.w / 2;
  { const hh = Math.min(p.h, pf.step === 2 ? 640 : 610); p.y += Math.round((p.h - hh) / 2); p.h = hh; }
  addHit(0, 0, W, H, () => { if (pf.editing) hideKb(); else if (!pf.first) modal = null; });
  drawPanel(p, pf.step === 1 ? (pf.first ? '欢迎来到 ' + GAME_NAME : '修改资料') : '再告诉我们一点点');
  addHit(p.x, p.y, p.w, p.h, () => { if (pf.editing) hideKb(); });
  if (!pf.first) closeX(p.x + p.w - 26, p.y + 28, () => { hideKb(); modal = null; });
  if (pf.step === 2) return drawProfileStep2(p, cx);
  const small = p.h < 600; let y = p.y + 58;
  const pr = small ? 32 : 42; y += pr + 4;
  const rg = ctx.createRadialGradient(cx, y, pr * 0.6, cx, y, pr * 1.9); rg.addColorStop(0, 'rgba(255,214,102,0.35)'); rg.addColorStop(1, 'rgba(255,214,102,0)');
  ctx.fillStyle = rg; ctx.fillRect(cx - pr * 2, y - pr * 2, pr * 4, pr * 4);
  drawAvatarImg(pf.avatar, cx, y, pr - 2); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, y, pr, 0, 6.283); ctx.stroke();
  y += pr + 16;
  const fx = p.x + 18, fw = p.w - 36, fh = 44, dw = 64;
  rr(fx, y, fw - dw - 8, fh, 14); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
  ctx.strokeStyle = pf.editing && pf.kb === 'name' ? '#ffd666' : 'rgba(190,225,255,0.45)'; ctx.lineWidth = pf.editing && pf.kb === 'name' ? 2 : 1.2; ctx.stroke();
  const shown = pf.name ? fit(pf.name, fw - dw - 8 - 28, 17, 'bold') : '点这里输入昵称';
  text(shown + (pf.editing && pf.kb === 'name' && Math.floor(t * 2) % 2 === 0 ? '|' : ''), fx + 14, y + fh / 2 + 1, 17, pf.name ? '#fff' : 'rgba(255,255,255,0.45)', 'left', pf.name ? 'bold' : '');
  addHit(fx, y, fw - dw - 8, fh, () => showKb('name'), true);
  rr(fx + fw - dw, y, dw, fh, 14); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
  text('随机', fx + fw - dw / 2, y + fh / 2 + 1, 15, '#fff', 'center', 'bold');
  addHit(fx + fw - dw, y, dw, fh, () => { pf.name = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)]; if (pf.editing) hideKb(); }, true);
  y += fh + 16;
  text('昵称 2–12 个字，会显示在计数器和好友排行榜', cx, y, 12, 'rgba(255,255,255,0.55)', 'center'); y += small ? 14 : 18;
  // 狗狗名字（1–8 个字）
  { const B = breedOf(dog.breed), lw = 92, fh2 = 40;
    drawDogAt(dog.breed, fx + 18, y + fh2 - 4, fh2 - 4, t, { ear: 0, wag: 1, jump: -1 });
    text('我的' + B.name, fx + 38, y + fh2 / 2 + 1, 13, 'rgba(255,255,255,0.85)', 'left', 'bold');
    const ix = fx + lw, iw2 = fw - lw - dw - 8;
    rr(ix, y, iw2, fh2, 12); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
    const ed = pf.editing && pf.kb === 'dog'; ctx.strokeStyle = ed ? '#ffd666' : 'rgba(190,225,255,0.45)'; ctx.lineWidth = ed ? 2 : 1.2; ctx.stroke();
    text((pf.dogName || '给狗狗起个名字') + (ed && Math.floor(t * 2) % 2 === 0 ? '|' : ''), ix + 12, y + fh2 / 2 + 1, 15, pf.dogName ? '#fff' : 'rgba(255,255,255,0.45)', 'left', 'bold');
    addHit(ix, y, iw2, fh2, () => showKb('dog'), true);
    rr(fx + fw - dw, y, dw, fh2, 12); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
    text('默认', fx + fw - dw / 2, y + fh2 / 2 + 1, 14, '#fff', 'center', 'bold');
    addHit(fx + fw - dw, y, dw, fh2, () => { pf.dogName = B.defaultName; if (pf.editing) hideKb(); }, true);
    y += fh2 + (small ? 14 : 20); }
  const gap = 8, s = Math.min(64, (p.w - 36 - gap * 4) / 5), gx = cx - (s * 5 + gap * 4) / 2;
  [['男生头像', 0], ['女生头像', 5]].forEach(([lab, base]) => {
    text(lab, p.x + 20, y, 13, 'rgba(255,255,255,0.8)', 'left', 'bold'); y += small ? 12 : 16;
    for (let i = 0; i < 5; i++) {
      const idx = base + i, x = gx + i * (s + gap), sel = pf.avatar === idx;
      drawAvatarImg(idx, x + s / 2, y + s / 2, s / 2 - 1);
      ctx.strokeStyle = sel ? '#ffd666' : 'rgba(255,255,255,0.25)'; ctx.lineWidth = sel ? 3.2 : 1; ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2, 0, 6.283); ctx.stroke();
      if (sel) { ctx.beginPath(); ctx.arc(x + s - 6, y + s - 6, 9, 0, 6.283); ctx.fillStyle = '#ffd666'; ctx.fill(); ctx.strokeStyle = '#4a2c00'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + s - 10, y + s - 6); ctx.lineTo(x + s - 7, y + s - 3); ctx.lineTo(x + s - 2, y + s - 9); ctx.stroke(); }
      addHit(x, y, s, s, () => { pf.avatar = idx; if (pf.editing) hideKb(); audio.play('sparkle'); }, true);
    }
    y += s + (small ? 10 : 16);
  });
  button(p.x + 22, p.y + p.h - 18 - 48, p.w - 44, 48, pf.busy ? '检查中…' : '下一步', 'primary', stepNext);
}

function drawProfileStep2(p, cx) {
  const lx = p.x + 20, iw = p.w - 40; let y = p.y + 64;
  text('用来给你推荐更合适的优惠', cx, y, 13, 'rgba(255,255,255,0.8)', 'center'); y += 18;
  text('年龄段必填 · 性别和兴趣可以跳过', cx, y, 12, 'rgba(255,214,102,0.9)', 'center'); y += 26;
  // 年龄段（必填）
  text('年龄段', lx, y, 14, '#fff', 'left', 'bold'); text(' * 必填', lx + 46, y, 12, '#ff7a7a', 'left', 'bold'); y += 22;
  const ages = config.AGE_RANGES, g = 6, aw = (iw - g * (ages.length - 1)) / ages.length;
  ages.forEach((a, i) => chipBtn(a, lx + i * (aw + g), y, aw, 34, pf.age === a, () => { pf.age = a; if (a === '18以下') pf.interests = pf.interests.filter(tag => !Merchants.CATEGORIES.some(cc => cc.adultOnly && (cc.interests || []).indexOf(tag) >= 0)); }));
  y += 34 + 18;
  // 性别（选填）
  text('性别', lx, y, 14, '#fff', 'left', 'bold'); text(' 选填', lx + 32, y, 12, 'rgba(255,255,255,0.55)', 'left'); y += 22;
  const gs = config.GENDERS, gw = (iw - g * (gs.length - 1)) / gs.length;
  gs.forEach((a, i) => chipBtn(a, lx + i * (gw + g), y, gw, 34, pf.gender === a, () => { pf.gender = pf.gender === a ? '' : a; }));
  y += 34 + 18;
  // 兴趣（选填，多选）
  text('兴趣标签', lx, y, 14, '#fff', 'left', 'bold'); text(' 选填，可多选', lx + 60, y, 12, 'rgba(255,255,255,0.55)', 'left'); y += 22;
  const adultOk = pf.age && pf.age !== '18以下';
  const ins = config.INTERESTS.filter(tag => adultOk || !Merchants.CATEGORIES.some(cc => cc.adultOnly && (cc.interests || []).indexOf(tag) >= 0)), cols = 4, iwid = (iw - g * (cols - 1)) / cols;
  ins.forEach((a, i) => {
    const c = i % cols, r = Math.floor(i / cols), sel = pf.interests.indexOf(a) >= 0;
    chipBtn(a, lx + c * (iwid + g), y + r * 40, iwid, 34, sel, () => { const k = pf.interests.indexOf(a); if (k >= 0) pf.interests.splice(k, 1); else pf.interests.push(a); });
  });
  y += Math.ceil(ins.length / cols) * 40 + 8;
  // 位置开关
  rr(lx, y, iw, 44, 14); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  text('附近商家推荐', lx + 12, y + 15, 14, '#fff', 'left', 'bold'); text('使用模糊定位，可随时关闭', lx + 12, y + 33, 11, 'rgba(255,255,255,0.6)', 'left');
  const sx = lx + iw - 52, sy = y + 11; rr(sx, sy, 40, 22, 11); ctx.fillStyle = locOn ? '#3ddc97' : 'rgba(255,255,255,0.25)'; ctx.fill();
  ctx.beginPath(); ctx.arc(locOn ? sx + 29 : sx + 11, sy + 11, 9, 0, 6.283); ctx.fillStyle = '#fff'; ctx.fill();
  addHit(lx, y, iw, 44, () => { locOn = !locOn; save(KEY2.locOn, locOn); }, true);
  y += 44 + 12;
  // 隐私链接
  text('已同意', lx, y, 12, 'rgba(255,255,255,0.6)', 'left'); text('《隐私保护指引》', lx + 40, y, 12, '#7fc4ff', 'left', 'bold');
  addHit(lx + 36, y - 10, 110, 22, () => openPrivacyContract(), true);
  text('撤回同意', lx + iw, y, 12, '#ff9a9a', 'right', 'bold'); addHit(lx + iw - 64, y - 10, 70, 22, () => withdrawConsent(), true);
  // 底部按钮
  const by = p.y + p.h - 18 - 48, sw = 110;
  button(p.x + 22, by, sw, 48, '跳过选填', 'plain', () => finishProfile(true));
  button(p.x + 22 + sw + 10, by, p.w - 44 - sw - 10, 48, pf.first ? '开始数流星' : '保存', 'primary', () => finishProfile(false));
}

// ---------------- 弹层：获得优惠券 ----------------
function drawCouponPopup() {
  dim(0.62);
  const c = gotCoupon; if (!c) { modal = null; return; }
  const k = clamp(modalT / 0.35, 0, 1), sc = 0.8 + 0.2 * (1 - Math.pow(1 - k, 3)) + (k < 1 ? 0 : 0.015 * Math.sin(modalT * 3));
  const cw = Math.min(W - 56, 320), ch = c.notice ? 350 : 334, x = W / 2 - cw / 2, y = H / 2 - ch / 2 - 10;
  const th = { category: c.category, categoryName: c.categoryName, color: c.color, color2: c.color2 };
  ctx.save(); ctx.globalAlpha = k; ctx.translate(W / 2, H / 2); ctx.scale(sc, sc); ctx.translate(-W / 2, -H / 2);
  // 光晕
  const rg = ctx.createRadialGradient(W / 2, y + 60, 10, W / 2, y + 60, 220); rg.addColorStop(0, 'rgba(255,214,102,0.5)'); rg.addColorStop(1, 'rgba(255,214,102,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, y - 150, W, 420);
  // 票券
  const g = ctx.createLinearGradient(0, y, 0, y + ch); g.addColorStop(0, '#fffaf0'); g.addColorStop(1, c.color2 || '#ffd36b');
  rr(x, y, cw, ch, catStyle(c.category).radius); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = c.color; ctx.lineWidth = 3; if (catStyle(c.category).dash) ctx.setLineDash([8, 4]); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(W / 2, y, 30, 0, 6.283); ctx.fillStyle = c.color; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
  drawCatIcon(c.category, W / 2, y + 1, 17, '#fff');
  const ny = y + 150; ctx.fillStyle = 'rgba(8,16,46,0.9)'; ctx.beginPath(); ctx.arc(x, ny, 11, 0, 6.283); ctx.arc(x + cw, ny, 11, 0, 6.283); ctx.fill();
  ctx.setLineDash([6, 5]); ctx.strokeStyle = 'rgba(160,100,10,0.55)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x + 18, ny); ctx.lineTo(x + cw - 18, ny); ctx.stroke(); ctx.setLineDash([]);
  text('恭喜获得' + (c.typeName || '优惠券') + '！', W / 2, y + 56, 19, shade(c.color, 0.5), 'center', 'bold');
  tag('广告', x + cw - 40, y + 20, shade(c.color, 0.6), 11);
  text(fit(c.merchantName, cw - 40, 16, 'bold') , W / 2, y + 88, 16, shade(c.color, 0.55), 'center', 'bold');
  text(fit(c.title, cw - 30, 36, 'bold'), W / 2, y + 122, 36, shade(c.color, 0.78), 'center', 'bold');
  text(fit(c.desc, cw - 40, 13), W / 2, ny + 26, 13, '#7a5a2a', 'center');
  text('适用：' + (c.scenes || ['堂食']).join(' · '), W / 2, ny + 46, 12, shade(c.color, 0.55), 'center', 'bold');
  text('有效期至 ' + fmtDate(c.expireAt), W / 2, ny + 66, 13, '#7a5a2a', 'center');
  if (c.notice) text(c.notice, W / 2, ny + 86, 11, '#a0402a', 'center', 'bold');
  if (c.isExample) tag('示例数据', W / 2 - 30, ny + (c.notice ? 106 : 88), shade(c.color, 0.5), 12);
  text('已放入背包', W / 2, y + ch - 62 + (c.isExample ? 0 : -6), 13, '#3a9d6a', 'center', 'bold');
  button(x + 18, y + ch - 52, (cw - 48) / 2, 40, '继续看星', 'plain', () => { modal = null; });
  const bx = x + 30 + (cw - 48) / 2; // 次按钮
  button(bx, y + ch - 52, (cw - 48) / 2, 40, '去背包看看', 'primary', () => { bagScroll = 0; detailUid = c.uid; openModal('bag'); });
  ctx.restore();
}

// ---------------- 弹层：背包 / 详情 ----------------
const qrCache = {};
function qrMatrix(code) {
  if (qrCache[code]) return qrCache[code];
  const q = qrcode(0, 'M'); q.addData(config.QR_PREFIX + code); q.make();
  const n = q.getModuleCount(), m = [];
  for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); m.push(row); }
  return (qrCache[code] = m);
}
function drawQR(code, x, y, size, dimmed) {
  const m = qrMatrix(code), n = m.length, pad = 8, cs = (size - pad * 2) / n;
  rr(x, y, size, size, 10); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.fillStyle = dimmed ? '#8d96a8' : '#0d1b3a';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) ctx.fillRect(x + pad + c * cs, y + pad + r * cs, Math.ceil(cs), Math.ceil(cs));
}
function redeemDemo(c) { recordBehavior(c, 3); c.status = 'used'; c.usedAt = Date.now(); save(KEY.bag, bag); audio.play('chime'); toast('演示：商家已扫码核销'); }
function useCoupon(c) {
  const s = statusOf(c);
  if (s !== 'unused') { toast('该券' + STATUS_TXT[s] + '，无法使用'); return; }
  recordBehavior(c, 2);   // 行为推断：去点单使用
  const sc = c.scenes || ['堂食'], delivery = sc.indexOf('外卖') >= 0 && (sc.length === 1 || !c.path);
  if (sc.indexOf('外卖') >= 0) { try { wx.setClipboardData({ data: c.code, success: () => {}, fail: () => {} }); toast('券码已复制，到下单页粘贴使用'); } catch (e) {} }   // 外卖没有扫码环节：复制券码，商家系统/店员通过核销接口验证
  try {
    wx.navigateToMiniProgram({ appId: c.appId, path: (sc.length === 1 && sc[0] === '外卖' && c.deliveryPath) ? c.deliveryPath : c.path, extraData: { couponCode: c.code }, envVersion: 'release', fail: () => toast('暂时无法跳转（示例商家的 appId 是占位符）') });
  } catch (e) { toast('当前环境不支持跳转'); }
}

function drawBag() {
  dim(0.7);
  const detail = detailUid && bag.find(c => c.uid === detailUid);
  if (detail) return drawDetail(detail);
  detailUid = null;
  const p = panelRect(false);
  addHit(0, 0, W, H, () => { modal = null; });
  drawPanel(p, '我的背包');
  addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = null; });
  text((bag.length ? '共 ' + bag.length + ' 张 · 点击查看券码' : '') + (dog.name ? (bag.length ? ' · ' : '') + dog.name + '陪你一起收集' : ''), p.x + p.w / 2, p.y + 52, 12, 'rgba(255,255,255,0.6)', 'center');
  const ax = p.x + 12, ay = p.y + 68, aw = p.w - 24, ah = p.h - 68 - 14;
  if (!bag.length) {
    text('背包空空如也', W / 2, p.y + p.h / 2 - 20, 18, '#fff', 'center', 'bold');
    text('点亮带「广告」标的金色流星，', W / 2, p.y + p.h / 2 + 12, 13, 'rgba(255,255,255,0.7)', 'center');
    text('就能把商家优惠券收进背包', W / 2, p.y + p.h / 2 + 32, 13, 'rgba(255,255,255,0.7)', 'center');
    return;
  }
  const CH = 88, GAP = 10, content = bag.length * (CH + GAP) - GAP;
  bagScroll = clamp(bagScroll, 0, Math.max(0, content - ah));
  ctx.save(); ctx.beginPath(); ctx.rect(ax, ay, aw, ah); ctx.clip();
  bag.forEach((c, i) => {
    const y = ay + i * (CH + GAP) - bagScroll; if (y > ay + ah || y + CH < ay) return;
    const s = statusOf(c), dead = s !== 'unused';
    ctx.globalAlpha = dead ? 0.62 : 1;
    const g = ctx.createLinearGradient(ax, 0, ax + aw, 0); g.addColorStop(0, hexA(c.color, dead ? 0.12 : 0.34)); g.addColorStop(1, 'rgba(255,255,255,0.07)');
    rr(ax, y, aw, CH, Math.min(26, Math.round(catStyle(c.category).radius * 0.75))); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = hexA(c.color, dead ? 0.3 : 0.85); ctx.lineWidth = 1.4;
    if (catStyle(c.category).dash) ctx.setLineDash([6, 3]); ctx.stroke(); ctx.setLineDash([]);
    drawStub(c, ax + 8, y + 8, 62, CH - 16, dead);
    const tx = ax + 82, tw = aw - 82 - 12;
    const nm = fit(c.merchantName, tw - 40, 14, 'bold'); text(nm, tx, y + 22, 14, '#fff', 'left', 'bold');
    font(14, 'bold'); const w1 = ctx.measureText(nm).width; tag('广告', tx + w1 + 6, y + 22, '#ffd666', 10);
    text(fit(c.title, tw - 70, 20, 'bold'), tx, y + 45, 20, dead ? '#cfd6e3' : '#ffd666', 'left', 'bold');
    text('适用：' + (c.scenes || ['堂食']).join(' · '), tx, y + 65, 11, dead ? 'rgba(255,255,255,0.5)' : '#9ee6ff', 'left');
    text((c.typeName || '优惠券') + ' · 有效期至 ' + fmtDate(c.expireAt).slice(2), tx, y + 79, 11, 'rgba(255,255,255,0.62)', 'left');
    chip(STATUS_TXT[s], ax + aw - 44, y + 50, STATUS_COL[s]);
    ctx.globalAlpha = 1;
    // 点击区域限定在可视列表内
    const hy = Math.max(y, ay), hb = Math.min(y + CH, ay + ah); if (hb > hy) addHit(ax, hy, aw, hb - hy, () => { detailUid = c.uid; }, true);
  });
  ctx.restore();
  if (content > ah) { // 滚动条
    const bh = Math.max(30, ah * ah / content), by = ay + (ah - bh) * (bagScroll / (content - ah));
    rr(p.x + p.w - 7, by, 3, bh, 1.5); ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fill();
  }
}

function drawDetail(c) {
  const p = panelRect(true), s = statusOf(c), dead = s !== 'unused';
  addHit(0, 0, W, H, () => { modal = null; });
  drawPanel(p, null);
  { // 行业主题色标题栏
    const hg = ctx.createLinearGradient(p.x, 0, p.x + p.w, 0); hg.addColorStop(0, dead ? '#6f7889' : c.color); hg.addColorStop(1, dead ? '#9aa3b5' : (c.color2 || c.color));
    ctx.beginPath(); ctx.moveTo(p.x, p.y + 56); ctx.lineTo(p.x, p.y + 24); ctx.arcTo(p.x, p.y, p.x + 24, p.y, 24); ctx.lineTo(p.x + p.w - 24, p.y); ctx.arcTo(p.x + p.w, p.y, p.x + p.w, p.y + 24, 24); ctx.lineTo(p.x + p.w, p.y + 56); ctx.closePath();
    ctx.fillStyle = hg; ctx.fill(); text('优惠券详情', p.x + p.w / 2, p.y + 30, 19, '#fff', 'center', 'bold');
  }
  addHit(p.x, p.y, p.w, p.h, () => {});
  // 返回
  rr(p.x + 12, p.y + 14, 58, 32, 16); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
  text('‹ 返回', p.x + 41, p.y + 31, 14, '#fff', 'center', 'bold'); addHit(p.x + 6, p.y + 8, 70, 44, () => { detailUid = null; }, true);
  closeX(p.x + p.w - 26, p.y + 30, () => { modal = null; });
  const cx = p.x + p.w / 2; let y = p.y + 72;
  // 商家名 + 标签
  const nm = fit(c.merchantName, p.w - 150, 18, 'bold'); font(18, 'bold'); const nw = ctx.measureText(nm).width;
  const tagsW = 40 + (c.isExample ? 66 : 0), sx = cx - (nw + 8 + tagsW) / 2 + 16;
  ctx.beginPath(); ctx.arc(sx - 20, y, 15, 0, 6.283); ctx.fillStyle = dead ? '#7b8496' : c.color; ctx.fill(); drawCatIcon(c.category, sx - 20, y, 9.5, '#fff');
  text(nm, sx, y, 18, '#fff', 'left', 'bold');
  let tx = sx + nw + 8; tx += tag('广告', tx, y, '#ffd666', 11) + 6; if (c.isExample) tag('示例数据', tx, y, 'rgba(255,255,255,0.65)', 11);
  y += 36; text(fit(c.title, p.w - 40, 30, 'bold'), cx, y, 30, dead ? '#cfd6e3' : '#ffd666', 'center', 'bold');
  y += 24; text((c.categoryName ? c.categoryName + ' · ' : '') + (c.typeName || '优惠券'), cx, y, 13, c.type === 'voucher' ? '#9ee6ff' : '#ffb3d1', 'center', 'bold');
  y += 22; text(fit(c.desc, p.w - 30, 12), cx, y, 12, 'rgba(255,255,255,0.7)', 'center');
  y += 18; text('适用：' + (c.scenes || ['堂食']).join(' · '), cx, y, 12, '#9ee6ff', 'center', 'bold');
  // 二维码
  const qs = clamp(p.h - 450, 104, 184); y += 18; const qx = cx - qs / 2;
  ctx.save(); ctx.globalAlpha = dead ? 0.55 : 1; drawQR(c.code, qx, y, qs, dead); ctx.restore();
  if (dead) {
    ctx.save(); ctx.translate(cx, y + qs / 2); ctx.rotate(-0.3); const lab = STATUS_TXT[s]; font(34, 'bold'); const lw = ctx.measureText(lab).width + 24;
    ctx.strokeStyle = STATUS_COL[s]; ctx.lineWidth = 4; rr(-lw / 2, -26, lw, 52, 8); ctx.stroke(); text(lab, 0, 1, 34, STATUS_COL[s], 'center', 'bold'); ctx.restore();
  }
  y += qs + 22;
  // 券码（逐字绘制以获得字间距）
  const code = c.code; font(17, 'bold'); const step = 11.4; let sx2 = cx - (code.length * step) / 2 + step / 2;
  for (let i = 0; i < code.length; i++) text(code[i], sx2 + i * step, y, 17, '#fff', 'center', 'bold');
  y += 28; chip(STATUS_TXT[s], cx - 62, y, STATUS_COL[s]); text('有效期至 ' + fmtDate(c.expireAt), cx + 14, y + 1, 13, 'rgba(255,255,255,0.78)', 'left');
  if (c.usedAt) { y += 24; text('核销时间 ' + fmtDate(c.usedAt), cx, y, 12, 'rgba(255,255,255,0.55)', 'center'); }
  y += 24; const dOnly = (c.scenes || []).length === 1 && c.scenes[0] === '外卖';
  text(dOnly ? '外卖券：复制券码，在商家外卖下单页输入' : '到店出示二维码，商家扫码核销', cx, y, 12, 'rgba(255,255,255,0.55)', 'center');
  if (c.notice) text(c.notice, cx, y + 17, 11, '#ffb3a0', 'center', 'bold');
  // 底部按钮
  const bw = p.w - 44, bx = p.x + 22, demoY = p.y + p.h - 18 - 40, mainY = demoY - 10 - 46;
  button(bx, mainY, bw, 46, dOnly ? '复制券码并去外卖下单' : '去点单使用', dead ? 'plain' : 'primary', () => useCoupon(c));
  button(bx, demoY, bw, 40, '模拟商家核销（仅演示）', 'demo', () => { if (statusOf(c) === 'unused') redeemDemo(c); else toast('该券' + STATUS_TXT[s]); });
}

// ---------------- 弹层：好友排行榜（开放数据域） ----------------
function openRank() {
  if (!consent() || !profile) { ensurePrivacy(ok => { if (ok && profile) openRank(); else if (ok) openProfile(true); else toast('好友排行榜需要同意隐私保护指引'); }); return; }
  openModal('rank');
  rankArea = null; syncScore(true);
}
function drawRank() {
  dim(0.7);
  const p = panelRect(false);
  addHit(0, 0, W, H, () => { modal = null; });
  drawPanel(p, '好友排行榜');
  addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = null; });
  text('按累计流星数排名', p.x + p.w / 2, p.y + 52, 12, 'rgba(255,255,255,0.6)', 'center');
  const a = { x: p.x + 12, y: p.y + 68, w: p.w - 24, h: p.h - 68 - 40 };
  text('仅展示同样在玩的微信好友 · 无需授权头像昵称', p.x + p.w / 2, p.y + p.h - 20, 11, 'rgba(255,255,255,0.45)', 'center');
  if (!openCtx) { text('请在微信中打开查看好友排行榜', W / 2, p.y + p.h / 2, 14, 'rgba(255,255,255,0.7)', 'center'); return; }
  if (!rankArea) {
    rankArea = a; const sc = openCtx.canvas;
    sc.width = Math.round(a.w * K); sc.height = Math.round(a.h * K);
    openCtx.postMessage({ type: 'showRank', width: a.w, height: a.h });
  }
  ctx.drawImage(openCtx.canvas, a.x, a.y, a.w, a.h);
}

// ---------------- 主循环 ----------------
function frame() {
  const now = Date.now(); let dt = Math.min(0.05, (now - last) / 1000); last = now;
  t += dt; playTime += dt; blinkT -= dt; if (blinkT < -0.14) blinkT = rand(2.5, 5);
  modalT += dt;
  const live = modal === null || modal === 'pick' || modal === 'profile' || modal === 'privacy';
  if (live) updateMeteors(dt);
  updateDog(dt);
  updateFx(dt);
  if (dirtySync && Date.now() - lastSync > 4000) syncScore(false);

  hits = [];
  ctx.setTransform(K, 0, 0, K, 0, 0);
  scene.drawSky(ctx, t);
  scene.drawAurora(ctx, t);
  drawMeteors();
  land.draw(ctx, t, IMG);
  drawCharacter();
  drawFx();
  if (modal !== 'pick' && !(modal === 'privacy' && !profile) && !(modal === 'profile' && pf.first)) drawHud();
  if (modal === 'pick') drawPick();
  else if (modal === 'privacy') drawPrivacy();
  else if (modal === 'profile') drawProfile();
  else if (modal === 'coupon') drawCouponPopup();
  else if (modal === 'bag') drawBag();
  else if (modal === 'rank') drawRank();
  requestAnimationFrame(frame);
}

// ---------------- 触摸 ----------------
let touch = null;
wx.onTouchStart(e => {
  const p = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]); if (!p) return;
  touch = { x: p.clientX, y: p.clientY, ly: p.clientY, moved: false, consumed: false };
  if (modal === null) {
    const onBtn = hits.some(h => h.btn && inRect(h, touch.x, touch.y));
    if (!onBtn) { const m = hitMeteor(touch.x, touch.y); if (m) { catchMeteor(m); touch.consumed = true; } }
  }
});
wx.onTouchMove(e => {
  const p = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]); if (!p || !touch) return;
  if (Math.hypot(p.clientX - touch.x, p.clientY - touch.y) > 9) touch.moved = true;
  if (touch.moved) {
    const dy = p.clientY - touch.ly;
    if (modal === 'bag' && !detailUid) bagScroll -= dy;
    else if (modal === 'rank' && openCtx) openCtx.postMessage({ type: 'scrollBy', dy: -dy });
  }
  touch.ly = p.clientY;
});
wx.onTouchEnd(() => {
  const tc = touch; touch = null;
  if (!tc || tc.consumed || tc.moved) return;
  for (let i = hits.length - 1; i >= 0; i--) if (inRect(hits[i], tc.x, tc.y)) { hits[i].fn(); return; }
  if (modal === null) ripples.push({ x: tc.x, y: tc.y, r: 4, a: 0.35, col: '200,230,255' });
});

try {
  wx.onHide && wx.onHide(() => { syncScore(true); audio.pauseAll(); });
  wx.onShow && wx.onShow(() => { audio.resume(); last = Date.now(); });
} catch (e) {}

// 开局先放几颗流星，画面立刻有内容
for (let i = 0; i < 4; i++) spawnMeteor({ adv: rand(0.6, 2.2), quiet: true });
if (consent()) fetchLocation();   // 已同意过的玩家：启动时取一次模糊位置
startFlow();
syncScore(true);
audio.start();
frame();

// 供 H5 预览/自动化截图调试使用（小游戏里无副作用）
try {
  const g = (typeof globalThis !== 'undefined') ? globalThis : (typeof window !== 'undefined' ? window : {});
  g.__meteorGame = {
    spawnCoupon: () => spawnMeteor({ coupon: true, adv: 1.2 }),
    startShower, get meteors() { return meteors; }, get state() { return { total, bagLen: bag.length, modal, shower: shower.on }; },
    setChar: k => { charKind = k; save(KEY.char, k); modal = null; }, openBag: () => { bagScroll = 0; detailUid = null; openModal('bag'); }, openRank,
    calm: () => { shower.next = playTime + 1e6; },
    giveSet: () => { // 演示/截图用：每个商家的每种券各发一张，并把其中一张设为已使用、一张设为已过期
      const out = []; merchantList.forEach(m => m.coupons.forEach(cp => out.push(Merchants.pickCoupon([Object.assign({}, m, { coupons: [cp] })], { age: '25-34', isMinor: false, time: { hour: 12, dow: 3 } }))));
      out.splice(0, out.length, ...out.filter(Boolean));
      bag = [0, 5, 4, 1, 6, 7].map(i => out[i]).filter(Boolean); bag.forEach((c, i) => { c.gotAt -= i * 1000; }); bag[3].status = 'used'; bag[3].usedAt = Date.now() - 3600000; bag[5].expireAt = Date.now() - 86400000; save(KEY.bag, bag);
    },
    openProfile, setProfile: (n, a, age, gender, interests) => { profile = { name: n, avatar: a, age: age || '25-34', gender: gender || '', interests: interests || [] }; save(KEY.profile, profile); },
    dogCatch: () => { dogFx.nextCatch = playTime; }, setBreed, get dog() { return dog; }, get dogJump() { return dogFx.jump; },
    popup: i => { gotCoupon = bag[i || 0]; openModal('coupon'); },
    setHour: (h, dow) => { Merchants.setDebugTime(h == null ? null : { hour: h, dow: dow == null ? 3 : dow }); }, get timeNow() { return Merchants.bjTime(); },
    openPrivacy: () => openModal('privacy'), startFlow, consent, get ctx() { return playerCtx(); }, get locState() { return locState; }, get behavior() { return behavior; },
    agree: () => { privacy = { agreed: true, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy); },
    setLocOn: v => { locOn = !!v; save(KEY2.locOn, locOn); }, fetchLocation, get merchants() { return merchantList; }, pickCoupon: () => Merchants.pickCoupon(merchantList, playerCtx()), step2: () => { openProfile(true, null, 2); },
    openDetail: i => { detailUid = bag[i || 0].uid; openModal('bag'); }, openPick: () => { pickFirst = false; openModal('pick'); }
  };
} catch (e) {}
