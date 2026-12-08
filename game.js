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
  Cloud.syncScore(total, profile && Object.assign({ dogName: dog.name, dogBreed: dog.breed }, profile), Math.round(playSec));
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
let t = 0, last = Date.now(), playTime = 0, playSec = (() => { try { return +wx.getStorageSync('meteor_play_sec') || 0; } catch (e) { return 0; } })(), playSecSaved = 0;   // playSec：累计游戏时长（新手期用）
let meteors = [], particles = [], popups = [], ripples = [];
let modal = !charKind ? 'pick' : null;   // null | pick | privacy | profile | coupon | bag | rank   （其余由 startFlow() 决定）
let pickFirst = !charKind;
const pf = { name: '', avatar: 0, first: false, editing: false, busy: false, step: 1, age: '', gender: '', interests: [], dogName: '', kb: 'name' };
let modalT = 0;
let gotCoupon = null, bagScroll = 0, detailUid = null;
let sinceCoupon = 0, bump = 0, blinkT = 3, look = { x: 0, y: -0.6 };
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
// 时钟（测试可用 setNow 模拟北京时间）+ v1.3.2 按时段排程的普通流星
let clockOffset = 0; const gnow = () => Date.now() + clockOffset;
const spawner = GameCfg.makeSpawner(() => GC);
const isNewbie = () => !!(GC.newbie && playSec < GC.newbie.minutes * 60);
function inDailyWindow() {
  const w = GC.dailyWindow; if (!w) return false;
  const d = new Date(gnow() + 8 * 3600000);   // 北京时间
  const hh = d.getUTCHours() + d.getUTCMinutes() / 60;
  return hh >= w.startHour && hh < w.endHour;
}
function bjDay() { const d = new Date(gnow() + 8 * 3600000); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); }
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
    decor.push({ x: rand(0.05, 0.95) * W, y: rand(0.03, 0.42) * H, vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, len: rand(18, 36), life: rand(0.35, 0.7), age: 0 });
  }
  for (const d of decor) { d.age += dt; d.x += d.vx * dt; d.y += d.vy * dt; }
  decor = decor.filter(d => d.age < d.life);
}
// 锥形拖尾：头部宽 w、尾端收成尖（宽 0），用填充楔形 + 沿拖尾方向的渐变
function taper(x, y, tx, ty, w, fill) {
  const dx = x - tx, dy = y - ty, l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
  ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(x + nx, y + ny);
  ctx.arc(x, y, w / 2, Math.atan2(ny, nx), Math.atan2(ny, nx) + Math.PI, true); ctx.closePath(); ctx.fill();
}
function drawDecor() {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (const d of decor) {
    const k = Math.sin(Math.PI * d.age / d.life), sp = Math.hypot(d.vx, d.vy);
    const tx = d.x - d.vx / sp * d.len, ty = d.y - d.vy / sp * d.len;
    const g = ctx.createLinearGradient(d.x, d.y, tx, ty); g.addColorStop(0, 'rgba(220,235,255,' + (0.55 * k) + ')'); g.addColorStop(1, 'rgba(220,235,255,0)');
    taper(d.x, d.y, tx, ty, 1.4, g);   // 锥形：头 1.4px → 尾端 0
  }
  ctx.restore();
}

// ---------------- 流星 ----------------
function bjDayOf(ms) { const d = new Date(ms + 8 * 3600000); return d.getUTCFullYear() + '-' + (d.getUTCMonth() + 1) + '-' + d.getUTCDate(); }
function couponsToday() { const k = bjDayOf(gnow()); return bag.filter(c => c.gotAt && bjDayOf(c.gotAt) === k).length; }   // 今天（北京时间）已领张数
function couponCapped() { return couponsToday() >= (GC.couponDailyCap != null ? GC.couponDailyCap : 5); }
function hasActiveCoupons() {
  if (couponCapped()) return false;   // 每天最多 couponDailyCap 张：领满后当天不再出券流星
  return Merchants.eligibleCount(merchantList, playerCtx()) > 0;   // 商家库存用完 / 不符合条件 → 0   // 按玩家画像（年龄/性别/半径/adultOnly）算还有没有可发的券
}
function meteorLook(coupon) {   // 可点流星（普通/券/狗狗/流星雨）统一的大小与速度
  const S = GC.meteorStyle || {}, k = S.scale || 2;
  return { k, len: (coupon ? 130 : rand(110, 150)) * k, r: (coupon ? 6.5 : rand(4, 5)) * k, cross: rand((S.crossSec || [6, 8])[0], (S.crossSec || [6, 8])[1]) };
}
function spawnMeteor(o) {
  o = o || {};
  const coupon = !!o.coupon, L = meteorLook(coupon);
  const dir = o.dir || (Math.random() < 0.5 ? 1 : -1);
  const ang = (o.ang != null ? o.ang : rand(30, 52)) * Math.PI / 180;
  // 起点在屏幕上沿，横向位置保证大部分路程都在屏幕里
  let x = dir > 0 ? rand(-0.05 * W, 0.45 * W) : rand(0.55 * W, 1.05 * W), y = -20 - Math.random() * 20;
  // 速度：让流星用 crossSec 秒飞完可见路程（到左右边缘或到地平线淡出处，取先到者）
  const yEnd = H * 0.6, dx = dir > 0 ? W + 40 - x : x + 40, dy = yEnd - y;
  const dist = Math.min(dy / Math.sin(ang), dx / Math.cos(ang));
  const speed = o.speed || Math.max(40, dist / L.cross);
  if (o.adv) { const s = Math.min(o.adv, L.cross * 0.5); x += dir * Math.cos(ang) * speed * s; y += Math.sin(ang) * speed * s; }
  const th = theme(), hues = th && th.meteorHues ? th.meteorHues : [[255, 255, 255], [190, 225, 255], [200, 255, 240], [255, 215, 235]];
  meteors.push({
    x, y, vx: dir * Math.cos(ang) * speed, vy: Math.sin(ang) * speed, dir, ang,
    len: L.len, r: L.r, coupon, age: o.adv ? 9 : 0, col: coupon ? [255, 205, 70] : hues[Math.floor(Math.random() * hues.length)], dead: false, alpha: 1
  });
  if (!coupon && !o.quiet) audio.play('whoosh');
}
function nextIsCoupon() {
  if (!hasActiveCoupons()) return false;
  if (meteors.some(m => m.coupon)) return false;
  if (shower.on && shower.coupons >= 1) return false;
  const r = GameCfg.couponRoll(GC, sinceCoupon, couponsToday(), true, inDailyWindow());   // 10% 随机 + 连续 15 颗没出券必出
  sinceCoupon = r.since;
  if (r.coupon && shower.on) shower.coupons++;
  return r.coupon;
}

