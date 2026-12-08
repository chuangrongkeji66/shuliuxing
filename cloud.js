/**
 * cloud.js —— 微信云开发封装。
 * config.CLOUD_ENV 为空或 wx.cloud 不可用 => enabled=false，所有方法返回 null，游戏走本地离线逻辑。
 * 云函数见 cloudfunctions/ 目录（login / drawCoupon / getBackpack / redeemCoupon / syncScore）。
 */
const config = require('./config.js');
let enabled = false;
try {
  if (config.CLOUD_ENV && typeof wx !== 'undefined' && wx.cloud) {
    wx.cloud.init({ env: config.CLOUD_ENV, traceUser: true });
    enabled = true;
  }
} catch (e) { enabled = false; }

function call(name, data) {
  // H5 预览：shim 提供本地模拟的云函数（checkText / wish），其余返回 null 走离线逻辑
  if (!enabled && typeof window !== 'undefined' && window.__H5_CLOUD_MOCK__) return window.__H5_CLOUD_MOCK__(name, data || {});
  if (!enabled) return Promise.resolve(null);
  return wx.cloud.callFunction({ name, data: data || {} })
    .then(r => (r && r.result) || null)
    .catch(() => null); // 云端失败时静默降级到本地
}

module.exports = {
  isEnabled: () => enabled,
  login: () => call('login'),                               // -> { openid }
  drawCoupon: (player) => call('drawCoupon', { player }),   // player = 投放画像（仅同意隐私后才会调用）                     // -> { ok, coupon } | { ok:false, reason }
  getBackpack: () => call('getBackpack'),                   // -> { ok, coupons:[] }
  redeemCoupon: (code, merchantKey) => call('redeemCoupon', { code, merchantKey }), // 商家端扫码核销
  syncScore: (total, profile) => call('syncScore', { total, profile }), // -> { ok }
  getConfig: () => call('getConfig'),                      // -> { ok, config }（云数据库 game_config/current）
  wish: (data) => call('wish', data),                       // 许愿：{action:'quota'|'add'|'list'|'delete'}
  checkText: (text) => call('checkText', { text })          // -> { ok:true|false }（security.msgSecCheck）；云未启用返回 null
};
