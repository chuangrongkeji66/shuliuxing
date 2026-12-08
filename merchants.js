/**
 * 商家 / 优惠券配置 + 精准投放评分
 * ------------------------------------------------------------
 * 【注意】下面三个商家全部是「示例数据」(isExample: true)，名称虚构，
 *  appId 是占位符，不是真实小程序，经纬度也是示例；上线前必须替换为真实商家数据。
 *
 * 结构说明：游戏只依赖 fetchMerchants() 返回 Promise<Merchant[]>。以后接后端（云开发）只改这个函数。
 *
 * Merchant = {
 *   id, name, isExample, appId, path
 *   category: 'milktea'|'coffee'|'restaurant'..., categoryName, color, color2   卡片风格
 *   weight:    基础权重（默认 1）
 *   status:    'active' | 'expired'  月费套餐状态；planExpireAt 过期同样视为停投
 *   planTier:  'basic'|'standard'|'premium'  套餐档位（半径越大档位越高，价格待定）
 *   lat, lng:  商家位置（WGS84）
 *   radiusKm:  投放半径（km）。商家后台按套餐设置：2 / 5 / 10km；不填则用平台默认 5km
 *   adultOnly: 商家级「仅限成年人」（酒类等不适合未成年人的商品，依据《广告法》《未成年人保护法》），默认 false
 *   targeting: { ages:[], genders:[], interests:[] }  商家定向设置；空数组=不限
 *              ages 命中是硬条件（玩家年龄段不在内则不投）；genders 同理；interests 只加权，不排除
 *   coupons:   [{ id, type, threshold?, amount, desc?, validDays, stock, adultOnly? }]
 *              type='coupon'  优惠券：满 threshold 元减 amount 元
 *              type='voucher' 商家出资的无门槛代金券：仅限该商家使用，不是现金/红包，不可提现、不可转赠
 *              adultOnly（券级，默认 false）：true 的券永远不会发给未成年人
 * }
 *
 * Player（投放评分用的玩家画像，由 game.js 在「同意隐私保护指引」后构造；拒绝则只有空画像）
 *   { age, isMinor, gender, interests:[], loc:{lat,lng}|null, behavior:{cat:{milktea:score}, merchant:{id:score}} }
 */
const config = require('./config.js');
const CATEGORIES = require('./categories.js');
const CAT = {}; CATEGORIES.forEach(c => { CAT[c.id] = c; });
const T = config.TARGETING;
const C0 = { lat: 31.2304, lng: 121.4737 };   // 示例坐标原点（虚构商家都围绕它摆放）