let couponChk = 0;
function demoteCoupon(m) { if (m.coupon) { m.coupon = false; m.col = [255, 255, 255]; } }
function updateMeteors(dt) {
  if (shower.on) {
    shower.banner += dt; shower.spawnT -= dt;
    while (shower.spawnT <= 0 && shower.left > 0) {   // 一场 size 颗，约每秒 ratePerSec 颗
      if (meteors.length >= GC.maxOnScreen) { shower.spawnT = 0.4; break; }   // 同屏已满：等一颗飞走再出
      shower.spawnT += rand(0.6, 1.4) / Math.max(0.1, GC.shower.ratePerSec); shower.left--;
      spawnMeteor({ dir: shower.dir, ang: shower.ang + rand(-5, 5), quiet: true, coupon: nextIsCoupon() });
      spawner.debt(gnow(), isNewbie());   // 流星雨算在当小时总数里：下一颗普通流星顺延一个平均间隔
    }
    spawner.tick(dt, gnow(), isNewbie(), true);
    if (shower.left <= 0) { shower.on = false; shower.bannerOut = 1.2; scheduleShower(); }
  } else {
    if (shower.bannerOut > 0) shower.bannerOut -= dt;
    if (playTime >= shower.next) startShower();
    // 弹窗挡着时不出新流星；间隔按北京时间时段（高峰 17–23 秒 / 其余 50–70 秒），新手期取较短的；跨时段按新间隔重排
    if (spawner.tick(dt, gnow(), isNewbie(), modal !== null)) {
      const mult = inDailyWindow() ? Math.max(1, GC.dailyWindow.spawnMult || 1) : 1;
      if (mult > 1) spawner.next /= mult;
      if (meteors.length < GC.maxOnScreen) {
        const cp = nextIsCoupon();
        if (!cp && dogDue()) dogLaunch();          // 狗狗到点：这颗普通流星改成从狗狗头顶低空飞过（占用预算，不额外加流星）
        else spawnMeteor({ coupon: cp });
      } else spawner.next = 1.5;                   // 同屏已满：1.5 秒后再出，不丢这颗
    }
  }
  couponChk -= dt;
  if (couponChk <= 0) { couponChk = 0.5; if (meteors.some(m => m.coupon) && !hasActiveCoupons()) meteors.forEach(demoteCoupon); }   // 飞行中库存用完 / 领满：券流星变普通流星
  for (const m of meteors) {
    m.age += dt; m.x += m.vx * dt; m.y += m.vy * dt;
    m.fin = Math.min(1, m.age / ((GC.meteorStyle && GC.meteorStyle.fadeInSec) || 0.9));   // 开头柔和淡入
    if (m.y > H * 0.6 && m.dogT == null) m.alpha = Math.max(0, 1 - (m.y - H * 0.6) / (H * 0.07));
    if (m.dogT == null && (m.x < -6 || m.x > W + 6)) m.alpha = Math.max(0, m.alpha - dt * 2.2);   // 流星头飞出左右边缘：尾巴随之柔和淡出（整颗在屏幕上约 crossSec 秒）
    if (m.alpha <= 0 || m.x < -m.len - 60 || m.x > W + m.len + 60 || m.y > H) m.dead = true;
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
    const L = m.len, ux = m.vx / Math.hypot(m.vx, m.vy), uy = m.vy / Math.hypot(m.vx, m.vy);
    const d = distSeg(px, py, m.x, m.y, m.x - ux * L, m.y - uy * L);   // 头部到整条尾巴都能点
    const rad = (GC.meteorStyle && GC.meteorStyle.hitRadius) || 80;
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
  if (m.coupon && !hasActiveCoupons()) demoteCoupon(m);   // 点中那一刻已领满 / 库存没了：按普通流星算
  burst(m.x, m.y, m.coupon);
  total++; bump = 1; save(KEY.total, total); dirtySync = true; onTotalChanged();
  popups.push({ x: m.x, y: m.y, t: 0, txt: '+1', gold: m.coupon });
  try { wx.vibrateShort && wx.vibrateShort({ type: 'light' }); } catch (e) {}
  if (m.coupon) {
    audio.play('chime');
    const pc = playerCtx();
    const local = () => Merchants.pickCoupon(merchantList, pc);
    const p = (Cloud.isEnabled() && consent()) ? Cloud.drawCoupon(pc).then(r => r ? ((r.ok && r.coupon) || null) : local()) : Promise.resolve(local());   // 服务端明确拒绝（领满 daily_limit / 无库存）就不发；只有云端没响应时才用本地兜底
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
    const A = m.alpha * (m.fin == null ? 1 : m.fin);
    const sp = Math.hypot(m.vx, m.vy), ux = m.vx / sp, uy = m.vy / sp;
    // v1.3.1 拖尾：只缩画出来的长度（m.len 不变 → 点击判定区不变），锥形从头到尾渐细渐淡、尾端收尖
    const TS = (GC.meteorStyle && GC.meteorStyle.tail) || {}, tl = m.len * (TS.lenK || 0.6);
    const tx = m.x - ux * tl, ty = m.y - uy * tl, c = m.col.join(',');
    // 外层柔光楔形（头宽 = 流星头直径）+ 内层亮芯楔形（更细、更亮）
    const g0 = ctx.createLinearGradient(m.x, m.y, tx, ty);
    g0.addColorStop(0, 'rgba(' + c + ',' + (0.4 * A) + ')'); g0.addColorStop(0.45, 'rgba(' + c + ',' + (0.14 * A) + ')'); g0.addColorStop(1, 'rgba(' + c + ',0)');
    taper(m.x, m.y, tx, ty, m.r * (TS.outerW || 2), g0);
    const g = ctx.createLinearGradient(m.x, m.y, tx, ty);
    g.addColorStop(0, 'rgba(255,255,255,' + A + ')'); g.addColorStop(0.3, 'rgba(' + c + ',' + (0.6 * A) + ')'); g.addColorStop(1, 'rgba(' + c + ',0)');
    taper(m.x, m.y, tx, ty, m.r * (TS.innerW || 0.9), g);
    const gr = m.r * (m.coupon ? 4.6 : 3.8);
    const rg = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, gr);
    rg.addColorStop(0, 'rgba(255,255,255,' + A + ')'); rg.addColorStop(0.22, 'rgba(255,255,255,' + (0.85 * A) + ')'); rg.addColorStop(0.45, 'rgba(' + c + ',' + (0.55 * A) + ')'); rg.addColorStop(1, 'rgba(' + c + ',0)');
    ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(m.x, m.y, gr, 0, 6.283); ctx.fill();
    // 十字星芒：亮头更醒目，和装饰小流星明显区分
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.5 * A) + ')'; ctx.lineWidth = 1.2; const sl = m.r * 2.6 * (1 + 0.12 * Math.sin(t * 5 + m.x));
    ctx.beginPath(); ctx.moveTo(m.x - sl, m.y); ctx.lineTo(m.x + sl, m.y); ctx.moveTo(m.x, m.y - sl); ctx.lineTo(m.x, m.y + sl); ctx.stroke();
    if (m.coupon) { // 呼吸光圈，提示可点
      const pr = m.r * 3.2 + 5 * Math.sin(t * 6);
      ctx.strokeStyle = 'rgba(255,214,102,' + (0.45 * m.alpha) + ')'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(m.x, m.y, pr, 0, 6.283); ctx.stroke();
    }
  }
  ctx.restore();
  // 优惠券流星的「广告」标识（广告法要求，须清晰可辨）
  for (const m of meteors) {
    if (!m.coupon) continue;
    ctx.globalAlpha = m.alpha;
    const tx = m.x + m.r * 2.4, ty = m.y - m.r * 3.6;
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
  { const th = theme(); if (th && th.hat === 'santa') drawSantaHat(w, h, -h * C.headCut); }
  ctx.restore();
  ctx.restore();
}
const dogFx = { ear: 0, wag: 0, jump: -1, target: null, nextCatch: 0, paws: [] };
function dogDue() { return config.DOG_HELPER.enabled && modal === null && !dogFx.target && dogFx.jump < 0 && playTime >= dogFx.nextCatch; }
function dogLaunch() {
  const P = dogPos(), dir = Math.random() < 0.5 ? 1 : -1, ang = rand(28, 40) * Math.PI / 180, L = meteorLook(false), T0 = Math.min(5, L.cross * 0.7), sp = Math.min(W * 0.75, W * 0.62 / Math.cos(ang)) / T0;
  const tx = P.x, ty = P.y - P.h * 2.1;
  const m = { x: tx - dir * Math.cos(ang) * sp * T0, y: ty - Math.sin(ang) * sp * T0, vx: dir * Math.cos(ang) * sp, vy: Math.sin(ang) * sp, dir, ang, len: L.len, r: L.r,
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
  { const th = theme(); if (th && th.dogWear && fx) drawDogWear(w, h); }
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
      total++; bump = 1; save(KEY.total, total); dirtySync = true; dogFx.wag = 2.2; onTotalChanged(); audio.play('bark_' + (dog.breed || 'shiba'));   // 「汪」：柴犬中音、柯基高一点、哈士奇低一点带「嗷呜」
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
  } else if (kind === 'walls') {   // 星墙：两张叠放的卡片 + 小爱心
    rr(ix - 11, iy - 8, 15, 18, 3); ctx.stroke(); rr(ix - 3, iy - 5, 15, 18, 3); ctx.fillStyle = 'rgba(24,40,86,1)'; ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffe9a8'; ctx.save(); ctx.translate(ix + 4.5, iy + 4); ctx.scale(0.42, 0.42); ctx.beginPath(); ctx.moveTo(0, 6); ctx.bezierCurveTo(-12, -2, -8, -12, 0, -6); ctx.bezierCurveTo(8, -12, 12, -2, 0, 6); ctx.fill(); ctx.restore();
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
  { // 换角色（小圆按钮，在喇叭右边）
    const cx2 = sx + sd + 8 + sd / 2, cy2 = sy + sd / 2;
    ctx.beginPath(); ctx.arc(cx2, cy2, sd / 2, 0, 6.283); ctx.fillStyle = 'rgba(10,20,50,0.6)'; ctx.fill(); ctx.strokeStyle = 'rgba(190,225,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.save(); ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.arc(cx2, cy2 - 3, 3.8, 0, 6.283); ctx.stroke(); ctx.beginPath(); ctx.arc(cx2, cy2 + 8, 6.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx2 + 6, cy2 - 7); ctx.lineTo(cx2 + 9, cy2 - 4); ctx.lineTo(cx2 + 6, cy2 - 1); ctx.stroke(); ctx.restore();
    addHit(cx2 - sd / 2 - 4, sy - 4, sd + 8, sd + 8, () => { pickFirst = false; openModal('pick'); }, true);
  }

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
  const bagN = bag.filter(c => statusOf(c) === 'unused').length + prizes.filter(p => prizeStatus(p) === 'unused' || prizeTodo(p)).length, wl = wq().left;
  iconBtn(cx, cy, bw, bh2, '背包', 'bag', () => { bagScroll = 0; detailUid = null; prizeDetailId = null; openModal('bag'); syncPrizes(); syncCredits(); }, bagN || 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '排行榜', 'rank', () => openRank(), 0); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '许愿', 'wish', () => openWish(), wl || 0, { dim: wl <= 0, glow: wishGlow > 0 }); cx += bw + gap;
  iconBtn(cx, cy, bw, bh2, '星墙', 'walls', () => { wallTab = 0; openWall(); }, 0); cx += bw / 2 + gap + sw2 / 2;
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
  wx.onKeyboardInput && wx.onKeyboardInput(r => { if (modal === 'post') { comp.caption = Array.from((r && r.value) || '').slice(0, 20).join(''); return; } if (modal === 'wish') { wf.text = (r && r.value) || ''; return; } if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || ''; else pf.name = (r && r.value) || ''; } });
  wx.onKeyboardConfirm && wx.onKeyboardConfirm(r => { if (modal === 'post') { comp.editing = false; return; } if (modal === 'wish') { wf.text = (r && r.value) || wf.text; hideWishKb(); return; } if (modal === 'profile') { if (pf.kb === 'dog') pf.dogName = (r && r.value) || pf.dogName; else pf.name = (r && r.value) || pf.name; hideKb(); } });
  wx.onKeyboardComplete && wx.onKeyboardComplete(() => { pf.editing = false; wf.editing = false; comp.editing = false; });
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
  const pz = prizeDetailId && prizes.find(x => x._id === prizeDetailId); if (pz) return drawPrizeDetail(pz);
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
    text('你的愿望被选为本月幸运儿 · 去愿望瓶查看 ›', p.x + p.w / 2, p.y + 83, 13, '#ffd666', 'center', 'bold');
    addHit(p.x + 12, p.y + 66, p.w - 24, 34, () => openBottle('bag'), true); ay0 = 110;
  }
  const todo = prizes.find(prizeTodo), note = prizeNotice || (todo ? '心愿奖励待晒单：' + fmtDate(todo.photoDue).slice(5) + ' 前上传 1–3 张照片' : '');
  if (note) {   // 温和提醒（只在背包里，不在天空）
    rr(p.x + 12, p.y + ay0, p.w - 24, 30, 12); ctx.fillStyle = 'rgba(255,170,150,0.16)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,180,160,0.7)'; ctx.lineWidth = 1; ctx.stroke();
    text(fit(note, p.w - 50, 12, 'bold'), p.x + p.w / 2, p.y + ay0 + 15.5, 12, '#ffc7b8', 'center', 'bold');
    addHit(p.x + 12, p.y + ay0, p.w - 24, 30, () => { if (todo) prizeDetailId = todo._id; prizeNotice = ''; }, true); ay0 += 38;
  }
  const ax = p.x + 12, ay = p.y + ay0, aw = p.w - 24, ah = p.h - ay0 - 14;
  if (!bag.length && !prizes.length) {
    text('背包空空如也', W / 2, p.y + p.h / 2 - 20, 18, '#fff', 'center', 'bold');
    text('点亮带「广告」标的金色流星，', W / 2, p.y + p.h / 2 + 12, 13, 'rgba(255,255,255,0.7)', 'center');
    text('就能把商家优惠券收进背包', W / 2, p.y + p.h / 2 + 32, 13, 'rgba(255,255,255,0.7)', 'center');
    return;
  }
  const CH = 88, GAP = 10, NP = prizes.length, content = (bag.length + NP) * (CH + GAP) - GAP;
  bagScroll = clamp(bagScroll, 0, Math.max(0, content - ah));
  ctx.save(); ctx.beginPath(); ctx.rect(ax, ay, aw, ah); ctx.clip();
  prizes.forEach((pz2, i) => { const y = ay + i * (CH + GAP) - bagScroll; if (y > ay + ah || y + CH < ay) return; drawPrizeCard(pz2, ax, y, aw, CH); const hy = Math.max(y, ay), hb = Math.min(y + CH, ay + ah); if (hb > hy) addHit(ax, hy, aw, hb - hy, () => { prizeDetailId = pz2._id; }, true); });
  bag.forEach((c, i0) => {
    const i = i0 + NP;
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
let giftCheckT = 2;
function frame() {
  const now = Date.now(); let dt = Math.min(0.1, (now - last) / 1000); last = now;   // 低帧率手机也不让时间变慢太多
  t += dt; playTime += dt; if (modal === null) { playSec += dt; if (playSec - playSecSaved > 10) { playSecSaved = playSec; try { wx.setStorageSync('meteor_play_sec', Math.round(playSec)); } catch (e) {} } } blinkT -= dt; if (blinkT < -0.14) blinkT = rand(2.5, 5);
  modalT += dt;
  const live = modal === null || modal === 'pick' || modal === 'profile' || modal === 'privacy';
  if (live) updateMeteors(dt);
  updateDog(dt);
  updateWish(dt);
  updateDecor(dt);
  updateFx(dt);
  updateAudio(dt); updateGreet(dt); updateTheme(dt);
  giftCheckT -= dt; if (giftCheckT <= 0) { giftCheckT = 3; checkGift(); }
  if (dirtySync && Date.now() - lastSync > 4000) syncScore(false);

  hits = [];
  ctx.setTransform(K, 0, 0, K, 0, 0);
  scene.drawSky(ctx, t);
  scene.drawAurora(ctx, t);
  drawDecor();
  drawMeteors();
  land.draw(ctx, t, IMG);
  drawThemeGround();
  drawCharacter();
  drawSnow();
  drawWishFx();
  drawFx();
  if (modal !== 'pick' && !(modal === 'privacy' && !profile) && !(modal === 'profile' && pf.first)) { drawHud(); if (modal === null) drawGreet(); }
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
  else if (modal === 'post') drawComposer();
  requestAnimationFrame(frame);
}

// ======================= 许愿 / 愿望瓶 / 许愿墙（v1.2）=======================
const Wish = require('./wish.js');
const WCFG = config.WISH;
let wishSt = load('meteor_wish', null);
if (!wishSt || typeof wishSt.used !== 'number') wishSt = { used: 0, seenEarned: Wish.earnedFor(total), list: [], myWin: null, winSeen: '' };
function saveWish() { save('meteor_wish', wishSt); }
function wq() { const q = Wish.quota(total, wishSt.used), ev = typeof giftAvail === 'function' ? giftAvail() : null; if (ev) { q.left += 1; q.gift = ev; } return q; }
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
  syncPrizes(); syncCredits();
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
let wallBack = null;
function openWall(tab) {
  wallBack = modal === 'wish' ? 'wish' : (modal === 'wall' ? wallBack : null); if (tab != null) wallTab = tab;
  wallScroll = 0; confirmKey = ''; openModal('wall'); if (wallTab === 1) loadPosts();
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
    const gift = q.gift && q.left - 1 <= Wish.quota(total, wishSt.used).left ? q.gift : (q.gift || null);   // 先用当天到期的节日机会
    return (consent() ? Cloud.wish({ action: 'add', text: v.text, isPublic, clientId, gift: gift ? gift.id : undefined }) : Promise.resolve(null)).then(res => {
      wf.busy = false;
      if (res && res.ok === false) {
        if (res.reason === 'gift_expired' || res.reason === 'gift_used') { if (gift) wishSt.gifts[giftKey(gift)].used = true; saveWish(); toast('圣诞心愿已过期'); }
        else if (res.reason === 'no_chance') { wishSt.used = Math.max(wishSt.used, res.used || 0); saveWish(); toast('许愿机会已用完，继续数流星吧'); }
        else toast('心愿里有不合适的内容，换个说法吧');
        return;
      }
      const w = Wish.makeWish(v.text, (res && res.createdAt) || Date.now(), res && res.id, isPublic, (res && res.tier) || (gift ? Wish.XMAS_TIER(gift) : Wish.nextWishTier(wishSt.used)));
      if (res && res.status === 'approved' && w.wall) w.wall.status = 'approved';
      if (gift) { wishSt.gifts[giftKey(gift)].used = true; } else wishSt.used = Math.max(wishSt.used + 1, (res && res.used) || 0);
      wishSt.list.unshift(w); saveWish();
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
  len *= 0.65; const tx = x - Math.cos(ang) * len, ty = y - Math.sin(ang) * len;
  ctx.save(); ctx.globalAlpha = al; ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createLinearGradient(x, y, tx, ty); g.addColorStop(0, 'rgba(255,248,220,0.95)'); g.addColorStop(0.35, 'rgba(255,214,120,0.5)'); g.addColorStop(1, 'rgba(255,200,120,0)');
  taper(x, y, tx, ty, r * 1.6, g);
  const g2 = ctx.createLinearGradient(x, y, x - Math.cos(ang) * len * 0.45, y - Math.sin(ang) * len * 0.45); g2.addColorStop(0, 'rgba(255,255,255,0.8)'); g2.addColorStop(1, 'rgba(255,255,255,0)');
  taper(x, y, x - Math.cos(ang) * len * 0.45, y - Math.sin(ang) * len * 0.45, r * 0.6, g2);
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
  const tier = q.gift ? Wish.XMAS_TIER(q.gift) : Wish.nextWishTier(wishSt.used);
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
  } else text((wf.editing && Math.floor(t * 2) % 2 === 0 ? '|' : '') + '对着流星许下一个心愿（30 字以内）', fx + 14, y + 22, 14, 'rgba(255,255,255,0.45)', 'left');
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
  text('每月随机挑选幸运儿 · 免单券由' + WCFG.organizer + '出资', cx, y, 12, 'rgba(255,224,150,0.85)', 'center');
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
    text('你的愿望被选为本月幸运儿', bx + 14, by + 19, 14, '#ffd666', 'left', 'bold');
    text(wrapLines('「' + wishSt.myWin.text + '」 · 奖品：' + wishSt.myWin.prize, bw - 28, 12, '', 1)[0], bx + 14, by + 42, 12, 'rgba(255,255,255,0.85)', 'left');
    top += 72;
  }
  const A = listArea(p, top);
  if (!wishSt.list.length) {
    text('愿望瓶还是空的', W / 2, A.y + A.h / 2 - 16, 17, '#fff', 'center', 'bold');
    text('数到 999 颗流星，就能许下第一个心愿', W / 2, A.y + A.h / 2 + 14, 13, 'rgba(255,255,255,0.7)', 'center'); return;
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
      if (w.tier) tag(w.tier.event ? w.tier.label : '最高' + w.tier.cap + '元', tx0 + tw0 + 6, y + 18, '#ffd666', 10.5);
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
  addHit(0, 0, W, H, () => {}); drawPanel(p, null); addHit(p.x, p.y, p.w, p.h, () => {});
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = wallBack || null; });
  wallTabs(p);
  if (wallTab === 1) return drawPostTab(p);
  if (wallTab === 2) return drawShowcaseTab(p);
  // 顶部「本月幸运儿」卡片
  const picks = (wallData && wallData.picks) || [], RH = 30;
  const bx = p.x + 12, bw = p.w - 24, by = p.y + 52, bh = 34 + Math.max(1, picks.length) * RH + 4;
  const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh); g.addColorStop(0, 'rgba(255,214,102,0.34)'); g.addColorStop(1, 'rgba(160,110,255,0.22)');
  rr(bx, by, bw, bh, 16); ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1.4; ctx.stroke();
  text('本月幸运儿', bx + 14, by + 18, 13, '#ffd666', 'left', 'bold');
  text('免单券由' + WCFG.organizer + '出资', bx + bw - 14, by + 18, 11, 'rgba(255,255,255,0.65)', 'right');
  if (!picks.length) text('本月幸运儿还没揭晓，敬请期待', bx + bw / 2, by + 34 + RH / 2, 14, 'rgba(255,255,255,0.8)', 'center', 'bold');
  picks.forEach((pk, i) => {   // 每档一行：档位 + 头像 + 昵称 + 心愿
    const ry0 = by + 34 + i * RH + RH / 2, tt = pk.winner.tier || {};
    font(11, 'bold'); const lbl = tt.event ? tt.label : tt.cap + '元'; const lw = Math.max(44, ctx.measureText(lbl).width + 12);
    rr(bx + 10, ry0 - 10, lw, 20, 10); ctx.fillStyle = 'rgba(255,214,102,0.92)'; ctx.fill(); text(lbl, bx + 10 + lw / 2, ry0 + 0.5, 11, '#4a2c00', 'center', 'bold');
    drawAvatarImg(pk.winner.avatar || 0, bx + lw + 26, ry0, 11);
    const nm = pk.winner.name + (pk.isMe ? '（你）' : ''); font(12.5, 'bold'); const nw = Math.min(ctx.measureText(nm).width, 96);
    text(wrapLines(nm, 96, 12.5, 'bold', 1)[0], bx + lw + 42, ry0, 12.5, '#fff', 'left', 'bold');
    text(wrapLines('「' + pk.winner.text + '」', bw - (lw + 42 + nw + 22), 12, '', 1)[0], bx + lw + 48 + nw, ry0, 12, 'rgba(255,240,210,0.9)', 'left');
  });
  const ry = by + bh + 16;
  text('每月随机挑选幸运儿 · ' + drawTimeText() + '揭晓', bx + 2, ry, 11.5, 'rgba(255,224,150,0.85)', 'left');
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
function drawTimeText() { const d = (GC.draw && GC.draw.day) || 1, h = (GC.draw && GC.draw.hour != null) ? GC.draw.hour : 20; return '每月 ' + d + ' 日 ' + h + ':00'; }
const RULES = () => [
  ['活动名称', '数流星 · 许愿墙「每月幸运儿」'],
  ['主办与出资', '本活动由' + WCFG.organizer + '主办，全部奖品由' + WCFG.organizer + '出资。'],
  ['参与方式', '在游戏中数流星，到达 999、3999、6999、9999 颗各获得一次许愿机会；9999 之后每多 3000 颗再得一次 450 元档许愿机会（12999、15999、18999…）。没用的机会会累积。许愿时勾选「公开到许愿墙」，愿望通过内容审核后展示在许愿墙，即参与当月挑选。免费参与，无需付费，无需分享。'],
  ['挑选方式', '每月随机挑选幸运儿。共 4 个档位，每档一个奖池：20 元、150 元、300 元、450 元。' + drawTimeText() + '（北京时间）开奖，每档各随机挑选一位，每月共 4 位（9999 之后获得的机会进 450 元奖池，每位玩家每档仍只算一条）。一期为上次开奖至本次开奖之间。由系统从当期已通过审核的公开愿望中挑选：每位玩家在每个奖池每期只算一条，使用加密安全随机数，挑选记录（参与名单、随机结果、时间）留档备查。工作人员只做内容审核与反作弊处理，不能指定人选。'],
  ['奖品档位', 'TIERS'],
  ['奖品说明', '奖品为免单券（在合作商家消费时抵扣），不是现金，不可提现、不可转让。幸运儿奖品为当选心愿的档位上限，单次最高 450 元；每月 4 位幸运儿奖品合计不超过 ' + Wish.MONTHLY_CAP + ' 元。'],
  ['结果公布', '结果展示在许愿墙顶部「本月幸运儿」，并在当选玩家的背包和愿望瓶内通知。'],
  ['奖品发放与核销', '开奖后，免单券（金额为当选档位上限）自动放进幸运儿的背包，标注「' + '创融科技心愿奖励' + '」，带唯一券码和二维码，无需填写手机号。出示核销码前须确认核销须知：' + Wish.CONSENT_TEXT],
  ['晒单', '核销后 7 天内，请在背包里上传 1–3 张所购物品的照片（晒单）。照片经安全检测与审核后，在许愿墙「心愿兑现」区展示，只显示昵称和档位；你可以随时「撤回展示」。逾期未上传的，不参加下一次开奖。'],
  ['圣诞心愿', '12 月 25 日（北京时间 0:00–23:59）进入游戏，每位玩家可获得 1 次「圣诞心愿」许愿机会，与流星数无关，当天 23:59 前有效、过期作废。圣诞心愿进入单独的「圣诞心愿」奖池，12 月 26 日随机挑选 1 位圣诞幸运儿，奖品待定（以' + WCFG.organizer + '公布为准），同样发到背包、需要晒单，并适用 30 天内最多当选一次的规定。'],
  ['互动墙', '可以发布 1–3 张照片和 20 字以内的说明，不能留手机号、微信号或链接；照片和文字经安全检测，通过即发布，疑似违规的转人工审核。帖子发布后 +10 颗流星（每天最多 +10）；违规被移除的会收回。可以点赞和送「祝福星」（只是心意，不计数、不兑换），举报满 3 次自动下墙复审。每周点赞最多的帖子成为「本周最受欢迎」，作者 +100 颗流星（只计注册满 3 天、有真实游戏时长账号的赞；同一玩家 4 周内最多一次）。未满 18 周岁可以浏览和点赞，不能发帖。暂不支持评论和聊天。'],
  ['参与资格', '所有玩家均可参与；同一玩家 30 天内最多当选一次（含不同档位）。未满 18 周岁的玩家需在监护人同意下领取奖品。'],
  ['公平与反作弊', '每秒超过 8 次的点击不计数；服务器按当前流星频率校验计数增长，异常账号会被标记并暂停参与，经人工复核后恢复或取消资格。'],
  ['内容规范', '愿望须文明、真实，不得包含违法违规、广告营销、他人隐私等内容。违规或经举报核实的愿望将被移出许愿墙，且不参与挑选。'],
  ['隐私说明', '公开的愿望会展示你的游戏昵称、头像和狗狗名字。不想公开可取消勾选，或随时在愿望瓶里删除。'],
  ['其他', '本活动最终解释以' + WCFG.organizer + '发布的活动规则为准。']
];
const TIER_ROWS = [['999 颗', '约 50 小时', '20 元 · 每月 1 位'], ['3999 颗', '约 200 小时', '150 元 · 每月 1 位'], ['6999 颗', '约 350 小时', '300 元 · 每月 1 位'], ['9999 颗', '约 500 小时', '450 元 · 每月 1 位'], ['之后每 +3000 颗', '每次 +150 小时', '450 元 · 同一池']];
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

// ======================= v1.3：问候气泡 / 节日主题 / 圣诞心愿 / 心愿奖励 + 晒单 / 互动墙 =======================
const Festive = require('./festive.js');
try { const G0 = typeof window !== 'undefined' ? window : GameGlobal; G0.__FestiveNow = () => Festive.bjNow(); G0.__FestiveEvents = Festive.EVENTS; } catch (e) {}
let themeCache = null, themeAt = -1;
function theme() { if (t - themeAt > 1 || themeAt < 0) { themeAt = t; themeCache = Festive.themeOf(GC.themes || null); } return themeCache; }
function sceneHour() { return Festive.bjNow().h; }
// ---- 背景音乐：每秒按时段 / 流星雨选曲 ----
let audioTick = 0;
function updateAudio(dt) {
  audioTick -= dt; if (audioTick > 0) return; audioTick = 1;
  audio.configure(GC); audio.scene(debugHourVal != null ? debugHourVal : sceneHour(), shower.on, GC.bgmSlots);
}
let debugHourVal = null;
// ---- 问候气泡（左上角头像卡片下方；天空不出现文字）----
const greet = { text: '', t: -1, key: '', last: '' };
let greetCheck = 0;
function updateGreet(dt) {
  if (greet.t >= 0) { greet.t += dt; if (greet.t > (GC.greetSec || 4.5) + 0.6) greet.t = -1; }
  greetCheck -= dt; if (greetCheck > 0) return; greetCheck = 2;
  if (modal !== null || !charKind) return;
  const gr = Festive.greeting(GC.greetings || null, profile ? profile.name : '小旅人', dog.name, greet.last);
  if (gr.key !== greet.key) { greet.key = gr.key; greet.last = gr.raw; greet.text = gr.text; greet.t = 0; }
}
function drawGreet() {
  if (greet.t < 0 || !greet.text) return;
  const dur = GC.greetSec || 4.5, a = greet.t < 0.4 ? greet.t / 0.4 : (greet.t > dur ? Math.max(0, 1 - (greet.t - dur) / 0.6) : 1);
  const ar = 26, cy = menu.bottom + 12 + ar, top = cy + 22 + 12, x = 14;
  font(13, 'bold'); const tw = Math.min(W - 40, ctx.measureText(greet.text).width), lines = wrapLines(greet.text, W - 64, 13, 'bold', 2), bw = Math.min(W - 28, Math.max(...lines.map(l => (font(13, 'bold'), ctx.measureText(l).width))) + 28), bh = 14 + lines.length * 19;
  ctx.save(); ctx.globalAlpha = a; const yy = top + (1 - a) * 6;
  rr(x, yy, bw, bh, 14); ctx.fillStyle = 'rgba(255,250,240,0.93)'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + 26, yy - 7); ctx.lineTo(x + 34, yy + 1); ctx.lineTo(x + 18, yy + 1); ctx.closePath(); ctx.fill();
  lines.forEach((l, i) => text(l, x + 14, yy + 17 + i * 19, 13, '#3a2a10', 'left', 'bold'));
  ctx.restore(); void tw;
}
// ---- 节日主题装饰：圣诞帽 / 狗狗小围巾 / 山脊小灯串 / 小圣诞树 / 雪花 ----
let snow = [];
function updateTheme(dt) {
  const th = theme();
  if (!th || !th.snow) { snow.length = 0; return; }
  while (snow.length < 70) snow.push({ x: Math.random() * W, y: Math.random() * H * (snow.length < 60 && t < 1 ? 1 : 0) - 10, r: rand(1, 2.6), v: rand(14, 34), s: rand(0, 6.28) });
  for (const f of snow) { f.y += f.v * dt; f.x += Math.sin(t * 0.8 + f.s) * 10 * dt; if (f.y > H) { f.y = -8; f.x = Math.random() * W; } }
}
function drawSnow() {
  if (!snow.length) return; ctx.save(); ctx.fillStyle = 'rgba(255,255,255,0.8)';
  for (const f of snow) { ctx.globalAlpha = 0.45 + 0.4 * Math.sin(f.s + t); ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill(); }
  ctx.restore();
}
function drawThemeGround() {   // 角色身边的小灯串 + 小圣诞树（画在角色之前）
  const th = theme(); if (!th || !charKind) return;
  const hc = charHeight(), gx = land.peakX, gy = land.peakY + 4;
  if (th.lights) {
    const x0 = gx - hc * 0.95, x1 = gx + hc * 0.95, n = 13, cols = ['#ff6b6b', '#ffd666', '#7ee0a1', '#8fc7ff', '#ffb3d1'];
    ctx.save(); ctx.strokeStyle = 'rgba(40,40,30,0.7)'; ctx.lineWidth = 1; ctx.beginPath();
    const yAt = k => gy + 6 + Math.abs(k - 0.5) * hc * 0.22 + Math.sin(k * Math.PI * 3) * 2.5;
    for (let i = 0; i <= 40; i++) { const k = i / 40; const x = x0 + (x1 - x0) * k; i ? ctx.lineTo(x, yAt(k)) : ctx.moveTo(x, yAt(k)); } ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n, x = x0 + (x1 - x0) * k, y = yAt(k) + 2, on = 0.6 + 0.4 * Math.sin(t * 2.2 + i * 1.7), c = cols[i % cols.length];
      const rg = ctx.createRadialGradient(x, y, 0, x, y, 7); rg.addColorStop(0, c); rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = on; ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(x, y, 7, 0, 6.283); ctx.fill(); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 6.283); ctx.fill();
    }
    ctx.restore();
  }
  if (th.tree) {
    const tx = gx - hc * 0.45, th2 = hc * 0.46, tw = th2 * 0.62, ty = gy + 2;
    ctx.save();
    const glow = ctx.createRadialGradient(tx, ty - th2 * 0.5, 0, tx, ty - th2 * 0.5, th2); glow.addColorStop(0, 'rgba(255,220,140,0.28)'); glow.addColorStop(1, 'rgba(255,220,140,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(tx, ty - th2 * 0.5, th2, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#5a3a1e'; ctx.fillRect(tx - 2.5, ty - th2 * 0.14, 5, th2 * 0.14);
    for (let i = 0; i < 3; i++) { const yb = ty - th2 * (0.12 + i * 0.26), w2 = tw * (1 - i * 0.24); ctx.fillStyle = i % 2 ? '#2f7d4f' : '#286b44'; ctx.beginPath(); ctx.moveTo(tx - w2 / 2, yb); ctx.lineTo(tx + w2 / 2, yb); ctx.lineTo(tx, yb - th2 * 0.42); ctx.closePath(); ctx.fill(); }
    ctx.globalCompositeOperation = 'lighter';
    [[-0.18, 0.25], [0.2, 0.3], [-0.08, 0.5], [0.12, 0.62], [0, 0.38]].forEach((p, i) => { ctx.fillStyle = ['#ff6b6b', '#ffd666', '#8fc7ff', '#ffb3d1', '#ffd666'][i]; ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 3 + i); ctx.beginPath(); ctx.arc(tx + p[0] * tw, ty - th2 * p[1], 1.8, 0, 6.283); ctx.fill(); });
    ctx.globalAlpha = 1; ctx.fillStyle = '#ffe38a'; ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 2 : 4.6, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(tx + Math.cos(a) * r, ty - th2 * 0.96 + Math.sin(a) * r); } ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
