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
        setTimeout(() => { try { wishSync(); } catch (e) {} }, 0);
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

// ---------------- 远程参数（gameconfig.js：云数据库 game_config，启动时 + 每 10 分钟拉取，失败用本地缓存/默认值）----------------
const GameCfg = require('./gameconfig.js');
let GC = GameCfg.merge(GameCfg.DEFAULTS, load('meteor_game_config', null));
function refreshConfig() {
  Cloud.getConfig().then(r => { if (r && r.ok && r.config) { GC = GameCfg.merge(GameCfg.DEFAULTS, r.config); save('meteor_game_config', r.config); } });
}
refreshConfig(); setInterval(refreshConfig, 10 * 60 * 1000);

// ---------------- 流星雨 ----------------
const shower = { on: false, left: 0, dir: 1, ang: 40, coupons: 0, next: 0, banner: 0 };
function inDailyWindow() {
  const w = GC.dailyWindow; if (!w) return false;
  const d = new Date(Date.now() + 8 * 3600000);   // 北京时间
  const hh = d.getUTCHours() + d.getUTCMinutes() / 60;
  return hh >= w.startHour && hh < w.endHour;
}
function bjDay() { const d = new Date(Date.now() + 8 * 3600000); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); }
function scheduleShower(first) {
  const iv = GC.shower.intervalSec;
  shower.next = playTime + (first && inDailyWindow() ? rand(20, 60) : rand(iv[0], iv[1]));
}
function startShower(force) {
  if (!force) {   // 默认：每天只在 20–21 点窗口里来 1 场（最多 size 颗）；窗口外按 randomChance（默认 0，不来）
    const win = inDailyWindow();
    const ok = win ? (GC.shower.daily && load('meteor_shower_day', '') !== bjDay()) : Math.random() < (GC.shower.randomChance || 0);
    if (!ok) { scheduleShower(); return; }
    if (win) save('meteor_shower_day', bjDay());
  }
  shower.on = true; shower.left = GC.shower.size; shower.dir = Math.random() < 0.5 ? 1 : -1;
  shower.ang = rand(32, 52); shower.coupons = 0; shower.banner = 0; shower.spawnT = 0;
  audio.play('whoosh');
}
scheduleShower(true);
// 纯装饰的背景小流星：又细又淡、不能点、不计数，让天空保持「活着」
let decor = [], decorT = 1;
function updateDecor(dt) {
  decorT -= dt;
  if (decorT <= 0) {
    decorT = rand(0.4, 1.6) * 60 / Math.max(1, GC.decorPerMin);
    const dir = Math.random() < 0.5 ? 1 : -1, ang = rand(20, 50) * Math.PI / 180, sp = rand(320, 520);
    decor.push({ x: rand(0.05, 0.95) * W, y: rand(0.03, 0.42) * H, vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, len: rand(28, 60), life: rand(0.35, 0.7), age: 0 });
  }
  for (const d of decor) { d.age += dt; d.x += d.vx * dt; d.y += d.vy * dt; }
  decor = decor.filter(d => d.age < d.life);
}
function drawDecor() {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (const d of decor) {
    const k = Math.sin(Math.PI * d.age / d.life), sp = Math.hypot(d.vx, d.vy);
    const tx = d.x - d.vx / sp * d.len, ty = d.y - d.vy / sp * d.len;
    const g = ctx.createLinearGradient(d.x, d.y, tx, ty); g.addColorStop(0, 'rgba(220,235,255,' + (0.55 * k) + ')'); g.addColorStop(1, 'rgba(220,235,255,0)');
    ctx.strokeStyle = g; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(tx, ty); ctx.stroke();
  }
  ctx.restore();
}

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
  const win = inDailyWindow(), p = win ? GC.dailyWindow.couponRatio : GC.couponRatio, pity = win ? GC.dailyWindow.couponPity : GC.couponPity;
  if (Math.random() < p || sinceCoupon >= pity) { sinceCoupon = 0; if (shower.on) shower.coupons++; return true; }
  return false;
}