const FAR = Date.now() + 30 * 86400000; // 示例：套餐 30 天后到期
// 注意：category 决定图标/配色/默认时间窗/是否 adultOnly（见 categories.js）；商家只需填 category 即可，也可覆盖 color/windows/hours
const MOCK_MERCHANTS = [
  { id: 'm_example_1', name: '示例·云朵奶茶', category: 'milktea', isExample: true, appId: 'wxEXAMPLE000000001', path: 'pages/order/index?from=meteor',
    weight: 1, status: 'active', planExpireAt: FAR, planTier: 'basic', radiusKm: 2, lat: C0.lat + 0.012, lng: C0.lng,   // 约 1.3km，基础档 2km
    targeting: { ages: [], genders: [], interests: ['奶茶', '甜品'] },
    coupons: [
      { id: 'c_example_1a', type: 'coupon', threshold: 20, amount: 5, desc: '全场饮品通用，每单限用一张', scenes: ['堂食', '自提', '外卖'], validDays: 7, stock: 100 },
      { id: 'c_example_1b', type: 'voucher', amount: 3, scenes: ['堂食', '自提'], validDays: 7, stock: 100 }
    ] },
  { id: 'm_example_2', name: '示例·北极星咖啡', category: 'coffee', isExample: true, appId: 'wxEXAMPLE000000002', path: 'pages/menu/menu?source=meteor_game',
    weight: 1, status: 'active', planExpireAt: FAR, planTier: 'standard', radiusKm: 5, lat: C0.lat + 0.03, lng: C0.lng + 0.02,   // 约 4km，标准档 5km
    targeting: { ages: ['18-24', '25-34', '35-44'], genders: [], interests: ['咖啡', '西餐'] },
    coupons: [
      { id: 'c_example_2a', type: 'voucher', amount: 5, scenes: ['堂食', '自提'], validDays: 7, stock: 100 },
      { id: 'c_example_2b', type: 'coupon', threshold: 30, amount: 8, desc: '限咖啡类，到店/外卖均可', scenes: ['堂食', '外卖'], validDays: 7, stock: 100 },
      { id: 'c_example_2c', type: 'coupon', threshold: 25, amount: 6, desc: '早餐套餐专享（仅早间可领）', scenes: ['堂食', '自提'], hours: [[6, 11]], validDays: 7, stock: 100 }   // 券自带时段：只在早上发
    ] },
  { id: 'm_example_3', name: '示例·山顶小馆', category: 'restaurant', isExample: true, appId: 'wxEXAMPLE000000003', path: 'pages/shop/shop?channel=meteor',
    weight: 1, status: 'active', planExpireAt: FAR, planTier: 'premium', radiusKm: 10, lat: C0.lat - 0.07, lng: C0.lng,   // 约 7.8km，旗舰档 10km
    targeting: { ages: [], genders: [], interests: ['火锅', '烧烤', '快餐', '西餐', '日料'] },
    coupons: [
      { id: 'c_example_3a', type: 'coupon', threshold: 50, amount: 10, desc: '堂食、外卖通用', scenes: ['堂食', '外卖'], deliveryPath: 'pages/shop/delivery?channel=meteor', validDays: 7, stock: 100 },
      { id: 'c_example_3b', type: 'voucher', amount: 5, desc: '外卖专享：到下单页粘贴券码', scenes: ['外卖'], deliveryPath: 'pages/shop/delivery?channel=meteor', validDays: 7, stock: 100 }
    ] },
  // 小酒吧：行业默认 adultOnly；文案遵循《广告法》：不劝酒、不出现饮酒形象；券面必带「未成年人禁止饮酒」提示
  { id: 'm_example_4', name: '示例·星河小酒吧', category: 'bar', isExample: true, appId: 'wxEXAMPLE000000004', path: 'pages/bar/index?from=meteor',
    weight: 1, status: 'active', planExpireAt: FAR, planTier: 'standard', radiusKm: 5, lat: C0.lat + 0.02, lng: C0.lng - 0.01,   // 约 2.3km
    targeting: { ages: ['18-24', '25-34', '35-44', '45+'], genders: [], interests: ['小酒吧'] },
    coupons: [
      { id: 'c_example_4a', type: 'coupon', threshold: 60, amount: 10, desc: '晚间到店消费可用 · 限 18 岁以上', scenes: ['堂食'], validDays: 7, stock: 100 }
    ] },
  { id: 'm_example_5', name: '示例·极光洗车', category: 'carwash', isExample: true, appId: 'wxEXAMPLE000000005', path: 'pages/wash/index?from=meteor',
    weight: 1, status: 'active', planExpireAt: FAR, planTier: 'basic', radiusKm: 2, lat: C0.lat - 0.01, lng: C0.lng + 0.005,   // 约 1.2km
    targeting: { ages: [], genders: [], interests: ['洗车'] },
    coupons: [
      { id: 'c_example_5a', type: 'coupon', threshold: 30, amount: 8, desc: '标准洗车，白天时段', scenes: ['堂食'], validDays: 7, stock: 100 },
      { id: 'c_example_5b', type: 'voucher', amount: 5, scenes: ['堂食'], validDays: 7, stock: 100 }
    ] }
];

/** 获取商家列表。当前返回本地示例数据；以后换成后端接口（云开发 / wx.request）。 */
function fetchMerchants() {
  return Promise.resolve(MOCK_MERCHANTS);
}

function isActive(m) {
  return m.status === 'active' && (!m.planExpireAt || m.planExpireAt > Date.now());
}

/** 券码（原型本地生成；正式环境由云函数 drawCoupon 服务端生成，保证唯一） */
function genCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 12; i++) s += A[Math.floor(Math.random() * A.length)];
  return 'MT-' + s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}