function drawSantaHat(w, h, headTop) {   // 在头部坐标系里画（背影）：红色帽身 + 白边 + 白绒球，帽尖垂向一侧
  const bw = w * 0.5, by = headTop + h * 0.075;
  ctx.save();
  ctx.fillStyle = '#d8333f'; ctx.beginPath(); ctx.moveTo(-bw / 2, by); ctx.quadraticCurveTo(-bw * 0.1, by - h * 0.2, bw * 0.55, by - h * 0.1); ctx.quadraticCurveTo(bw * 0.3, by - h * 0.04, bw / 2, by); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.moveTo(bw * 0.05, by); ctx.quadraticCurveTo(bw * 0.25, by - h * 0.08, bw * 0.55, by - h * 0.1); ctx.quadraticCurveTo(bw * 0.3, by - h * 0.03, bw / 2, by); ctx.closePath(); ctx.fill();
  rr(-bw / 2 - 2, by - h * 0.018, bw + 4, h * 0.036, h * 0.018); ctx.fillStyle = '#fff6ea'; ctx.fill();
  ctx.beginPath(); ctx.arc(bw * 0.57, by - h * 0.1, h * 0.022, 0, 6.283); ctx.fill();
  ctx.restore();
}
function drawDogWear(w, h) {   // 狗狗小红围巾（在狗狗坐标系里，脖子位置约在身高 40%）
  const y = -h * 0.6, sw = w * 0.42;
  ctx.save(); ctx.fillStyle = '#d8333f'; rr(-sw / 2, y - h * 0.03, sw, h * 0.065, h * 0.03); ctx.fill();
  ctx.beginPath(); ctx.moveTo(sw * 0.15, y + h * 0.02); ctx.lineTo(sw * 0.38, y + h * 0.17); ctx.lineTo(sw * 0.02, y + h * 0.14); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-sw / 2 + 2, y); ctx.lineTo(sw / 2 - 2, y); ctx.stroke();
  ctx.restore();
}
// ---- 节日赠送的许愿机会（圣诞心愿）：活动当天进入游戏送 1 次，当天 23:59 前有效，每人一次 ----
function giftEvent() { const ev = Festive.eventOf(GC.events || null); return ev && ev.type === 'giftWish' ? ev : null; }
function giftKey(ev) { return ev.id + Festive.bjNow().y; }
function giftAvail() { const ev = giftEvent(); if (!ev) return null; const g0 = (wishSt.gifts || {})[giftKey(ev)]; return g0 && !g0.used && g0.day === Festive.bjNow().key ? ev : null; }
function checkGift() {
  const ev = giftEvent(); if (!ev || modal !== null || !charKind) return;
  wishSt.gifts = wishSt.gifts || {}; const k = giftKey(ev);
  if (wishSt.gifts[k]) return;
  wishSt.gifts[k] = { day: Festive.bjNow().key, used: false, at: Date.now() }; saveWish();
  giftFx(); greet.key = ''; greetCheck = 0;   // 问候气泡会提到圣诞心愿
}
function giftFx() {   // 礼物特效：许愿按钮发光 + 金色礼花从许愿按钮绽开（天空不出现文字）
  wishGlow = 12; audio.play('chime');
  const bx = W / 2, by = H - safeBottom - 14 - 28;
  for (let i = 0; i < 46; i++) { const a = -Math.PI * Math.random(), s = rand(80, 260); particles.push({ x: bx, y: by, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.8, 1.5), max: 1.5, size: rand(1.5, 3.4), color: Math.random() < 0.5 ? '255,214,102' : '255,120,120', star: Math.random() < 0.4 }); }
}
// ---- 奖励额度（互动墙发帖 +10、本周最受欢迎 +100）：服务端记账，客户端只「应用」新到账部分 ----
let creditSt = load('meteor_credit', { applied: 0, seen: [] });
function applyCredit(bal, list) {
  if (typeof bal !== 'number') return;
  const d = bal - (creditSt.applied || 0); if (!d) return;
  total = Math.max(0, total + d); creditSt.applied = bal; save('meteor_credit', creditSt); save(KEY.total, total); bump = 1; dirtySync = true; onTotalChanged();
  if (list) { const pop = list.filter(c => c.reason === 'popular' && creditSt.seen.indexOf(c.ref + c.day) < 0); if (pop.length) { prizeNotice = '你的帖子成为「本周最受欢迎」，+' + pop[0].amount + ' 颗流星已到账'; pop.forEach(c => creditSt.seen.push(c.ref + c.day)); save('meteor_credit', creditSt); } }
}
function syncCredits() { Cloud.credits().then(r => { if (r && r.ok) applyCredit(r.balance, r.list); }); }
let prizeNotice = '';
// ---- 心愿奖励：开奖后免单券自动进背包 ----
let prizes = load('meteor_prizes', []); if (!Array.isArray(prizes)) prizes = [];
let prizeDetailId = null, prizeConsent = false, prizeBusy = false;
function syncPrizes() { Cloud.prize({ action: 'list' }).then(r => { if (r && r.ok) { const fresh = r.prizes.filter(p => !prizes.some(q => q._id === p._id)); prizes = r.prizes; save('meteor_prizes', prizes); if (fresh.length) prizeNotice = '心愿兑现啦！' + fresh[0].prizeText + '已放进背包'; } }); }
function prizeStatus(p) { if (p.status === 'used') return 'used'; if (Date.now() > p.expireAt) return 'expired'; return 'unused'; }
function prizeTodo(p) { return p.redeemedAt && !(p.photos && p.photos.length) && p.photoDue > Date.now(); }
function updPrize(p) { const i = prizes.findIndex(x => x._id === p._id); if (i >= 0) prizes[i] = p; else prizes.unshift(p); save('meteor_prizes', prizes); }
function prizeAct(p, data, ok) { prizeBusy = true; return Cloud.prize(Object.assign({ id: p._id }, data)).then(r => { prizeBusy = false; if (r && r.ok) { updPrize(r.prize); ok && ok(r.prize); } else toast(r && r.reason === 'media_risky' ? '照片可能不太合适，换一张试试吧' : '操作没有成功，请稍后再试'); }); }
function chooseImages(n, cb) {
  try {
    wx.chooseMedia({ count: n, mediaType: ['image'], sizeType: ['compressed'], sourceType: ['album', 'camera'],
      success: r => cb((r.tempFiles || []).slice(0, n).map(f => ({ path: f.tempFilePath, name: f.name || '' }))), fail: () => {} });
  } catch (e) { toast('当前环境不支持选择照片'); }
}
function uploadPrizePhotos(p) {
  chooseImages(Wish.PHOTO_MAX, files => {
    if (!files.length) return; toast('正在上传…');
    Cloud.uploadImages(files, 'prize').then(up => { if (!up) { toast('上传失败，请稍后再试'); return; } prizeAct(p, { action: 'photos', photos: up }, q => toast(q.photoStatus === 'approved' ? '晒单成功，已展示在「心愿兑现」' : '已提交，审核通过后展示')); });
  });
}
const imgCache = {};
function netImg(url) {   // 照片（dataURL / 云存储临时链接）
  if (!url || /^demo:/.test(url)) return null;
  if (imgCache[url]) return imgCache[url].ok ? imgCache[url].im : null;
  const im = wx.createImage(); imgCache[url] = { im, ok: false }; im.onload = () => { imgCache[url].ok = true; }; im.src = url; return null;
}
function drawPhoto(url, x, y, w, h, r) {   // 圆角裁切显示；示例图（demo:xxx）用渐变星空代替
  ctx.save(); rr(x, y, w, h, r || 10); ctx.clip();
  const im = netImg(url);
  if (im) { const k = Math.max(w / im.width, h / im.height), iw = im.width * k, ih = im.height * k; ctx.drawImage(im, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih); }
  else {
    const seed = (url || '').length, g0 = ctx.createLinearGradient(x, y, x + w, y + h); g0.addColorStop(0, ['#1d2f6b', '#3a2a6b', '#183e5c'][seed % 3]); g0.addColorStop(1, '#0b1430'); ctx.fillStyle = g0; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; for (let i = 0; i < 14; i++) { const sx = x + ((i * 37 + seed * 13) % 100) / 100 * w, sy = y + ((i * 53 + seed * 7) % 100) / 100 * h * 0.7; ctx.fillRect(sx, sy, 1.5, 1.5); }
    ctx.fillStyle = '#0a1026'; ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w * 0.35, y + h * 0.7); ctx.lineTo(x + w * 0.6, y + h * 0.82); ctx.lineTo(x + w, y + h * 0.66); ctx.lineTo(x + w, y + h); ctx.fill();
  }
  ctx.restore();
}
function drawPrizeCard(p, x, y, w, h) {   // 背包里的「心愿兑现」券（自家奖励，不标「广告」）
  const s = prizeStatus(p), dead = s !== 'unused';
  const g0 = ctx.createLinearGradient(x, y, x + w, y + h); g0.addColorStop(0, dead ? 'rgba(160,140,90,0.25)' : 'rgba(255,200,90,0.42)'); g0.addColorStop(1, 'rgba(255,120,170,0.22)');
  rr(x, y, w, h, 16); ctx.fillStyle = g0; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.save(); ctx.fillStyle = '#ffd666'; ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 7 : 16, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(x + 40 + Math.cos(a) * r, y + h / 2 + Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.restore();
  text('心愿兑现', x + 40, y + h - 12, 10.5, '#ffe9a8', 'center', 'bold');
  text(p.label, x + 76, y + 20, 12.5, '#fff', 'left', 'bold');
  text(p.prizeText, x + 76, y + 44, 20, dead ? '#e8dcc0' : '#ffd666', 'left', 'bold');
  text(prizeTodo(p) ? '待晒单 · 还剩 ' + Math.max(1, Math.ceil((p.photoDue - Date.now()) / 86400e3)) + ' 天' : ('「' + fit(p.wishText || '', w - 150, 11) + '」'), x + 76, y + 66, 11, prizeTodo(p) ? '#ffb3a0' : 'rgba(255,255,255,0.7)', 'left', 'bold');
  chip(p.status === 'used' ? '已核销' : STATUS_TXT[s], x + w - 44, y + h / 2, p.status === 'used' ? '#9aa3b5' : STATUS_COL[s]);
}
// ---- 心愿奖励详情（背包里点开）：核销须知（必须确认）→ 出示核销码 → 核销 → 7 天内晒单 ----
function drawPrizeDetail(p) {
  const P = panelRect(true), s = prizeStatus(p);
  addHit(0, 0, W, H, () => {}); drawPanel(P, '心愿兑现'); addHit(P.x, P.y, P.w, P.h, () => {});
  rr(P.x + 12, P.y + 14, 58, 32, 16); ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
  text('‹ 返回', P.x + 41, P.y + 31, 14, '#fff', 'center', 'bold'); addHit(P.x + 6, P.y + 8, 70, 44, () => { prizeDetailId = null; prizeConsent = false; }, true);
  closeX(P.x + P.w - 26, P.y + 28, () => { prizeDetailId = null; prizeConsent = false; modal = null; });
  const cx = P.x + P.w / 2; let y = P.y + 74;
  tag(p.label, cx - 56, y, '#ffd666', 12); y += 34;
  text(p.prizeText, cx, y, 30, '#ffd666', 'center', 'bold'); y += 26;
  text(p.tierLabel + ' · 你的心愿「' + fit(p.wishText || '', P.w - 150, 12) + '」', cx, y, 12, 'rgba(255,255,255,0.75)', 'center'); y += 16;
  const qs = clamp(P.h - 500, 100, 160); y += 8; const qx = cx - qs / 2;
  if (p.consentAt) { ctx.save(); ctx.globalAlpha = s === 'unused' ? 1 : 0.5; drawQR(p.code, qx, y, qs, s !== 'unused'); ctx.restore(); }
  else { rr(qx, y, qs, qs, 10); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]); text('确认核销须知后', cx, y + qs / 2 - 9, 12.5, 'rgba(255,255,255,0.8)', 'center', 'bold'); text('显示核销码', cx, y + qs / 2 + 11, 12.5, 'rgba(255,255,255,0.8)', 'center', 'bold'); }
  y += qs + 20;
  if (p.consentAt) { font(16, 'bold'); const st = 10.6; let sx = cx - p.code.length * st / 2 + st / 2; for (let i = 0; i < p.code.length; i++) text(p.code[i], sx + i * st, y, 16, '#fff', 'center', 'bold'); }
  y += 24; text(p.status === 'used' ? '已核销 ' + fmtDate(p.redeemedAt) : '有效期至 ' + fmtDate(p.expireAt), cx, y, 12, 'rgba(255,255,255,0.65)', 'center');
  // 晒单状态
  y += 22;
  if (p.redeemedAt) {
    const PS = { none: '待晒单', pending: '晒单审核中', approved: p.withdrawn ? '晒单已通过 · 已撤回展示' : '晒单已通过 · 展示在「心愿兑现」', rejected: '晒单未通过，请重新上传' }[p.photoStatus || 'none'];
    text(PS, cx, y, 13, p.photoStatus === 'approved' ? '#3ddc97' : '#ffd666', 'center', 'bold'); y += 20;
    if (prizeTodo(p)) text('请在 ' + fmtDate(p.photoDue) + ' 前上传 1–3 张晒单照片，逾期不参加下次开奖', cx, y, 11, '#ffb3a0', 'center');
    if (p.photos && p.photos.length) { const n = p.photos.length, pw = 58, gx0 = cx - (n * pw + (n - 1) * 8) / 2; p.photos.forEach((ph, i) => drawPhoto(ph.url || ph, gx0 + i * (pw + 8), y + 10, pw, pw, 8)); }
  }
  const bw = P.w - 44, bx = P.x + 22, y2 = P.y + P.h - 18 - 40, y1 = y2 - 10 - 46;
  if (!p.consentAt) button(bx, y1, bw, 46, '查看核销须知并出示核销码', 'primary', () => { prizeConsent = true; });
  else if (p.status !== 'used') { button(bx, y1, bw, 46, '到店出示核销码，商家扫码核销', 'plain', () => toast('请把核销码给商家扫一扫')); button(bx, y2, bw, 40, '模拟商家核销（仅演示）', 'demo', () => prizeAct(p, { action: 'redeem' }, () => { audio.play('chime'); toast('演示：已核销，记得 7 天内晒单哦'); })); }
  else {
    if (p.photoStatus !== 'approved' && p.photoStatus !== 'pending') button(bx, y1, bw, 46, '上传晒单照片（1–3 张）', 'primary', () => uploadPrizePhotos(p));
    if (p.photoStatus === 'approved' || p.photoStatus === 'pending') button(bx, y2, bw, 40, p.withdrawn ? '恢复展示' : '撤回展示', 'demo', () => prizeAct(p, { action: 'withdraw', on: !p.withdrawn }, q => toast(q.withdrawn ? '已撤回，照片不再公开展示' : '已恢复展示')));
  }
  if (prizeConsent) {   // 一次性核销须知：必须确认才能出示核销码；记录同意时间
    dim(0.6); const cw = W - 60, chh = 270, cx0 = 30, cy0 = (H - chh) / 2; addHit(0, 0, W, H, () => {});
    rr(cx0, cy0, cw, chh, 18); ctx.fillStyle = 'rgba(20,32,74,0.98)'; ctx.fill(); ctx.strokeStyle = '#ffd666'; ctx.lineWidth = 1.4; ctx.stroke();
    text('核销须知', W / 2, cy0 + 30, 17, '#ffd666', 'center', 'bold');
    wrapLines(Wish.CONSENT_TEXT, cw - 36, 13.5, 'bold').forEach((l, i) => text(l, cx0 + 18, cy0 + 64 + i * 22, 13.5, '#fff', 'left', 'bold'));
    button(cx0 + 16, cy0 + chh - 58, (cw - 44) / 2, 42, '取消', 'plain', () => { prizeConsent = false; });
    button(cx0 + 28 + (cw - 44) / 2, cy0 + chh - 58, (cw - 44) / 2, 42, '我已知晓并确认', 'primary', () => { prizeConsent = false; prizeAct(p, { action: 'consent' }, () => toast('已确认，可出示核销码')); });
  }
}
// ---- 墙：三个分页「许愿墙 | 互动墙 | 心愿兑现」----
let wallTab = 0, postData = null, postLoading = false, postScroll = 0, showScroll = 0;
function wallTabs(p) {
  const tabs = ['许愿墙', '互动墙', '心愿兑现'], tw = Math.min(88, (p.w - 90) / 3), x0 = p.x + p.w / 2 - tw * 1.5 - 8, y = p.y + 14;
  rr(x0 - 4, y - 2, tw * 3 + 8, 32, 16); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  tabs.forEach((s, i) => {
    const x = x0 + i * tw; if (i === wallTab) { rr(x, y, tw, 28, 14); ctx.fillStyle = 'rgba(255,214,102,0.9)'; ctx.fill(); }
    text(s, x + tw / 2, y + 14.5, 13.5, i === wallTab ? '#4a2c00' : 'rgba(255,255,255,0.85)', 'center', 'bold');
    addHit(x, y - 4, tw, 36, () => { wallTab = i; if (i === 1) loadPosts(); if (i !== 0 && !wallData) openWall(i); }, true);
  });
}
function loadPosts() { postLoading = true; Cloud.post({ action: 'list' }).then(r => { postLoading = false; postData = r && r.ok ? r : null; if (r && r.ok) applyCredit(r.credit); }); }
function heart(x, y, on, s) { ctx.save(); ctx.translate(x, y); ctx.scale(s || 0.8, s || 0.8); ctx.beginPath(); ctx.moveTo(0, 6); ctx.bezierCurveTo(-12, -2, -8, -12, 0, -6); ctx.bezierCurveTo(8, -12, 12, -2, 0, 6); ctx.fillStyle = on ? '#ff6b8a' : 'rgba(255,255,255,0)'; ctx.fill(); ctx.strokeStyle = on ? '#ff6b8a' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore(); }
function starIcon(x, y, r, on) { ctx.save(); ctx.beginPath(); for (let i = 0; i < 10; i++) { const rr2 = i % 2 ? r * 0.45 : r, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2); } ctx.closePath(); if (on) { ctx.fillStyle = '#ffd666'; ctx.fill(); } ctx.strokeStyle = on ? '#ffd666' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.6; ctx.stroke(); ctx.restore(); }
function drawPostTab(p) {
  const A0 = listArea(p, 56);
  if (postLoading && !postData) { text('正在加载互动墙…', W / 2, A0.y + 60, 14, 'rgba(255,255,255,0.7)', 'center'); return; }
  if (!postData) { text('互动墙暂时无法加载，请稍后再试', W / 2, A0.y + 60, 14, 'rgba(255,255,255,0.7)', 'center'); return; }
  let top = A0.y;
  // 本周最受欢迎（只展示，点赞最多；同票取最早）
  const pop = postData.popular;
  { const bh = 74; const g0 = ctx.createLinearGradient(A0.x, top, A0.x + A0.w, top + bh); g0.addColorStop(0, 'rgba(255,140,170,0.32)'); g0.addColorStop(1, 'rgba(255,214,102,0.22)');
    rr(A0.x, top, A0.w, bh, 14); ctx.fillStyle = g0; ctx.fill(); ctx.strokeStyle = '#ff9ab0'; ctx.lineWidth = 1.2; ctx.stroke();
    text('本周最受欢迎', A0.x + 12, top + 16, 12.5, '#ffd0dc', 'left', 'bold');
    if (pop) { drawPhoto(pop.photos[0], A0.x + 12, top + 26, 40, 40, 8); text(fit(pop.author.name, A0.w - 150, 13, 'bold'), A0.x + 60, top + 38, 13, '#fff', 'left', 'bold'); text(fit(pop.caption || '（无文字）', A0.w - 150, 12), A0.x + 60, top + 56, 12, 'rgba(255,255,255,0.8)', 'left'); heart(A0.x + A0.w - 50, top + 46, true, 0.8); text(String(pop.likes), A0.x + A0.w - 38, top + 47, 12, '#ff9ab0', 'left', 'bold'); }
    else text('本周还没有帖子，来发第一条吧', A0.x + A0.w / 2, top + 46, 13, 'rgba(255,255,255,0.8)', 'center');
    top += bh + 10; }
  // 发帖按钮（未满 18 岁可看可赞，不能发）
  const can = Wish.canPost(profile);
  button(A0.x, top, A0.w, 38, can ? '＋ 发布照片（审核通过 +' + ((GC.postReward || {}).amount || 10) + ' 颗流星，每天 1 次）' : '未满 18 岁可以浏览和点赞，暂不能发帖', can ? 'primary' : 'plain', () => { if (can) openComposer(); });
  top += 48;
  const A = { x: A0.x, y: top, w: A0.w, h: A0.y + A0.h - top };
  const posts = postData.posts, pw = Math.floor((A.w - 28 - 16) / 3), hOf = q => 70 + pw + (q.caption ? 20 : 0), tot = posts.reduce((s, q) => s + hOf(q) + 10, 0);
  postScroll = clamp(postScroll, 0, Math.max(0, tot - A.h));
  ctx.save(); ctx.beginPath(); ctx.rect(A.x, A.y, A.w, A.h); ctx.clip();
  let y = A.y - postScroll;
  posts.forEach(q => {
    const h = hOf(q), au = q.author || {};
    if (y + h > A.y && y < A.y + A.h) {
      rr(A.x, y, A.w, h, 14); ctx.fillStyle = q.mine ? 'rgba(255,214,102,0.1)' : 'rgba(255,255,255,0.07)'; ctx.fill(); ctx.strokeStyle = 'rgba(190,225,255,0.25)'; ctx.lineWidth = 1; ctx.stroke();
      drawAvatarImg(au.avatar || 0, A.x + 28, y + 24, 15);
      text((au.name || '神秘玩家') + (au.dogName ? ' 和 ' + au.dogName : ''), A.x + 52, y + 18, 12.5, 'rgba(255,255,255,0.92)', 'left', 'bold');
      text(Wish.fmtDate(q.createdAt).slice(5, 16) + (q.status === 'pending' ? ' · 审核中' + (q.rewardNote ? '（' + q.rewardNote + '）' : '') : ''), A.x + 52, y + 35, 10.5, q.status === 'pending' ? '#ffd666' : 'rgba(255,255,255,0.5)', 'left');
      q.photos.slice(0, 3).forEach((u, i) => drawPhoto(u, A.x + 14 + i * (pw + 8), y + 48, pw, pw, 10));
      if (q.caption) text(fit(q.caption, A.w - 28, 13.5, 'bold'), A.x + 14, y + 60 + pw, 13.5, '#fff', 'left', 'bold');
      const by2 = y + h - 14;
      heart(A.x + 24, by2, q.liked); text(String(q.likes || 0), A.x + 36, by2 + 1, 12, q.liked ? '#ff9ab0' : 'rgba(255,255,255,0.75)', 'left', 'bold');
      if (by2 - 14 > A.y && by2 < A.y + A.h) addHit(A.x + 6, by2 - 16, 60, 32, () => { q.liked = !q.liked; q.likes = Math.max(0, (q.likes || 0) + (q.liked ? 1 : -1)); Cloud.post({ action: 'like', id: q.id }); }, true);
      starIcon(A.x + 92, by2, 8, q.blessed); text(q.blessed ? '已送祝福星' : '送祝福星', A.x + 104, by2 + 1, 11.5, q.blessed ? '#ffd666' : 'rgba(255,255,255,0.75)', 'left');
      if (by2 - 14 > A.y && by2 < A.y + A.h) addHit(A.x + 78, by2 - 16, 96, 32, () => { if (!q.blessed) { q.blessed = true; Cloud.post({ action: 'bless', id: q.id }); burst(A.x + 92, by2, true); } }, true);
      const k = (q.mine ? 'pdel_' : 'prep_') + q.id, conf = confirmKey === k && confirmT > 0;
      text(conf ? (q.mine ? '确认删除？' : '确认举报？') : (q.mine ? '删除' : '举报'), A.x + A.w - 14, by2 + 1, 11.5, conf ? '#ff8a8a' : 'rgba(255,255,255,0.45)', 'right');
      if (by2 - 14 > A.y && by2 < A.y + A.h) addHit(A.x + A.w - 86, by2 - 16, 86, 32, () => twoStep(k, () => { if (q.mine) { Cloud.post({ action: 'delete', id: q.id }); postData.posts = postData.posts.filter(x => x !== q); toast('已删除'); } else { Cloud.post({ action: 'report', id: q.id }); toast('已举报，我们会尽快核实'); } }), true);
    }
    y += h + 10;
  });
  ctx.restore();
  if (!posts.length) text('还没有帖子', W / 2, A.y + 40, 13, 'rgba(255,255,255,0.7)', 'center');
}
function drawShowcaseTab(p) {   // 心愿兑现：只展示「核销即同意展示 + 管理员通过 + 未撤回」的晒单，只显示昵称和档位
  const A = listArea(p, 56), list = (wallData && wallData.showcase) || [];
  text('幸运儿的心愿兑现啦（仅显示昵称和档位）', A.x + 4, A.y + 10, 12, 'rgba(255,224,150,0.85)', 'left');
  const B = { x: A.x, y: A.y + 26, w: A.w, h: A.h - 26 };
  if (!list.length) { text('还没有晒单，敬请期待', W / 2, B.y + 60, 14, 'rgba(255,255,255,0.75)', 'center'); return; }
  const pw = Math.floor((B.w - 28 - 16) / 3), hOf = () => 56 + pw, tot = list.length * (hOf() + 10);
  showScroll = clamp(showScroll, 0, Math.max(0, tot - B.h));
  ctx.save(); ctx.beginPath(); ctx.rect(B.x, B.y, B.w, B.h); ctx.clip();
  let y = B.y - showScroll;
  list.forEach(s => {
    const h = hOf();
    rr(B.x, y, B.w, h, 14); ctx.fillStyle = 'rgba(255,214,102,0.1)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,102,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    drawAvatarImg(s.avatar || 0, B.x + 26, y + 22, 13);
    text(s.name, B.x + 46, y + 22, 13, '#fff', 'left', 'bold'); font(13, 'bold'); tag(s.tierLabel + ' · ' + s.prizeText, B.x + 52 + ctx.measureText(s.name).width, y + 22, '#ffd666', 10.5);
    s.photos.slice(0, 3).forEach((u, i) => drawPhoto(u, B.x + 14 + i * (pw + 8), y + 40, pw, pw, 10));
    y += h + 10;
  });
  ctx.restore();
}
// ---- 发帖 ----
const comp = { photos: [], caption: '', busy: false, editing: false };
function openComposer() { comp.photos = []; comp.caption = ''; comp.busy = false; openModal('post'); }
function drawComposer() {
  dim(0.74); const p = panelRect(false); addHit(0, 0, W, H, () => {}); drawPanel(p, '发布到互动墙'); addHit(p.x, p.y, p.w, p.h, () => { if (comp.editing) { comp.editing = false; try { wx.hideKeyboard && wx.hideKeyboard({}); } catch (e) {} } });
  closeX(p.x + p.w - 26, p.y + 28, () => { modal = 'wall'; });
  const pw = Math.floor((p.w - 48 - 16) / 3); let y = p.y + 66;
  for (let i = 0; i < 3; i++) {
    const x = p.x + 24 + i * (pw + 8), u = comp.photos[i];
    if (u) { drawPhoto(u.path, x, y, pw, pw, 12); text('×', x + pw - 12, y + 12, 16, '#fff', 'center', 'bold'); addHit(x + pw - 28, y, 28, 28, () => comp.photos.splice(i, 1), true); }
    else { rr(x, y, pw, pw, 12); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.stroke(); ctx.setLineDash([]); text('＋', x + pw / 2, y + pw / 2 - 6, 26, 'rgba(255,255,255,0.7)', 'center'); text('照片', x + pw / 2, y + pw / 2 + 20, 12, 'rgba(255,255,255,0.6)', 'center'); addHit(x, y, pw, pw, () => chooseImages(3 - comp.photos.length, f => { comp.photos = comp.photos.concat(f).slice(0, 3); }), true); }
  }
  y += pw + 16;
  rr(p.x + 24, y, p.w - 48, 50, 12); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill(); ctx.strokeStyle = comp.editing ? '#ffd666' : 'rgba(255,255,255,0.35)'; ctx.stroke();
  text(comp.caption || '写一句说明（选填，20 字以内）', p.x + 38, y + 25, 14, comp.caption ? '#fff' : 'rgba(255,255,255,0.5)', 'left', comp.caption ? 'bold' : '');
  text(Array.from(comp.caption).length + '/20', p.x + p.w - 34, y + 25, 11, 'rgba(255,255,255,0.5)', 'right');
  addHit(p.x + 24, y, p.w - 48, 50, () => { comp.editing = true; try { wx.showKeyboard({ defaultValue: comp.caption, maxLength: 20, multiple: false, confirmHold: false, confirmType: 'done' }); } catch (e) {} }, true);
  y += 66;
  wrapLines('不要留手机号、微信号或链接；照片和文字会经过安全检测，通过后自动发布。审核通过 +' + ((GC.postReward || {}).amount || 10) + ' 颗流星（每天最多 +' + ((GC.postReward || {}).dailyCap || 10) + '）。', p.w - 48, 12).forEach((l, i) => text(l, p.x + 24, y + i * 18, 12, 'rgba(255,255,255,0.6)', 'left'));
  button(p.x + 24, p.y + p.h - 70, p.w - 48, 46, comp.busy ? '发布中…' : '发布', 'primary', () => submitPost());
}
function submitPost() {
  if (comp.busy) return; if (!comp.photos.length) { toast('先选 1–3 张照片吧'); return; }
  const v = Wish.validateCaption(comp.caption, config.BAD_WORDS); if (v.err) { toast(v.err); return; }
  comp.busy = true;
  Cloud.uploadImages(comp.photos, 'post').then(up => {
    if (!up) { comp.busy = false; toast('上传失败，请稍后再试'); return; }
    return Cloud.post({ action: 'add', caption: v.text, photos: up }).then(r => {
      comp.busy = false;
      if (!r || !r.ok) { toast((r && r.msg) || (r && r.reason === 'minor' ? '未满 18 岁暂不能发帖' : '发布没有成功，请稍后再试')); return; }
      toast(r.auto ? '已发布' : '已提交，审核通过后展示'); modal = 'wall'; wallTab = 1; loadPosts();
    });
  });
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
    else if (modal === 'wall') { if (wallTab === 1) postScroll -= dy; else if (wallTab === 2) showScroll -= dy; else wallScroll -= dy; }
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
spawner.next = rand(GC.firstSpawnSec[0], GC.firstSpawnSec[1]);   // 第一颗可点流星：进入主场景后 5–10 秒（以前开局 4 颗不计预算且常被弹窗挡住）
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
    setChar: k => { charKind = k; save(KEY.char, k); modal = null; }, openBag: () => { bagScroll = 0; detailUid = null; prizeDetailId = null; openModal('bag'); }, openRank,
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
    dogCatch: () => { dogFx.nextCatch = playTime; if (dogDue()) dogLaunch(); },   // 测试用：立即让狗狗接下一颗普通流星
    setBreed, get dog() { return dog; }, get dogJump() { return dogFx.jump; },
    popup: i => { gotCoupon = bag[i || 0]; openModal('coupon'); },
    setDate: (o) => { Festive.setDebugDate(o); debugHourVal = o ? o.h : null; if (o) { const dw = new Date(Date.UTC(o.y, o.mo - 1, o.d)).getUTCDay(); Merchants.setDebugTime({ hour: o.h, dow: dw }); } else Merchants.setDebugTime(null); themeAt = -1; greet.key = ''; greetCheck = 0; },
    get greet() { return greet; }, get theme() { return theme(); }, get audioTrack() { return audio.track; }, get snowN() { return snow.length; }, checkGift, giftFx,
    get prizes() { return prizes; }, syncPrizes, openPrize: (id) => { modal = 'bag'; prizeDetailId = id; }, consentPrize: () => { prizeConsent = true; }, get prizeConsent() { return prizeConsent; },
    prizeAct: (id, data) => prizeAct(prizes.find(x => x._id === id), data), setWallTab: (i) => { wallTab = i; if (i === 1) loadPosts(); }, get posts() { return postData; }, loadPosts, openComposer, get comp() { return comp; }, submitPost, syncCredits, get credit() { return creditSt; },
    get playSec() { return playSec; }, get nextSpawn() { return spawner.next; }, get rate() { return { iv: spawner.iv || GameCfg.intervalAt(GC, gnow(), isNewbie()), key: GameCfg.rateKey(GC, gnow(), isNewbie()), perHour: GameCfg.perHourAt(GC, gnow(), isNewbie()) }; }, setNow: (ms) => { clockOffset = ms == null ? 0 : ms - Date.now(); }, get couponInfo() { return { today: couponsToday(), active: hasActiveCoupons(), since: sinceCoupon }; }, drainStock: () => { merchantList.forEach(m => (m.coupons || []).forEach(c => { c.stock = 0; })); }, setBag: (list) => { bag = list; save(KEY.bag, bag); }, get spawnerState() { return { next: spawner.next, since: spawner.since, key: spawner.key }; }, setPlaySec: (v) => { playSec = v; },
    setHour: (h, dow) => { Merchants.setDebugTime(h == null ? null : { hour: h, dow: dow == null ? 3 : dow }); }, get timeNow() { return Merchants.bjTime(); },
    openPrivacy: () => openModal('privacy'), startFlow, consent, get ctx() { return playerCtx(); }, get locState() { return locState; }, get behavior() { return behavior; },
    agree: () => { privacy = { agreed: true, v: config.PRIVACY_VERSION, at: Date.now() }; save(KEY2.privacy, privacy); },
    setLocOn: v => { locOn = !!v; save(KEY2.locOn, locOn); }, fetchLocation, get merchants() { return merchantList; }, pickCoupon: () => Merchants.pickCoupon(merchantList, playerCtx()), step2: () => { openProfile(true, null, 2); },
    openDetail: i => { detailUid = bag[i || 0].uid; openModal('bag'); }, openPick: () => { pickFirst = false; openModal('pick'); }
  };
} catch (e) {}
