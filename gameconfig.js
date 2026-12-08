/**
 * 流星频率等「可远程调节」的游戏参数（v1.2）。
 * 正式版：云数据库集合 game_config 里 _id='current' 的文档（云函数 getConfig 读取），游戏启动时和每 10 分钟拉一次；
 * 拉不到就用本地缓存，再不行用这里的 DEFAULTS。syncScore 用同一份参数在服务端校验计数增长（兼作防作弊）。
 */
const DEFAULTS = {
  version: 1,
  // v1.3.2 流星频率按时段（北京时间，start ≤ 时刻 < end；start > end 表示跨午夜）：
  //   高峰 4 段每 17–23 秒一颗（平均 20 秒 ≈ 每小时 180 颗），其余时段每 50–70 秒一颗（平均 60 秒 ≈ 每小时 60 颗）。
  //   20–21 点流星雨（最多 5 颗）、狗狗接流星都算在当小时总数以内；新手期与时段叠加时取间隔短的那个。
  meteorRate: { min: 50, max: 70, peaks: [
    { start: '07:00', end: '09:00', min: 17, max: 23 },   // 上班路上
    { start: '12:00', end: '14:00', min: 17, max: 23 },   // 午休
    { start: '17:30', end: '19:00', min: 17, max: 23 },   // 下班路上
    { start: '20:00', end: '22:00', min: 17, max: 23 }    // 晚上 8–10 点
  ] },
  maxOnScreen: 2,                 // 同屏最多可点流星数（流星雨也遵守）
  couponRatio: 0.067, couponPity: 15,           // v1.3.3 券流星：每颗 6.7% 随机 + 连续 15 颗没出券下一颗必出（保底）→ 实际平均每 10 颗 1 张
  couponDailyCap: 5,              // 每个玩家每天（北京时间）最多领 5 张券；领满后当天不再出券流星（服务端 drawCoupon 同样限制）
  shower: { daily: true, size: 5, ratePerSec: 1, randomChance: 0, intervalSec: [60, 900] },   // 流星雨：每天只在 20–21 点窗口里来 1 场、最多 5 颗；randomChance>0 时窗口外也可能来（默认 0）
  dailyWindow: { startHour: 20, endHour: 21, spawnMult: 1 },  // 每晚 20–21 点（北京时间）流星雨窗口；券比例与全天一致（可远程加 couponRatio/couponPity 单独设）
  dogIntervalSec: [270, 330],     // v1.3.2：狗狗约每 5 分钟（4.5–5.5 分钟）接住「下一颗普通流星」（占用预算，不额外加流星）
  decorPerMin: 14,                // 纯装饰的背景小流星（不能点、不计数）
  maxTapPerSec: 8,                // 每秒超过 8 次的点击不计数
  draw: { day: 1, hour: 20 },     // 每月开奖：每月 day 日 hour 点（北京时间），4 档各随机 1 位
  serverMarginPct: 25, serverMarginAbs: 6,      // 服务端校验余量
  // 可点流星的样子（又大又慢、好点）：scale = 大小倍数；crossSec = 飞过屏幕用时（秒）；hitRadius = 点击判定半径（像素，沿整条尾巴都算）
  meteorStyle: { scale: 2, crossSec: [6, 8], hitRadius: 80, fadeInSec: 0.9, tail: { lenK: 0.6, outerW: 2, innerW: 0.9 } },
  firstSpawnSec: [5, 10],         // 进入游戏 5–10 秒内出现第一颗可点流星
  newbie: { minutes: 15, spawnIntervalSec: [30, 45] },   // 新玩家前 15 分钟（累计游戏时长）每 30–45 秒一颗，之后恢复正常频率
  // 背景音乐（北京时间时段，起 ≤ 时 < 止；起 > 止 表示跨午夜）。流星雨时切到 shower。
  bgmSlots: [{ id: 'morning', from: 6, to: 11 }, { id: 'day', from: 11, to: 17 }, { id: 'evening', from: 17, to: 21 }, { id: 'night', from: 21, to: 6 }],
  bgmVolume: 0.5, bgmCrossfadeSec: 2.5,
  greetings: null,                // null = 用 greetings.js 里的默认问候语；远程可整体替换（slots / holidays / lines）
  greetSec: 4.5,                  // 问候气泡显示时长
  themes: null, events: null,     // null = 用 festive.js 默认的节日主题 / 节日许愿活动（如圣诞心愿）
  postReward: { amount: 10, dailyCap: 10 },  // 互动墙：帖子审核通过后 +10 颗流星，每天（北京时间）最多 +10；违规下架收回
  // 「本周最受欢迎」：每周一 0:00（北京时间）结算上周点赞最多的帖子，作者 +100；只计注册满 3 天且有真实游戏时长的账号的赞；同一玩家 4 周内最多一次
  popularReward: { amount: 100, minAccountDays: 3, minPlaySec: 600, cooldownWeeks: 4 },
  // 审核策略（愿望 / 互动墙 / 晒单）：auto = 机器检测通过即自动发布（互动墙 +10 立即到账）、「疑似」进人工队列、「违规」直接拒绝；manual = 全部人工审核
  reviewMode: 'auto'
};
function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  if (!over || typeof over !== 'object') return out;
  Object.keys(over).forEach(k => {
    const v = over[k];
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') ? merge(base[k], v) : v;
  });
  return out;
}
// ---- 时段频率（v1.3.2）----
const hm = t => { const a = String(t).split(':'); return (+a[0] || 0) * 60 + (+a[1] || 0); };
function bjMinute(ms) { const d = new Date(ms + 8 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60; }
// ms 时刻（北京时间）所在的高峰时段；不在高峰返回 null
function peakAt(c, ms) {
  const r = c.meteorRate || {}, m = bjMinute(ms);
  return (r.peaks || []).find(p => { const a = hm(p.start), b = hm(p.end); return a <= b ? (m >= a && m < b) : (m >= a || m < b); }) || null;
}
function offPeak(c) { const r = c.meteorRate || {}; return [r.min != null ? r.min : 150, r.max != null ? r.max : 210]; }
// 某时刻的普通流星间隔 [最短, 最长]（秒）；新手期叠加时逐项取较短的
function intervalAt(c, ms, newbie) {
  const p = peakAt(c, ms); let iv = p ? [p.min, p.max] : offPeak(c);
  if (newbie && c.newbie) iv = [Math.min(iv[0], c.newbie.spawnIntervalSec[0]), Math.min(iv[1], c.newbie.spawnIntervalSec[1])];
  return iv;
}
function rateKey(c, ms, newbie) { const p = peakAt(c, ms); return (p ? p.start + '-' + p.end : 'off') + (newbie ? '+nb' : ''); }
function perHourAt(c, ms, newbie) { const iv = intervalAt(c, ms, newbie); return 3600 / ((iv[0] + iv[1]) / 2); }
// 普通流星排程器：游戏和测试共用。tick 返回本帧是否该出一颗；跨时段时按新时段间隔重排（扣掉已经等过的时间）；
// 流星雨每出一颗调 debt()，把下一颗普通流星往后推一个平均间隔 → 流星雨算在当小时总数以内。
function makeSpawner(getCfg, rnd) {
  rnd = rnd || Math.random;
  const pick = iv => iv[0] + (iv[1] - iv[0]) * rnd();
  const s = { next: 8, since: 0, key: null, iv: null };
  s.reschedule = (ms, newbie) => { s.iv = intervalAt(getCfg(), ms, newbie); s.next = pick(s.iv); return s.next; };
  s.tick = (dt, ms, newbie, paused) => {
    const c = getCfg(), k = rateKey(c, ms, newbie);
    if (s.key !== null && k !== s.key) { s.iv = intervalAt(c, ms, newbie); s.next = Math.max(0.5, pick(s.iv) - s.since); }
    s.key = k;
    if (paused) return false;
    s.next -= dt; s.since += dt;
    if (s.next > 0) return false;
    s.since = 0; s.reschedule(ms, newbie); return true;
  };
  s.defer = sec => { s.next = Math.max(s.next, sec); };          // 同屏已满：稍后再出（不丢预算）
  s.debt = (ms, newbie) => { const iv = intervalAt(getCfg(), ms, newbie), m = (iv[0] + iv[1]) / 2; s.next += m; s.since -= m; };
  return s;
}
// 券流星判定（游戏和测试共用）：since = 已连续多少颗没出券；today = 今天已领张数；eligible = 当前有没有可发的券（含商家库存）
function couponRoll(c, since, today, eligible, win, rnd) {
  rnd = rnd || Math.random;
  if (!eligible || today >= (c.couponDailyCap != null ? c.couponDailyCap : 5)) return { coupon: false, since };   // 领满 / 库存没了：只出普通流星
  const w = win && c.dailyWindow ? c.dailyWindow : {};
  const p = w.couponRatio != null ? w.couponRatio : c.couponRatio, pity = w.couponPity != null ? w.couponPity : c.couponPity;
  if (since >= pity || rnd() < p) return { coupon: true, since: 0 };
  return { coupon: false, since: since + 1 };
}
function fastestMin(c) { return Math.min.apply(null, [offPeak(c)[0]].concat(((c.meteorRate || {}).peaks || []).map(p => p.min))); }
// 理论最大「可计数流星」速率（颗/秒）：最快时段的普通流星（含窗口倍率）+ 随机流星雨（若开启）。狗狗接的是普通流星，不额外计。
// 每日 20 点那一场流星雨（最多 size 颗）在 growthCap 里作为一次性余量加上。
function maxRatePerSec(c) {
  const mult = Math.max(1, (c.dailyWindow && c.dailyWindow.spawnMult) || 1);
  const rnd = c.shower.randomChance > 0 ? c.shower.size / Math.max(1, c.shower.intervalSec[0]) : 0;
  return mult / Math.max(1, fastestMin(c)) + rnd;
}
// sec 秒内允许的最大计数增长（同时不超过人手点击上限）
function growthCap(c, sec) {
  sec = Math.max(1, sec);
  const spawn = Math.ceil(sec * maxRatePerSec(c) * (1 + c.serverMarginPct / 100)) + c.serverMarginAbs + c.shower.size;
  // 新手期 + 进入游戏的第一颗：服务端不知道玩家处于哪个阶段，按「最多一个新手期」给超出最快时段的那部分余量
  const nb = c.newbie ? Math.ceil(Math.min(sec, c.newbie.minutes * 60) * Math.max(0, 1 / Math.max(1, c.newbie.spawnIntervalSec[0]) - 1 / Math.max(1, fastestMin(c)))) + 1 : 0;
  const tap = Math.ceil(sec * c.maxTapPerSec) + 5;
  return Math.min(spawn + nb, tap);
}
function perHour(c) { const iv = offPeak(c); return 3600 / ((iv[0] + iv[1]) / 2); }   // 非高峰时段；不含流星雨/狗狗/窗口加倍
// 全天 24 小时平均每小时（含高峰），用于估算里程碑耗时
function dailyPerHour(c) { let n = 0; const base = Date.UTC(2026, 0, 1) - 8 * 3600000; for (let m = 0; m < 1440; m++) n += perHourAt(c, base + m * 60000) / 60; return n / 24; }
module.exports = { DEFAULTS, merge, maxRatePerSec, growthCap, perHour, peakAt, intervalAt, perHourAt, rateKey, makeSpawner, couponRoll, dailyPerHour, bjMinute };