function updateMeteors(dt) {
  if (shower.on) {
    shower.banner += dt; shower.spawnT -= dt;
    while (shower.spawnT <= 0 && shower.left > 0) {   // 一场 size 颗，约每秒 ratePerSec 颗
      shower.spawnT += rand(0.6, 1.4) / Math.max(0.1, GC.shower.ratePerSec); shower.left--;
      spawnMeteor({ dir: shower.dir, ang: shower.ang + rand(-5, 5), speed: rand(200, 320), small: true, quiet: true, coupon: nextIsCoupon() });
    }
    if (shower.left <= 0) { shower.on = false; shower.bannerOut = 1.2; scheduleShower(); }
  } else {
    if (shower.bannerOut > 0) shower.bannerOut -= dt;
    if (playTime >= shower.next) startShower();
    nextSpawn -= dt;
    if (nextSpawn <= 0) {
      const iv = GC.spawnIntervalSec, mult = inDailyWindow() ? Math.max(1, GC.dailyWindow.spawnMult || 1) : 1;
      nextSpawn = rand(iv[0], iv[1]) / mult;
      if (meteors.length < GC.maxOnScreen) {
        const cp = nextIsCoupon();
        if (!cp && dogDue()) dogLaunch();          // 狗狗到点：这颗普通流星改成从狗狗头顶低空飞过（占用预算，不额外加流星）
        else spawnMeteor({ coupon: cp });
      }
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
let tapTimes = [];
function catchMeteor(m) {
  const now = Date.now(); tapTimes = tapTimes.filter(x => now - x < 1000);
  if (tapTimes.length >= GC.maxTapPerSec) return;   // 防作弊：超过人手速率（默认每秒 8 次）的点击不计数
  tapTimes.push(now);
  m.dead = true; lookAt(m.x);
  burst(m.x, m.y, m.coupon);
  total++; bump = 1; save(KEY.total, total); dirtySync = true; onTotalChanged();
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
function dogDue() { return config.DOG_HELPER.enabled && modal === null && !dogFx.target && dogFx.jump < 0 && playTime >= dogFx.nextCatch; }
function dogLaunch() {
  const P = dogPos(), dir = Math.random() < 0.5 ? 1 : -1, ang = rand(28, 40) * Math.PI / 180, sp = 210, T0 = 1.9;
  const tx = P.x, ty = P.y - P.h * 2.1;
  const m = { x: tx - dir * Math.cos(ang) * sp * T0, y: ty - Math.sin(ang) * sp * T0, vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, dir, ang, len: 90, r: 3.6,
    coupon: false, age: 0, col: [255, 255, 255], dead: false, alpha: 1, dogT: T0 };
  meteors.push(m); dogFx.target = m; audio.play('whoosh');
}
function scheduleDogCatch() { const r = (typeof GC !== 'undefined' && GC.dogIntervalSec) || config.DOG_HELPER.intervalSec; dogFx.nextCatch = playTime + rand(r[0], r[1]); }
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
      total++; bump = 1; save(KEY.total, total); dirtySync = true; dogFx.wag = 2.2; onTotalChanged();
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

function iconBtn(cx, cy, w, h, label, kind, onTap, badge, opt) {
  const x = cx - w / 2, y = cy - h / 2; opt = opt || {};
  if (opt.glow) { const k = 0.5 + 0.5 * Math.sin(t * 5); ctx.save(); ctx.shadowColor = 'rgba(255,220,120,' + (0.6 + 0.4 * k) + ')'; ctx.shadowBlur = 16 + 10 * k; rr(x, y, w, h, 16); ctx.fillStyle = 'rgba(255,214,102,' + (0.35 + 0.25 * k) + ')'; ctx.fill(); ctx.restore(); }
  ctx.save(); if (opt.dim) ctx.globalAlpha = 0.55;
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
  } else if (kind === 'wish') {   // 星星 + 小光点
    ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 4.2 : 10, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(ix - 2 + Math.cos(a) * r, iy + 2 + Math.sin(a) * r); } ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(ix + 10, iy - 8, 1.8, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(ix + 12, iy + 2, 1.2, 0, 6.283); ctx.fill();
  } else if (kind === 'share') {
    ctx.beginPath(); ctx.arc(ix - 8, iy + 1, 3.2, 0, 6.283); ctx.arc(ix + 8, iy - 6, 3.2, 0, 6.283); ctx.arc(ix + 8, iy + 8, 3.2, 0, 6.283); ctx.fill();
    ctx.beginPath(); ctx.moveTo(ix - 8, iy + 1); ctx.lineTo(ix + 8, iy - 6); ctx.moveTo(ix - 8, iy + 1); ctx.lineTo(ix + 8, iy + 8); ctx.stroke();
  }
  ctx.restore();
  text(label, cx, y + h - 13, 12, '#ffffff', 'center', 'bold');
  ctx.restore();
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

  // 底部按钮行（5 个：背包 / 排行榜 / 许愿 / 换角色 / 分享，分享稍窄）
  const gap = 7, bw = Math.min(70, (W - 24 - gap * 4) / 4.75), sw2 = bw * 0.75, bh2 = 56, rowW = bw * 4 + sw2 + gap * 4;
  const cy = H - safeBottom - 14 - bh2 / 2; let cx = W / 2 - rowW / 2 + bw / 2;
  const bagN = bag.filter(c => statusOf(c) === 'unused').length, wl = wq().left;
  iconBtn(cx, cy, bw, bh2, '背包', 'bag', () => { bagScroll = 0; detailUid = null; openModal('bag'); }, bagN || 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '排行榜', 'rank', () => openRank(), 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '许愿', 'wish', () => openWish(), wl || 0, { dim: wl <= 0, glow: wishGlow > 0 }); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '换角色', 'char', () => { pickFirst = false; openModal('pick'); }, 0); cx += bw / 2 + gap + sw2 / 2;
  iconBtn(cx, cy, sw2, bh2, '分享', 'share', () => shareGame(), 0);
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
  wx.onKeyboardInput && wx.onKeyboardInput(r => { if (modal === 'wish') { wf.text = (r && r.value) || ''; return; } if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || ''; else pf.name = (r && r.value) || ''; } });
  wx.onKeyboardConfirm && wx.onKeyboardConfirm(r => { if (modal === 'wish') { wf.text = (r && r.value) || wf.text; hideWishKb(); return; } if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || pf.dogName; else pf.name = (r && r.value) || pf.name; hideKb(); } });
  wx.onKeyboardComplete && wx.onKeyboardComplete(() => { pf.editing = false; wf.editing = false; });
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
  text('换一个', fx + fw - dw / 2, y + fh / 2 + 1, 15, '#fff', 'center', 'bold');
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
  // 愿望瓶入口（左上）+ 幸运儿通知
  rr(p.x + 14, p.y + 16, 66, 26, 13); ctx.fillStyle = 'rgba(255,214,102,0.16)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,102,0.6)'; ctx.lineWidth = 1; ctx.stroke();
  text('愿望瓶', p.x + 47, p.y + 29.5, 12, '#ffe9a8', 'center', 'bold');
  addHit(p.x + 8, p.y + 10, 78, 38, () => openBottle('bag'), true);
  if (wishSt.myWin && wishSt.winSeen !== wishSt.myWin.period) { ctx.fillStyle = '#ff5a5f'; ctx.beginPath(); ctx.arc(p.x + 78, p.y + 18, 4.5, 0, 6.283); ctx.fill(); }
  text((bag.length ? '共 ' + bag.length + ' 张 · 点击查看券码' : '') + (dog.name ? (bag.length ? ' · ' : '') + dog.name + '陪你一起收集' : ''), p.x + p.w / 2, p.y + 52, 12, 'rgba(255,255,255,0.6)', 'center');
  let ay0 = 68;
  if (wishSt.myWin) {
    rr(p.x + 12, p.y + 66, p.w - 24, 34, 12); ctx.fillStyle = 'rgba(255,214,102,0.2)'; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1; ctx.stroke();
    text('你的愿望被选为本周幸运儿 · 去愿望瓶查看 ›', p.x + p.w / 2, p.y + 83, 13, '#ffd666', 'center', 'bold');
    addHit(p.x + 12, p.y + 66, p.w - 24, 34, () => openBottle('bag'), true); ay0 = 110;
  }
  const ax = p.x + 12, ay = p.y + ay0, aw = p.w - 24, ah = p.h - ay0 - 14;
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
  updateWish(dt);
  updateDecor(dt);
  updateFx(dt);
  if (dirtySync && Date.now() - lastSync > 4000) syncScore(false);

  hits = [];
  ctx.setTransform(K, 0, 0, K, 0, 0);
  scene.drawSky(ctx, t);
  scene.drawAurora(ctx, t);
  drawDecor();
  drawMeteors();
  land.draw(ctx, t, IMG);
  drawCharacter();
  drawWishFx();
  drawFx();
  if (modal !== 'pick' && !(modal === 'privacy' && !profile) && !(modal === 'profile' && pf.first)) drawHud();
  if (modal === 'pick') drawPick();
  else if (modal === 'privacy') drawPrivacy();
  else if (modal === 'profile') drawProfile();
  else if (modal === 'coupon') drawCouponPopup();
  else if (modal === 'bag') drawBag();
  else if (modal === 'rank') drawRank();
  else if (modal === 'wish') drawWishPanel();
  else if (modal === 'bottle') drawBottle();
  else if (modal === 'wall') drawWall();
  else if (modal === 'rules') drawRules();
  requestAnimationFrame(frame);
}

