/**
 * 流星频率等「可远程调节」的游戏参数（v1.2）。
 * 正式版：云数据库集合 game_config 里 _id='current' 的文档（云函数 getConfig 读取），游戏启动时和每 10 分钟拉一次；
 * 拉不到就用本地缓存，再不行用这里的 DEFAULTS。syncScore 用同一份参数在服务端校验计数增长（兼作防作弊）。
 */
const DEFAULTS = {
  version: 1,
  spawnIntervalSec: [150, 210],   // 普通流星：每 150–210 秒一颗（平均 180 秒 ≈ 每小时 20 颗，这就是「可点流星预算」）
  maxOnScreen: 3,                 // 同屏最多可点流星数
  couponRatio: 1 / 15, couponPity: 26,          // 券流星比例（每颗流星是券的概率）+ 保底
  shower: { daily: true, size: 5, ratePerSec: 1, randomChance: 0, intervalSec: [60, 900] },   // 流星雨：每天只在 20–21 点窗口里来 1 场、最多 5 颗；randomChance>0 时窗口外也可能来（默认 0）
  dailyWindow: { startHour: 20, endHour: 21, spawnMult: 1, couponRatio: 1 / 6, couponPity: 10 },  // 每晚 20–21 点（北京时间）
  dogIntervalSec: [900, 1200],    // 狗狗最多每 15–20 分钟接住「下一颗普通流星」（占用预算，不额外加流星）
  decorPerMin: 14,                // 纯装饰的背景小流星（不能点、不计数）
  maxTapPerSec: 8,                // 每秒超过 8 次的点击不计数
  draw: { day: 1, hour: 20 },     // 每月开奖：每月 day 日 hour 点（北京时间），4 档各随机 1 位
  serverMarginPct: 25, serverMarginAbs: 6       // 服务端校验余量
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
// 理论最大「可计数流星」速率（颗/秒）：普通流星（含窗口倍率）+ 随机流星雨（若开启）。狗狗接的是普通流星，不额外计。
// 每日 20 点那一场流星雨（最多 size 颗）在 growthCap 里作为一次性余量加上。
function maxRatePerSec(c) {
  const mult = Math.max(1, (c.dailyWindow && c.dailyWindow.spawnMult) || 1);
  const rnd = c.shower.randomChance > 0 ? c.shower.size / Math.max(1, c.shower.intervalSec[0]) : 0;
  return mult / c.spawnIntervalSec[0] + rnd;
}
// sec 秒内允许的最大计数增长（同时不超过人手点击上限）
function growthCap(c, sec) {
  sec = Math.max(1, sec);
  const spawn = Math.ceil(sec * maxRatePerSec(c) * (1 + c.serverMarginPct / 100)) + c.serverMarginAbs + c.shower.size;
  const tap = Math.ceil(sec * c.maxTapPerSec) + 5;
  return Math.min(spawn, tap);
}
function perHour(c) { return 3600 / ((c.spawnIntervalSec[0] + c.spawnIntervalSec[1]) / 2); }   // 不含流星雨/狗狗/窗口加倍
module.exports = { DEFAULTS, merge, maxRatePerSec, growthCap, perHour };
