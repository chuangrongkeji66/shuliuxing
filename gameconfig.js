/**
 * 流星频率等「可远程调节」的游戏参数（v1.2）。
 * 正式版：云数据库集合 game_config 里 _id='current' 的文档（云函数 getConfig 读取），游戏启动时和每 10 分钟拉一次；
 * 拉不到就用本地缓存，再不行用这里的 DEFAULTS。syncScore 用同一份参数在服务端校验计数增长（兼作防作弊）。
 */
const DEFAULTS = {
  version: 1,
  spawnIntervalSec: [15, 30],     // 普通流星：每 15–30 秒一颗（平均 22.5 秒 ≈ 每小时 160 颗）
  maxOnScreen: 6,                 // 同屏最多可点流星数
  couponRatio: 1 / 15, couponPity: 26,          // 券流星比例（每颗流星是券的概率）+ 保底
  shower: { chance: 0.6, intervalSec: [480, 900], size: 15, ratePerSec: 1 },   // 流星雨：每 8–15 分钟掷一次（60% 发生），一场 15 颗、约每秒 1 颗
  dailyWindow: { startHour: 20, endHour: 21, spawnMult: 2, couponRatio: 1 / 6, couponPity: 10, showerIntervalSec: [180, 360] },  // 每晚 20–21 点（北京时间）
  dogIntervalSec: [30, 60],       // 狗狗接流星间隔（活跃游戏时间）
  decorPerMin: 14,                // 纯装饰的背景小流星（不能点、不计数）
  maxTapPerSec: 8,                // 每秒超过 8 次的点击不计数
  serverMarginPct: 25, serverMarginAbs: 20      // 服务端校验余量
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
// 理论最大「可计数流星」速率（颗/秒）：窗口期普通流星 + 最密的流星雨 + 狗狗
function maxRatePerSec(c) {
  const mult = Math.max(1, (c.dailyWindow && c.dailyWindow.spawnMult) || 1);
  const shMin = Math.min(c.shower.intervalSec[0], (c.dailyWindow && c.dailyWindow.showerIntervalSec || c.shower.intervalSec)[0]);
  return mult / c.spawnIntervalSec[0] + c.shower.size / Math.max(1, shMin) + 1 / Math.max(1, c.dogIntervalSec[0]);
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