// ======================= 许愿 / 愿望瓶 / 许愿墙（v1.2）=======================
const Wish = require('./wish.js');
const WCFG = config.WISH;
let wishSt = load('meteor_wish', null);
if (!wishSt || typeof wishSt.used !== 'number') wishSt = { used: 0, seenEarned: Wish.earnedFor(total), list: [], myWin: null, winSeen: '' };
function saveWish() { save('meteor_wish', wishSt); }
function wq() { return Wish.quota(total, wishSt.used); }
const wf = { text: '', isPublic: WCFG.publicDefault, busy: false, editing: false };
let wishGlow = 0, wishAnim = null, bigMeteors = [], wallData = null, wallLoading = false, wallScroll = 0, bottleScroll = 0, rulesScroll = 0;
let confirmKey = '', confirmT = 0, wishBack = null, rulesBack = 'wall';
function onTotalChanged() { // 流星数变化（玩家点中 / 狗狗接住）→ 检查是否到达新的许愿里程碑
  const e = Wish.earnedFor(total);
  if (e > wishSt.seenEarned) { wishSt.seenEarned = e; saveWish(); milestoneFx(); }
}
function milestoneFx() { // 里程碑：一颗更大的金白色许愿流星划过 + 轻柔铃声 + 许愿按钮发光（天空不出现任何文字）
  bigMeteors.push({ t: 0, dur: 2.6, ax: -90, ay: H * 0.05, bx: W + 90, by: H * 0.44, r: 8.5, len: 250 });
  audio.play('chime'); wishGlow = 10;
}
function wishSync() { // 登录后：云端的已用次数/愿望/幸运儿通知合并到本地（防止重复领取：used 取较大值）
  if (!consent()) return;
  Cloud.wish({ action: 'quota' }).then(r => { if (r && r.ok) { wishSt.used = Math.max(wishSt.used, r.used || 0); saveWish(); } });
  Cloud.wish({ action: 'list' }).then(r => {
    if (!r || !r.ok) return;
    const byId = {}; wishSt.list.forEach(w => { byId[w.id] = w; });
    wishSt.list = r.wishes.map(w => Object.assign(byId[w.id] || {}, w));
    wishSt.myWin = r.myWin || null; saveWish();
  });
}
function wrapLines(s, maxW, sz, weight, maxLines) {
  font(sz, weight); const out = []; let cur = '';
  for (const ch of Array.from(s || '')) { if (ctx.measureText(cur + ch).width > maxW && cur) { out.push(cur); cur = ch; } else cur += ch; }
  if (cur) out.push(cur);
  if (maxLines && out.length > maxLines) { out.length = maxLines; out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + '…'; }
  return out;
}
function twoStep(key, fn) { if (confirmKey === key && confirmT > 0) { confirmKey = ''; fn(); } else { confirmKey = key; confirmT = 3; } }
function showWishKb() {
  if (wq().left <= 0) { toast('再数 ' + wq().need + ' 颗流星，就能获得一次许愿机会'); return; }
  wf.editing = true;
  try { wx.showKeyboard({ defaultValue: wf.text, maxLength: Wish.MAX_LEN, multiple: true, confirmHold: false, confirmType: 'done' }); } catch (e) {}
}
function hideWishKb() { wf.editing = false; try { wx.hideKeyboard && wx.hideKeyboard({}); } catch (e) {} }
function openWish() { wf.busy = false; wf.editing = false; wishGlow = 0; openModal('wish'); }
function openBottle(from) { wishBack = from || null; bottleScroll = 0; confirmKey = ''; openModal('bottle'); wishSync(); if (wishSt.myWin) { wishSt.winSeen = wishSt.myWin.period; saveWish(); } }
function openWall() {
  wallScroll = 0; confirmKey = ''; openModal('wall');
  wallLoading = true; Cloud.wish({ action: 'wall' }).then(r => { wallLoading = false; wallData = r && r.ok ? r : null; });
}
function openRules(from) { rulesBack = from || 'wall'; rulesScroll = 0; openModal('rules'); }
function submitWish() {
  if (wf.busy) return;
  const q = wq(); if (q.left <= 0) { toast('再数 ' + q.need + ' 颗流星，就能获得一次许愿机会'); return; }
  const v = Wish.validate(wf.text, config.BAD_WORDS); if (v.err) { toast(v.err); return; }
  let isPublic = wf.isPublic;
  if (isPublic && !consent()) { isPublic = false; toast('未同意隐私保护指引，愿望只保存在愿望瓶'); }
  hideWishKb(); wf.busy = true;
  Cloud.checkText(v.text).then(r => {
    if (r && r.ok === false) { wf.busy = false; toast('心愿里有不合适的内容，换个说法吧'); return; }
    const clientId = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return (consent() ? Cloud.wish({ action: 'add', text: v.text, isPublic, clientId }) : Promise.resolve(null)).then(res => {
      wf.busy = false;
      if (res && res.ok === false) {
        if (res.reason === 'no_chance') { wishSt.used = Math.max(wishSt.used, res.used || 0); saveWish(); toast('许愿机会已用完，继续数流星吧'); }
        else toast('心愿里有不合适的内容，换个说法吧');
        return;
      }
      const w = Wish.makeWish(v.text, (res && res.createdAt) || Date.now(), res && res.id, isPublic, (res && res.tier) || Wish.nextWishTier(wishSt.used));
      wishSt.used = Math.max(wishSt.used + 1, (res && res.used) || 0); wishSt.list.unshift(w); saveWish();
      wf.text = ''; modal = null; startWishAnim(v.text, isPublic);
    });
  });
}
function deleteWish(id) {
  wishSt.list = wishSt.list.filter(w => w.id !== id); saveWish();
  if (wallData) wallData.wishes = wallData.wishes.filter(w => w.id !== id);
  if (consent()) Cloud.wish({ action: 'delete', id });
  toast('已删除');
}
// ---- 许愿动画：文字化成光点 → 升空 → 一颗新流星接住它划过天空远去（之后天空不留任何文字）----
function wishPts() {
  const hc = charHeight();
  return { S: { x: land.peakX - hc * 0.14, y: land.peakY - hc - 34 }, O: { x: W * 0.5 + 10, y: H * 0.27 }, A: { x: -90, y: H * 0.44 }, B: { x: W + 110, y: H * 0.1 } };
}
function startWishAnim(s, isPublic) {
  const P = wishPts(); wishAnim = { t: 0, text: s, isPublic };
  lookAt(P.O.x); tilt.hold = 4.6; dogFx.wag = 4.8; dogFx.ear = 1; audio.play('sparkle');
}
function updateWish(dt) {
  if (confirmT > 0) confirmT -= dt;
  if (wishGlow > 0) wishGlow -= dt;
  for (const b of bigMeteors) {
    b.t += dt; const s = b.t / b.dur, x = b.ax + (b.bx - b.ax) * s, y = b.ay + (b.by - b.ay) * s;
    if (Math.random() < dt * 40) particles.push({ x, y, vx: rand(-20, 20), vy: rand(-20, 20), life: 0.9, max: 0.9, size: rand(1.2, 2.6), color: Math.random() < 0.5 ? '255,236,170' : '255,255,255', star: Math.random() < 0.4 });
  }
  bigMeteors = bigMeteors.filter(b => b.t < b.dur + 0.4);
  if (wishAnim) {
    const a = wishAnim; a.t += dt;
    if (a.t > 1.2 && a.t < 3.7 && Math.random() < dt * 30) { const p = wishOrbPos(); if (p) particles.push({ x: p.x, y: p.y, vx: rand(-14, 14), vy: rand(4, 26), life: 0.8, max: 0.8, size: rand(1, 2.2), color: '255,240,190' }); }
    if (a.t >= 2.4 && !a.hit) { a.hit = true; const p = wishPts().O; burst(p.x, p.y, true); audio.play('chime'); }
    if (a.t > 4.4) { const pub = a.isPublic; wishAnim = null; toast(pub ? '愿望已收进愿望瓶 · 审核通过后会出现在许愿墙' : '愿望已收进愿望瓶'); }
  }
}
const ease = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
function wishOrbPos() {
  const a = wishAnim; if (!a) return null; const P = wishPts();
  if (a.t < 1.3) return P.S;
  if (a.t < 2.4) { const k = ease((a.t - 1.3) / 1.1); return { x: P.S.x + (P.O.x - P.S.x) * k, y: P.S.y + (P.O.y - P.S.y) * k - Math.sin(k * Math.PI) * 30 }; }
  const s = 0.5 + (a.t - 2.4) / 1.2 * 0.55; return { x: P.A.x + (P.B.x - P.A.x) * s, y: P.A.y + (P.B.y - P.A.y) * s };
}
function drawBigMeteor(x, y, ang, len, r, al) {
  const tx = x - Math.cos(ang) * len, ty = y - Math.sin(ang) * len;
  ctx.save(); ctx.globalAlpha = al; ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  const g = ctx.createLinearGradient(x, y, tx, ty); g.addColorStop(0, 'rgba(255,248,220,0.95)'); g.addColorStop(0.35, 'rgba(255,214,120,0.5)'); g.addColorStop(1, 'rgba(255,200,120,0)');
  ctx.strokeStyle = g; ctx.lineWidth = r * 1.5; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.lineWidth = r * 0.5; ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(ang) * len * 0.4, y - Math.sin(ang) * len * 0.4); ctx.stroke();
  const hg = ctx.createRadialGradient(x, y, 0, x, y, r * 4.5); hg.addColorStop(0, 'rgba(255,255,255,1)'); hg.addColorStop(0.3, 'rgba(255,236,170,0.75)'); hg.addColorStop(1, 'rgba(255,210,120,0)');
  ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, y, r * 4.5, 0, 6.283); ctx.fill();
  ctx.restore();
}
function drawWishFx() {
  for (const b of bigMeteors) {
    const s = Math.min(1, b.t / b.dur), x = b.ax + (b.bx - b.ax) * s, y = b.ay + (b.by - b.ay) * s;
    drawBigMeteor(x, y, Math.atan2(b.by - b.ay, b.bx - b.ax), b.len * Math.min(1, b.t * 2), b.r, b.t > b.dur ? Math.max(0, 1 - (b.t - b.dur) / 0.4) : 1);
  }
  const a = wishAnim; if (!a) return;
  const P = wishPts();
  if (a.t < 1.3) { // 文字浮现 → 收拢成光点
    const fin = Math.min(1, a.t / 0.4), shrink = a.t < 0.8 ? 0 : (a.t - 0.8) / 0.5, sc = 1 - shrink * 0.85;
    const lines = wrapLines(a.text, W * 0.62, 15, 'bold', 2);
    ctx.save(); ctx.translate(P.S.x, P.S.y - 12 * (1 - shrink)); ctx.scale(sc, sc); ctx.globalAlpha = fin * (1 - shrink);
    ctx.shadowColor = 'rgba(255,220,140,0.95)'; ctx.shadowBlur = 14;
    lines.forEach((l, i) => text(l, 0, (i - (lines.length - 1) / 2) * 20, 15, '#fff6dc', 'center', 'bold'));
    ctx.restore();
  }
  const p = wishOrbPos(), orbR = a.t < 0.8 ? 0 : Math.min(1, (a.t - 0.8) / 0.5) * 6;
  if (a.t >= 1.8) { // 新流星：A → O（接住光点）→ B 远去
    const s = a.t < 2.4 ? (a.t - 1.8) / 0.6 * 0.5 : 0.5 + (a.t - 2.4) / 1.2 * 0.55;
    const x = P.A.x + (P.B.x - P.A.x) * s, y = P.A.y + (P.B.y - P.A.y) * s, ang = Math.atan2(P.B.y - P.A.y, P.B.x - P.A.x);
    const al = a.t > 3.7 ? Math.max(0, 1 - (a.t - 3.7) / 0.7) : 1;
    drawBigMeteor(x, y, ang, 230, 7, al);
  }
  if (p && orbR > 0 && a.t < 3.8) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, orbR * 4); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,232,160,0.8)'); g.addColorStop(1, 'rgba(255,200,110,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, orbR * 4 * (1 + 0.08 * Math.sin(t * 9)), 0, 6.283); ctx.fill(); ctx.restore();
  }
}
// ---- 许愿面板 ----
function drawWishPanel() {
  dim(0.7); const q = wq();
  const p = { x: 14, w: W - 28, h: Math.min(H - 80, 520) }; p.y = Math.round((H - p.h) / 2);
  addHit(0, 0, W, H, () => { hideWishKb(); modal = null; });
  drawPanel(p, '许愿'); addHit(p.x, p.y, p.w, p.h, () => { if (wf.editing) hideWishKb(); });
  closeX(p.x + p.w - 26, p.y + 28, () => { hideWishKb(); modal = null; });
  const cx = W / 2; let y = p.y + 70;
  if (q.left > 0) text('你有 ' + q.left + ' 次许愿机会', cx, y, 18, '#ffd666', 'center', 'bold');
  else text('暂时没有许愿机会', cx, y, 18, 'rgba(255,255,255,0.75)', 'center', 'bold');
  y += 26;
  const tier = Wish.nextWishTier(wishSt.used);
  if (q.left > 0) { ctx.save(); ctx.shadowColor = 'rgba(255,200,90,0.8)'; ctx.shadowBlur = 8; text(Wish.tierText(tier), cx, y, 13.5, '#ffe9a8', 'center', 'bold'); ctx.restore(); }
  else text('再数 ' + q.need + ' 颗流星，就能获得一次许愿机会', cx, y, 12.5, 'rgba(255,255,255,0.65)', 'center');
  y += 22;
  // 输入框
  const fx = p.x + 20, fw = p.w - 40, fh = 98, off = q.left <= 0;
  ctx.globalAlpha = off ? 0.5 : 1;
  rr(fx, y, fw, fh, 14); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  ctx.strokeStyle = wf.editing ? '#ffd666' : 'rgba(190,225,255,0.45)'; ctx.lineWidth = wf.editing ? 2 : 1.2; ctx.stroke();
  if (wf.text) {
    const ls = wrapLines(wf.text, fw - 28, 16, 'bold', 3);
    ls.forEach((l, i) => text(l + (wf.editing && i === ls.length - 1 && Math.floor(t * 2) % 2 === 0 ? '|' : ''), fx + 14, y + 22 + i * 24, 16, '#fff', 'left', 'bold'));
  } else text((wf.editing && Math.floor(t * 2) % 2 === 0 ? '|' : '') + (tier.ultimate && q.left > 0 ? '终极心愿：写下你最想要的东西（30 字以内）' : '对着流星许下一个心愿（30 字以内）'), fx + 14, y + 22, 14, 'rgba(255,255,255,0.45)', 'left');
  const n = Wish.textLen(wf.text);
  text(n + '/' + Wish.MAX_LEN, fx + fw - 12, y + fh - 14, 12, n > Wish.MAX_LEN ? '#ff8a8a' : 'rgba(255,255,255,0.5)', 'right');
  ctx.globalAlpha = 1;
  addHit(fx, y, fw, fh, () => showWishKb(), true);
  y += fh + 14;
  // 公开到许愿墙（默认勾选）
  rr(fx, y, 22, 22, 6); ctx.fillStyle = wf.isPublic ? '#ffd666' : 'rgba(255,255,255,0.1)'; ctx.fill(); ctx.strokeStyle = wf.isPublic ? '#ffd666' : 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  if (wf.isPublic) { ctx.strokeStyle = '#4a2c00'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(fx + 5.5, y + 11.5); ctx.lineTo(fx + 9.5, y + 15.5); ctx.lineTo(fx + 16.5, y + 7); ctx.stroke(); }
  text('公开到许愿墙', fx + 32, y + 11, 14, '#fff', 'left', 'bold');
  text(wf.isPublic ? '审核通过后展示' : '只保存在愿望瓶', fx + fw, y + 11, 12, 'rgba(255,255,255,0.55)', 'right');
  addHit(fx - 6, y - 8, fw + 12, 38, () => { wf.isPublic = !wf.isPublic; }, true);
  y += 40;
  button(fx, y, fw, 48, wf.busy ? '正在送出…' : '许下心愿', off ? 'plain' : 'primary', () => submitWish());
  if (off) { ctx.fillStyle = 'rgba(10,20,52,0.45)'; rr(fx, y, fw, 48, 24); ctx.fill(); }
  y += 62;
  const hw = (fw - 12) / 2;
  button(fx, y, hw, 42, '愿望瓶 · ' + wishSt.list.length, 'plain', () => { hideWishKb(); openBottle('wish'); });
  button(fx + hw + 12, y, hw, 42, '许愿墙', 'plain', () => { hideWishKb(); openWall(); });
  y += 58;
  text('每档每周随机挑选一位幸运儿 · 免单券由' + WCFG.organizer + '出资', cx, y, 12, 'rgba(255,224,150,0.85)', 'center');
  text('活动规则 ›', cx, y + 20, 12, 'rgba(160,210,255,0.95)', 'center', 'bold');
  addHit(cx - 50, y + 8, 100, 26, () => { hideWishKb(); openRules('wish'); }, true);
}
const WALL_STATUS = { pending: ['待审核', '#ffc94d'], approved: ['已上墙', '#7fe0b0'], rejected: ['未通过', '#ff8a8a'], hidden: ['已下墙', '#ff8a8a'] };
function statusTag(w) { return w.visibility === 'public' && w.wall ? (WALL_STATUS[w.wall.status] || WALL_STATUS.pending) : ['私密', 'rgba(200,215,255,0.8)']; }
function listArea(p, top) { return { x: p.x + 12, y: p.y + top, w: p.w - 24, h: p.h - top - 14 }; }
function drawBottle() {
  dim(0.7); const p = panelRect(true);
  addHit(0, 0, W, H, () => {}); drawPanel(p, '愿望瓶'); addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = wishBack === 'wish' ? 'wish' : (wishBack === 'bag' ? 'bag' : null); });
  text('只有你自己能看到 · 共 ' + wishSt.list.length + ' 个心愿', p.x + p.w / 2, p.y + 54, 12, 'rgba(255,255,255,0.6)', 'center');
  let top = 72;
  if (wishSt.myWin) { // 幸运儿通知（只在愿望瓶/背包里，不在天空）
    const bx = p.x + 12, bw = p.w - 24, by = p.y + top;
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0); g.addColorStop(0, 'rgba(255,214,102,0.32)'); g.addColorStop(1, 'rgba(255,160,90,0.18)');
    rr(bx, by, bw, 62, 14); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1.2; ctx.stroke();
    text('你的愿望被选为本周幸运儿', bx + 14, by + 19, 14, '#ffd666', 'left', 'bold');
    text(wrapLines('「' + wishSt.myWin.text + '」 · 奖品：' + wishSt.myWin.prize, bw - 28, 12, '', 1)[0], bx + 14, by + 42, 12, 'rgba(255,255,255,0.85)', 'left');
    top += 72;
  }
  const A = listArea(p, top);
  if (!wishSt.list.length) {
    text('愿望瓶还是空的', W / 2, A.y + A.h / 2 - 16, 17, '#fff', 'center', 'bold');
    text('数到 909 颗流星，就能许下第一个心愿', W / 2, A.y + A.h / 2 + 14, 13, 'rgba(255,255,255,0.7)', 'center'); return;
  }
  const cards = wishSt.list.map(w => ({ w, lines: wrapLines(w.text, A.w - 28, 15, 'bold') }));
  const hOf = c => 50 + c.lines.length * 21, total2 = cards.reduce((s, c) => s + hOf(c) + 10, 0);
  bottleScroll = clamp(bottleScroll, 0, Math.max(0, total2 - A.h));
  ctx.save(); ctx.beginPath(); ctx.rect(A.x, A.y, A.w, A.h); ctx.clip();
  let y = A.y - bottleScroll;
  cards.forEach(c => {
    const h = hOf(c), w = c.w;
    if (y + h > A.y && y < A.y + A.h) {
      rr(A.x, y, A.w, h, 14); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill(); ctx.strokeStyle = 'rgba(190,225,255,0.25)'; ctx.lineWidth = 1; ctx.stroke();
      text(Wish.fmtDate(w.createdAt), A.x + 14, y + 18, 12, 'rgba(255,255,255,0.55)', 'left');
      const st = statusTag(w); font(12); const tx0 = A.x + 14 + ctx.measureText(Wish.fmtDate(w.createdAt)).width + 8, tw0 = tag(st[0], tx0, y + 18, st[1], 10.5);
      if (w.tier) tag((w.tier.ultimate ? '终极 · ' : '') + '最高' + w.tier.cap + '元', tx0 + tw0 + 6, y + 18, '#ffd666', 10.5);
      c.lines.forEach((l, i) => text(l, A.x + 14, y + 42 + i * 21, 15, '#fff', 'left', 'bold'));
      const dk = 'del_' + w.id, conf = confirmKey === dk && confirmT > 0;
      text(conf ? '确认删除？' : '删除', A.x + A.w - 14, y + 18, 12.5, conf ? '#ff8a8a' : 'rgba(255,255,255,0.6)', 'right', 'bold');
      if (y + 4 > A.y) addHit(A.x + A.w - 90, y, 90, 34, () => twoStep(dk, () => deleteWish(w.id)), true);
    }
    y += h + 10;
  });
  ctx.restore();
}
function drawWall() {
  dim(0.72); const p = panelRect(true);
  addHit(0, 0, W, H, () => {}); drawPanel(p, '许愿墙'); addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = 'wish'; });
  // 顶部「本周幸运儿」卡片
  const picks = (wallData && wallData.picks) || [], RH = 30;
  const bx = p.x + 12, bw = p.w - 24, by = p.y + 52, bh = 34 + Math.max(1, picks.length) * RH + 4;
  const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh); g.addColorStop(0, 'rgba(255,214,102,0.34)'); g.addColorStop(1, 'rgba(160,110,255,0.22)');
  rr(bx, by, bw, bh, 16); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1.4; ctx.stroke();
  text('本周幸运儿', bx + 14, by + 18, 13, '#ffd666', 'left', 'bold');
  text('免单券由' + WCFG.organizer + '出资', bx + bw - 14, by + 18, 11, 'rgba(255,255,255,0.65)', 'right');
  if (!picks.length) text('本周幸运儿还没揭晓，敬请期待', bx + bw / 2, by + 34 + RH / 2, 14, 'rgba(255,255,255,0.8)', 'center', 'bold');
  picks.forEach((pk, i) => {   // 每档一行：档位 + 头像 + 昵称 + 心愿
    const ry0 = by + 34 + i * RH + RH / 2, tt = pk.winner.tier || {};
    font(11, 'bold'); const lbl = tt.ultimate ? '终极·本季' : tt.cap + '元'; const lw = Math.max(44, ctx.measureText(lbl).width + 12);
    rr(bx + 10, ry0 - 10, lw, 20, 10); ctx.fillStyle = tt.ultimate ? 'rgba(255,120,190,0.95)' : 'rgba(255,214,102,0.92)'; ctx.fill(); text(lbl, bx + 10 + lw / 2, ry0 + 0.5, 11, tt.ultimate ? '#fff' : '#4a2c00', 'center', 'bold');
    drawAvatarImg(pk.winner.avatar || 0, bx + lw + 26, ry0, 11);
    const nm = pk.winner.name + (pk.isMe ? '（你）' : ''); font(12.5, 'bold'); const nw = Math.min(ctx.measureText(nm).width, 96);
    text(wrapLines(nm, 96, 12.5, 'bold', 1)[0], bx + lw + 42, ry0, 12.5, '#fff', 'left', 'bold');
    text(wrapLines('「' + pk.winner.text + '」', bw - (lw + 42 + nw + 22), 12, '', 1)[0], bx + lw + 48 + nw, ry0, 12, 'rgba(255,240,210,0.9)', 'left');
  });
  const ry = by + bh + 16;
  text('每档每周随机挑选一位幸运儿 · 终极心愿每季度一位', bx + 2, ry, 11.5, 'rgba(255,224,150,0.85)', 'left');
  text('活动规则 ›', bx + bw - 2, ry, 12, 'rgba(160,210,255,0.95)', 'right', 'bold');
  addHit(bx + bw - 90, ry - 14, 92, 28, () => openRules('wall'), true);
  const A = listArea(p, by + bh + 34 - p.y);
  if (wallLoading) { text('正在加载许愿墙…', W / 2, A.y + 60, 14, 'rgba(255,255,255,0.7)', 'center'); return; }
  if (!wallData) { text('许愿墙暂时无法加载，请稍后再试', W / 2, A.y + 60, 14, 'rgba(255,255,255,0.7)', 'center'); return; }
  const cards = wallData.wishes.map(w => ({ w, lines: wrapLines(w.text, A.w - 76, 15, 'bold') }));
  const hOf = c => 58 + c.lines.length * 21, total2 = cards.reduce((s, c) => s + hOf(c) + 10, 0);
  wallScroll = clamp(wallScroll, 0, Math.max(0, total2 - A.h));
  ctx.save(); ctx.beginPath(); ctx.rect(A.x, A.y, A.w, A.h); ctx.clip();
  let y = A.y - wallScroll;
  cards.forEach(c => {
    const h = hOf(c), w = c.w, au = w.author || {};
    if (y + h > A.y && y < A.y + A.h) {
      rr(A.x, y, A.w, h, 14); ctx.fillStyle = w.mine ? 'rgba(255,214,102,0.12)' : 'rgba(255,255,255,0.07)'; ctx.fill(); ctx.strokeStyle = 'rgba(190,225,255,0.25)'; ctx.lineWidth = 1; ctx.stroke();
      drawAvatarImg(au.avatar || 0, A.x + 30, y + 28, 17);
      text((au.name || '神秘玩家') + (au.dogName ? ' 和 ' + au.dogName : ''), A.x + 56, y + 20, 13, 'rgba(255,255,255,0.9)', 'left', 'bold');
      text(Wish.fmtDate(w.createdAt).slice(0, 10), A.x + 56, y + 38, 11, 'rgba(255,255,255,0.5)', 'left');
      c.lines.forEach((l, i) => text(l, A.x + 56, y + 60 + i * 21, 15, '#fff', 'left', 'bold'));
      // 点赞
      const hx = A.x + A.w - 52, hy = y + 22, on = !!w.liked;
      ctx.save(); ctx.translate(hx, hy); ctx.scale(0.8, 0.8); ctx.beginPath(); ctx.moveTo(0, 6); ctx.bezierCurveTo(-12, -2, -8, -12, 0, -6); ctx.bezierCurveTo(8, -12, 12, -2, 0, 6);
      ctx.fillStyle = on ? '#ff6b8a' : 'rgba(255,255,255,0)'; ctx.fill(); ctx.strokeStyle = on ? '#ff6b8a' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
      text(String((w.wall && w.wall.likes) || 0), hx + 12, hy + 1, 12, on ? '#ff9ab0' : 'rgba(255,255,255,0.75)', 'left', 'bold');
      if (y + 4 > A.y) addHit(hx - 16, y + 4, 50, 34, () => likeWish(w), true);
      // 举报 / 删除自己的
      const k = (w.mine ? 'wdel_' : 'rep_') + w.id, conf = confirmKey === k && confirmT > 0;
      text(conf ? (w.mine ? '确认删除？' : '确认举报？') : (w.mine ? '删除' : '举报'), A.x + A.w - 14, y + h - 14, 11.5, conf ? '#ff8a8a' : 'rgba(255,255,255,0.45)', 'right');
      if (y + h - 30 > A.y && y + h < A.y + A.h + 10) addHit(A.x + A.w - 86, y + h - 30, 86, 30, () => twoStep(k, () => w.mine ? deleteWish(w.id) : reportWish(w)), true);
    }
    y += h + 10;
  });
  ctx.restore();
}
function likeWish(w) {
  w.liked = !w.liked; w.wall.likes = Math.max(0, (w.wall.likes || 0) + (w.liked ? 1 : -1));
  Cloud.wish({ action: 'like', id: w.id });
}
function reportWish(w) { Cloud.wish({ action: 'report', id: w.id, reason: '玩家举报' }); toast('已举报，我们会尽快核实'); }
const RULES = () => [
  ['活动名称', '数流星 · 许愿墙「每周幸运儿」'],
  ['主办与出资', '本活动由' + WCFG.organizer + '主办，全部奖品由' + WCFG.organizer + '出资。'],
  ['参与方式', '在游戏中数流星，到达 909、1909、2909、3909、4909 颗，之后每 +1000 颗（5909、6909…）各获得一次许愿机会；到达 19999 颗另得一次「终极心愿」机会（没用的机会会累积）。许愿时勾选「公开到许愿墙」，愿望通过内容审核后展示在许愿墙，即参与当周挑选。免费参与，无需付费，无需分享。'],
  ['挑选方式', '每个档位一个奖池。20、50、100、150、200 元 5 个档位：每周（北京时间周一 0:00 至周日 24:00 为一期）结束后，每档各随机挑选一位幸运儿，每周共 5 位。19999 颗「终极心愿」单独一个奖池，每季度（北京时间自然季度）结束后随机挑选一位。由系统从当期已通过审核的公开愿望中挑选：每位玩家在每个奖池每期只算一条，使用加密安全随机数，挑选记录（参与名单、随机结果、时间）留档备查。工作人员只做内容审核与反作弊处理，不能指定人选。'],
  ['奖品档位', 'TIERS'],
  ['奖品说明', '奖品为免单券（在合作商家消费时抵扣），不是现金，不可提现、不可转让。幸运儿的奖品为其当选心愿的档位上限，单次奖品最高不超过 10000 元。「终极心愿」由玩家写下想要的物品，以不超过 10000 元的等值免单券或实物兑现。'],
  ['结果公布', '结果展示在许愿墙顶部「本周幸运儿」，并在当选玩家的背包和愿望瓶内通知。'],
  ['参与资格', '所有玩家均可参与；同一玩家 30 天内最多当选一次（含不同档位、终极心愿）。未满 18 周岁的玩家需在监护人同意下领取奖品。'],
  ['公平与反作弊', '每秒超过 8 次的点击不计数；服务器按当前流星频率校验计数增长，异常账号会被标记并暂停参与，经人工复核后恢复或取消资格。'],
  ['内容规范', '愿望须文明、真实，不得包含违法违规、广告营销、他人隐私等内容。违规或经举报核实的愿望将被移出许愿墙，且不参与挑选。'],
  ['隐私说明', '公开的愿望会展示你的游戏昵称、头像和狗狗名字。不想公开可取消勾选，或随时在愿望瓶里删除。'],
  ['其他', '本活动最终解释以' + WCFG.organizer + '发布的活动规则为准。']
];
const TIER_ROWS = [['909 颗', '约 45.5 小时', '20 元 · 每周'], ['1909 颗', '约 95.5 小时', '50 元 · 每周'], ['2909 颗', '约 145.5 小时', '100 元 · 每周'], ['3909 颗', '约 195.5 小时', '150 元 · 每周'], ['4909 颗起每 +1000', '约 245.5 小时', '200 元 · 每周'], ['19999 颗 终极心愿', '约 1000 小时', '10000 元 · 每季度']];
function drawRules() {
  dim(0.74); const p = panelRect(true);
  addHit(0, 0, W, H, () => {}); drawPanel(p, '活动规则'); addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { if (rulesBack === 'wall') openWall(); else modal = 'wish'; });
  const A = listArea(p, 58), items = RULES().map(r => ({ h: r[0], table: r[1] === 'TIERS', lines: r[1] === 'TIERS' ? TIER_ROWS.map(x => x) : wrapLines(r[1], A.w - 20, 13.5, '') }));
  const rowH = it => it.table ? 26 : 21;
  const total2 = items.reduce((s, it) => s + 30 + (it.table ? 26 + (it.lines.length + 1) * 26 : it.lines.length * rowH(it)) + 8, 0);
  rulesScroll = clamp(rulesScroll, 0, Math.max(0, total2 - A.h));
  ctx.save(); ctx.beginPath(); ctx.rect(A.x, A.y, A.w, A.h); ctx.clip();
  let y = A.y - rulesScroll;
  items.forEach((it, i) => {
    text((i + 1) + '. ' + it.h, A.x + 8, y + 12, 14.5, '#ffd666', 'left', 'bold');
    if (it.table) {
      text('里程碑', A.x + 12, y + 32, 11.5, 'rgba(255,255,255,0.55)', 'left'); text('预计时长*', A.x + A.w * 0.40, y + 32, 11.5, 'rgba(255,255,255,0.55)', 'left'); text('最高免单券 · 挑选', A.x + A.w - 12, y + 32, 11.5, 'rgba(255,255,255,0.55)', 'right');
      it.lines.forEach((r, j) => { const ry = y + 46 + (j + 1) * 26 - 13; if (j % 2 === 0) { rr(A.x + 4, ry - 12, A.w - 8, 24, 6); ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fill(); }
        text(r[0], A.x + 12, ry, 12.5, '#fff', 'left'); text(r[1], A.x + A.w * 0.40, ry, 12.5, 'rgba(255,255,255,0.8)', 'left'); text(r[2], A.x + A.w - 12, ry, 12.5, '#ffd666', 'right', 'bold'); });
      text('* 按默认流星频率（约每小时 20 颗）、全部点中估算', A.x + 12, y + 46 + (it.lines.length + 1) * 26 - 6, 11, 'rgba(255,255,255,0.5)', 'left');
      y += 42 + (it.lines.length + 1) * 26 + 22; return;
    }
    it.lines.forEach((l, j) => text(l, A.x + 10, y + 34 + j * 21, 13.5, 'rgba(255,255,255,0.88)', 'left'));
    y += 30 + it.lines.length * 21 + 8;
  });
  ctx.restore();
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
    else if (modal === 'bottle') bottleScroll -= dy;
    else if (modal === 'wall') wallScroll -= dy;
    else if (modal === 'rules') rulesScroll -= dy;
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
    startShower: () => startShower(true), get meteors() { return meteors; }, get state() { return { total, bagLen: bag.length, modal, shower: shower.on }; },
    setChar: k => { charKind = k; save(KEY.char, k); modal = null; }, openBag: () => { bagScroll = 0; detailUid = null; openModal('bag'); }, openRank,
    calm: () => { shower.next = playTime + 1e6; },
    giveSet: () => { // 演示/截图用：每个商家的每种券各发一张，并把其中一张设为已使用、一张设为已过期
      const out = []; merchantList.forEach(m => m.coupons.forEach(cp => out.push(Merchants.pickCoupon([Object.assign({}, m, { coupons: [cp] })], { age: '25-34', isMinor: false, time: { hour: 12, dow: 3 } }))));
      out.splice(0, out.length, ...out.filter(Boolean));
      bag = [0, 5, 4, 1, 6, 7].map(i => out[i]).filter(Boolean); bag.forEach((c, i) => { c.gotAt -= i * 1000; }); bag[3].status = 'used'; bag[3].usedAt = Date.now() - 3600000; bag[5].expireAt = Date.now() - 86400000; save(KEY.bag, bag);
    },
    openProfile, setProfile: (n, a, age, gender, interests) => { profile = { name: n, avatar: a, age: age || '25-34', gender: gender || '', interests: interests || [] }; save(KEY.profile, profile); },
    get GC() { return GC; }, setGC: o => { GC = GameCfg.merge(GameCfg.DEFAULTS, o); }, refreshConfig, decorN: () => decor.length,
    closeModal: () => { modal = null; }, spawnNormal: () => spawnMeteor({ quiet: true, adv: 1.0 }),
    setTotal: n => { total = n; save(KEY.total, total); onTotalChanged(); }, bump1: () => { total++; save(KEY.total, total); onTotalChanged(); },
    get wish() { return { q: wq(), st: wishSt, anim: wishAnim ? wishAnim.t : -1, big: bigMeteors.length, glow: wishGlow, wf, wall: wallData }; },
    openWish, openBottle, openWall, openRules, wishText: s => { wf.text = s; }, setPublic: b => { wf.isPublic = b; }, submitWish, deleteWish, wishSync,
    catchNormal: () => { spawnMeteor({ quiet: true }); const m = meteors[meteors.length - 1]; m.coupon = false; catchMeteor(m); },
    dogCatch: () => { dogFx.nextCatch = playTime; nextSpawn = 0; }, setBreed, get dog() { return dog; }, get dogJump() { return dogFx.jump; },
    popup: i => { gotCoupon = bag[i || 0]; openModal('coupon'); },
    setHour: (h, dow) => { Merchants.setDebugTime(h == null ? null : { hour: h, dow: dow == null ? 3 : dow }); }, get timeNow() { return Merchants.bjTime(); },
    openPrivacy: () => openModal('privacy'), startFlow, consent, get ctx() { return playerCtx(); }, get locState() { return locState; }, get behavior() { return behavior; },
    agree: () => { privacy = { agreed: true, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy); },
    setLocOn: v => { locOn = !!v; save(KEY2.locOn, locOn); }, fetchLocation, get merchants() { return merchantList; }, pickCoupon: () => Merchants.pickCoupon(merchantList, playerCtx()), step2: () => { openProfile(true, null, 2); },
    openDetail: i => { detailUid = bag[i || 0].uid; openModal('bag'); }, openPick: () => { pickFirst = false; openModal('pick'); }
  };
} catch (e) {}