function distKm(a, b) { // haversine
  const R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- 分时段（北京时间）----------
let debugTime = null;                                  // H5 预览的隐藏调试：{hour, dow} 覆盖当前时间
function setDebugTime(t) { debugTime = t; }
function bjTime(now) {
  if (debugTime) return debugTime;
  const d = new Date((now || Date.now()) + config.TZ_OFFSET_HOURS * 3600000);
  return { hour: d.getUTCHours() + d.getUTCMinutes() / 60, dow: d.getUTCDay() };   // dow: 0=周日
}
function inHours(h, r) { return r[0] <= r[1] ? (h >= r[0] && h < r[1]) : (h >= r[0] || h < r[1]); }   // 起>止 = 跨午夜
function inAnyHours(h, list) { return !list || !list.length || list.some(r => inHours(h, r)); }
function winHit(t, w) {
  if (!inHours(t.hour, w.hours)) return false;
  const wrapAfterMidnight = w.hours[0] > w.hours[1] && t.hour < w.hours[1];   // 过了午夜的部分算前一天
  const dow = wrapAfterMidnight ? (t.dow + 6) % 7 : t.dow, weekend = dow === 0 || dow === 6;
  return !w.days || w.days === 'all' || (w.days === 'weekend' ? weekend : !weekend);
}
function timeMult(m, t) { // 返回 Σboost（>=0）
  const cat = CAT[m.category] || {}, wins = m.windows || cat.windows || [];
  return wins.reduce((s, w) => s + (winHit(t, w) ? w.boost : 0), 0);
}
function isAdultOnly(m, c) { const cat = CAT[m.category]; return !!((cat && cat.adultOnly) || m.adultOnly || (c && c.adultOnly)); }   // 行业默认 adultOnly 不能被商家关闭

/**
 * 某商家对某玩家是否可投 + 权重倍数。返回 null = 不可投；否则 { mult, km }。
 * 评分 = 距离(硬) × 年龄/性别(硬) × 营业时段(硬) × [1 + 兴趣 + 行为 + 分时段](软，不会把合格商家压到 0)
 */
function evalMerchant(m, p) {
  if (!isActive(m)) return null;                                     // 套餐过期自动出池
  p = p || {};
  const cat = CAT[m.category] || {}, tg = m.targeting || {}, t = p.time || bjTime();
  // 1) 距离：有定位才过滤；没有定位（拒绝授权/未同意）→ 不按距离过滤，优雅降级
  let km = null;
  if (p.loc && m.lat != null && m.lng != null) {
    km = distKm(p.loc, m);
    if (km > (m.radiusKm || T.defaultRadiusKm)) return null;
  }
  // 2) 定向硬条件：年龄段 / 性别
  if (tg.ages && tg.ages.length && p.age && tg.ages.indexOf(p.age) < 0) return null;
  if (tg.genders && tg.genders.length && p.gender && tg.genders.indexOf(p.gender) < 0) return null;
  // 3) 营业时段（硬）：行业 openHours 与商家 hours 都要满足
  if (!inAnyHours(t.hour, cat.openHours) || !inAnyHours(t.hour, m.hours)) return null;
  // 4) 软加权：兴趣（商家定向标签 ∪ 行业标签）+ 行为偏好 + 分时段
  let mult = 1;
  if (p.interests && p.interests.length) {
    const tags = (tg.interests || []).concat(cat.interests || []);
    const hit = p.interests.filter(i => tags.indexOf(i) >= 0).length;
    mult += T.interestBoost * Math.min(1, hit / Math.min(2, p.interests.length));
  }
  const b = p.behavior || {};
  const catMax = Math.max(1, ...Object.values(b.cat || {}));
  const mCat = (b.cat && b.cat[m.category]) || 0, mMer = (b.merchant && b.merchant[m.id]) || 0;
  mult += T.behaviorBoost * Math.min(1, (mCat / catMax) * 0.7 + Math.min(1, mMer / 6) * 0.3);
  mult += timeMult(m, t);
  return { mult, km };
}

/** 券是否对玩家可发：库存、券自带时段、adultOnly（行业/商家/券任一为真，未成年人与年龄未知玩家都不发） */
function couponAllowed(m, c, p) {
  if (c.stock != null && c.stock <= 0) return false;
  const t = (p && p.time) || bjTime();
  if (!inAnyHours(t.hour, c.hours)) return false;
  if (isAdultOnly(m, c)) {
    const minor = !p || !p.age ? T.unknownAgeAsMinor : !!p.isMinor;
    if (minor) return false;
  }
  return true;
}

/** 当前玩家有多少可发的券（用于决定要不要生成金色券流星） */
function eligibleCount(merchants, p) {
  let n = 0;
  (merchants || []).forEach(m => { if (evalMerchant(m, p)) n += (m.coupons || []).filter(c => couponAllowed(m, c, p)).length; });
  return n;
}

/** 广告文案自检：酒类等行业的禁用词（《广告法》）。返回问题列表；录入/审核时必须为空 */
function adCopyProblems(m) {
  const cat = CAT[m.category] || {}, out = [], rules = config.AD_RULES || {};
  const texts = [m.name].concat((m.coupons || []).map(c => c.desc || ''));
  texts.forEach(tx => {
    (rules.commonBanned || []).forEach(w => { if (tx && tx.indexOf(w) >= 0) out.push('极限/绝对化用语：' + w + '（' + tx + '）'); });
    if (cat.adultOnly) (rules.alcoholBanned || []).forEach(w => { if (tx && tx.indexOf(w) >= 0) out.push('酒类广告禁用词：' + w + '（' + tx + '）'); });
  });
  return out;
}

/** 按评分抽一个商家 + 一张券，返回可直接放进背包的券对象；没有可发的返回 null */
function pickCoupon(merchants, p) {
  const cand = [];
  (merchants || []).forEach(m => {
    const ev = evalMerchant(m, p); if (!ev) return;
    const pool = (m.coupons || []).filter(c => couponAllowed(m, c, p)); if (!pool.length) return;
    cand.push({ m, pool, w: (m.weight || 1) * ev.mult });
  });
  if (!cand.length) return null;
  let r = Math.random() * cand.reduce((s, x) => s + x.w, 0), pick = cand[0];
  for (const x of cand) { r -= x.w; if (r <= 0) { pick = x; break; } }
  const m = pick.m, c = pick.pool[Math.floor(Math.random() * pick.pool.length)], cat = CAT[m.category] || {};
  const isV = c.type === 'voucher';
  const title = isV ? c.amount + '元无门槛券' : '满' + c.threshold + '减' + c.amount;
  const desc = isV ? (c.desc ? c.desc + ' · 商家出资 · 不可提现' : '商家出资 · 仅限本店使用 · 不可提现') : (c.desc || '');
  const scenes = c.scenes && c.scenes.length ? c.scenes : ['堂食'];
  return {
    uid: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    couponId: c.id,
    type: isV ? 'voucher' : 'coupon',
    typeName: isV ? '无门槛代金券' : '优惠券',
    amount: c.amount,
    threshold: c.threshold || 0,
    title,
    desc,
    scenes,                                                   // 使用场景：堂食 / 自提 / 外卖（多选）
    merchantId: m.id,
    merchantName: m.name,
    isExample: !!m.isExample,
    appId: m.appId,
    path: m.path,
    deliveryPath: c.deliveryPath || '',                      // 外卖下单页（商家自己的点单小程序）
    category: m.category || 'other',
    categoryName: m.categoryName || cat.name || '',
    adultOnly: isAdultOnly(m, c),
    notice: cat.notice || '',
    color: m.color || cat.color || '#ffc94d',
    color2: m.color2 || cat.color2 || '#ffe9a8',
    code: genCode(),
    status: 'unused', // unused | used | expired（expired 在读取时按 expireAt 计算）
    gotAt: Date.now(),
    expireAt: Date.now() + (c.validDays || 7) * 86400000,
    usedAt: null
  };
}

module.exports = { fetchMerchants, pickCoupon, eligibleCount, evalMerchant, couponAllowed, adCopyProblems, isAdultOnly, bjTime, setDebugTime, timeMult, distKm, genCode, isActive, CAT, CATEGORIES, MOCK_MERCHANTS };
