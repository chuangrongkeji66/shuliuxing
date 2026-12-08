/**
 * 许愿（v1.2）——纯数据逻辑，便于测试。
 * 许愿机会靠「里程碑」解锁：流星计数到 909、1909、2909、3909、4909，之后每 +1000（5909、6909…）各得 1 次；19999 另得 1 次「终极心愿」。未用的会累积。
 *   已获得 earned 由累计流星数 total 直接算出（不是一次性领取的奖励，所以不可能重复领取）；
 *   已使用 used 本地 + 云端各存一份，取较大值；剩余 = earned - used。
 * 愿望数据模型：
 *   { id, text, createdAt, visibility: 'public'|'private', wall: null | { status: 'pending'|'approved'|'rejected'|'hidden', reviewedAt, likes, reports } , author }
 *   公开愿望 → 内容安全检查 → 'pending'（待审核）→ 管理员通过 'approved' 才上墙；被举报达到阈值自动 'hidden' 等待复审。
 * 每周随机挑选一位幸运儿（默认每周一期，可配置）：云函数用加密安全随机数从本期已上墙的愿望里公平挑选，并保存记录（含参与名单与随机下标，可复核）。
 * 奖品按心愿档位（解锁它的里程碑）：909→20 元、1909→50、2909→100、3909→150、4909 及之后每 +1000→200、19999→10000（终极心愿），均为创融科技出资的免单券。
 * 奖池：前 5 档每档一个奖池、每周各随机挑 1 位（每周 5 位）；终极心愿单独一个奖池、每季度挑 1 位。
 * 本文件同时被游戏、H5 模拟云和云函数（tools/sync_wishlib.js 复制）使用，保证规则一致。
 */
const MILESTONES = [999, 3999, 6999, 9999], FIRST = MILESTONES[0], LAST = MILESTONES[MILESTONES.length - 1], AFTER_STEP = 3000, MAX_LEN = 30;
// 4 个基础里程碑；9999 之后每多 3000 颗（12999、15999、18999…）再得一次 450 元档许愿机会（进同一个 450 元奖池）
function earnedFor(total) { return MILESTONES.filter(m => total >= m).length + (total >= LAST ? Math.floor((total - LAST) / AFTER_STEP) : 0); }
function nextMilestone(total) { const m = MILESTONES.find(x => x > total); return m || LAST + (Math.floor((total - LAST) / AFTER_STEP) + 1) * AFTER_STEP; }
function textLen(s) { return Array.from(s || '').length; }
function quota(total, used) {
  const earned = earnedFor(total), u = Math.min(used || 0, earned);
  const next = nextMilestone(total); return { earned, used: u, left: earned - u, next, need: next - total };
}
function validate(text, badWords) {
  const s = (text || '').replace(/\s+/g, ' ').trim(), n = textLen(s);
  if (n < 1) return { err: '先写下你的心愿吧' };
  if (n > MAX_LEN) return { err: '心愿最多 ' + MAX_LEN + ' 个字' };
  if ((badWords || []).some(w => s.indexOf(w) >= 0)) return { err: '心愿里有不合适的内容，换个说法吧' };
  return { text: s };
}
function makeWish(text, now, id, isPublic, tier) {
  return { tier: tier || null, id: id || ('w' + now.toString(36) + Math.random().toString(36).slice(2, 6)), text, createdAt: now,
    visibility: isPublic ? 'public' : 'private', wall: isPublic ? { status: 'pending', reviewedAt: 0, likes: 0, reports: 0 } : null };
}
// ---- 期次：按月。每月固定一天开奖（默认每月 1 日 20:00 北京时间，可远程配置 draw.day / draw.hour）。
// 一期 = 上一次开奖时刻 ~ 本次开奖时刻；key 用本次开奖所在月份，如 M2027-01。----
const DAY = 86400e3, BJ = 8 * 3600e3;
function drawAt(y, m, cfg) {   // m: 0–11；返回北京时间 y 年 m 月 day 日 hour 点的 UTC 毫秒
  const d = Math.min(Math.max(1, (cfg && cfg.day) || 1), 28), h = (cfg && cfg.hour != null) ? cfg.hour : 20;
  return Date.UTC(y, m, d, h) - BJ;
}
function monthOf(ts, cfg) {
  const t = new Date(ts + BJ); let y = t.getUTCFullYear(), m = t.getUTCMonth();
  let end = drawAt(y, m, cfg); if (end <= ts) { m++; if (m > 11) { m = 0; y++; } end = drawAt(y, m, cfg); }
  const pm = m === 0 ? 11 : m - 1, py = m === 0 ? y - 1 : y, start = drawAt(py, pm, cfg);
  return { key: 'M' + y + '-' + (m < 9 ? '0' : '') + (m + 1), start, end, drawAt: end };
}
function lastClosed(now, cfg) { return monthOf(monthOf(now, cfg).start - 1, cfg); }   // 最近一次已到开奖时刻的那一期
const periodOf = monthOf;   // 兼容旧名
// ---- 心愿档位：每个心愿带上解锁它的里程碑档位，幸运儿的奖品 = 该心愿档位上限（创融科技出资的免单券，非现金、不可提现）----
const TIERS = [[999, 20], [3999, 150], [6999, 300], [9999, 450]];
const MONTHLY_CAP = TIERS.reduce((x, t) => x + t[1], 0);   // 每月成本上限 920 元（4 档各 1 位）
const XMAS_TIER = (ev) => ({ milestone: 'event:' + ((ev && ev.id) || 'xmas'), cap: (ev && ev.cap) || 0, pool: (ev && ev.pool) || 'xmas', label: (ev && ev.name) || '圣诞心愿', prize: (ev && ev.prize) || '奖品待定', event: (ev && ev.id) || 'xmas' });
function tierFor(milestone) {
  if (milestone > LAST) return { milestone, cap: TIERS[TIERS.length - 1][1], pool: 't' + LAST, label: '' };   // 9999 之后的机会：450 元档
  const t = TIERS.find(x => x[0] === milestone) || TIERS[0];
  return { milestone: t[0], cap: t[1], label: '' };
}
function nthMilestone(i) { i = i || 0; return i < MILESTONES.length ? MILESTONES[i] : LAST + (i - MILESTONES.length + 1) * AFTER_STEP; }
function nextWishTier(used) { return tierFor(nthMilestone(used || 0)); }   // 下一次许愿用的是最早一个未用的里程碑
function tierText(t) { return t && t.event ? t.label + ' · ' + (t.cap ? '最高 ' + t.cap + ' 元免单券' : t.prize) : '本次心愿最高可兑现 ' + t.cap + ' 元免单券'; }

// ---- 每月随机挑选幸运儿（云函数定时运行，管理员只能审核内容/处理作弊，不能指定人选）----
// 参与条目：本期 approved 的公开愿望；每位玩家只算 1 条（取其档位最高、同档最早的一条）；
// 排除：被标记异常的账号、30 天内已当选过的玩家。randInt(n) 由调用方注入（云端 crypto.randomInt，公平且记录日志）。
const WIN_COOLDOWN = 30 * 86400e3;
// 晒单逾期：核销后 7 天内没上传晒单 → 不参加「下一次」开奖（逾期时间落在本期结束前 ~1 个月内）
function isOverdueFor(due, period) { return !!due && due < period.end && due >= period.end - 62 * DAY; }
function entriesFor(wishes, period, opt) {
  opt = opt || {}; const flagged = opt.flagged || {}, recent = opt.recentWinners || {}, overdue = opt.overdue || {}, best = {};
  wishes.filter(w => w.visibility === 'public' && w.wall && w.wall.status === 'approved' && w.createdAt >= period.start && w.createdAt < period.end
      && !flagged[w.openid] && !(recent[w.openid] && period.end - recent[w.openid] < WIN_COOLDOWN) && !isOverdueFor(overdue[w.openid], period))
    .forEach(w => {
      const o = best[w.openid], c = (w.tier && w.tier.cap) || 0, oc = o ? ((o.tier && o.tier.cap) || 0) : -1;
      if (!o || c > oc || (c === oc && w.createdAt < o.createdAt)) best[w.openid] = w;
    });
  return Object.keys(best).sort().map(k => best[k]);   // 按 openid 排序，保证条目顺序与随机数无关、可复核
}
// ---- 奖池：一档一个池，每月每池随机 1 位（共 4 位）----
const POOLS = TIERS.map(t => ({ id: 't' + t[0], name: t[1] + ' 元档', cap: t[1], milestone: t[0], cadence: 'monthly' }));
function poolOf(tier) { if (tier && tier.event) return tier.pool || tier.event; const m = tier && tier.milestone; return 't' + (m >= LAST ? LAST : (TIERS.some(t => t[0] === m) ? m : FIRST)); }
function pickRandom(wishes, period, randInt, opt) {
  opt = opt || {};
  const pool = opt.pool || null;
  const entries = entriesFor(pool ? wishes.filter(w => poolOf(w.tier) === pool) : wishes, period, opt);
  const rec = { _id: period.key + (pool ? '_' + pool : ''), pool, period: period.key, start: period.start, end: period.end, method: 'random', algorithm: (opt && opt.algorithm) || 'crypto.randomInt',
    entries: entries.length, entrants: entries.map(e => e.openid), createdAt: Date.now(), winner: null };
  if (!entries.length) return rec;
  const i = randInt(entries.length), w = entries[i], tier = w.tier || tierFor(FIRST);
  rec.pickIndex = i;
  rec.prize = tier.event ? (tier.label + ' · ' + (tier.cap ? '最高 ' + tier.cap + ' 元免单券' : tier.prize)) : '最高 ' + tier.cap + ' 元免单券';
  rec.winner = { openid: w.openid, wishId: w.id, text: w.text, tier, name: (w.author && w.author.name) || '神秘玩家', avatar: w.author ? w.author.avatar : 0, dogName: w.author ? w.author.dogName : '', dogBreed: w.author ? w.author.dogBreed : '' };
  return rec;
}
// 一期跑完所有奖池（按顺序；每选出一位就加入「30 天内已当选」，保证同一玩家不会同时中两个池）
function pickPools(wishes, period, randInt, opt, cadence) {
  opt = Object.assign({}, opt || {}); const recent = Object.assign({}, opt.recentWinners || {}); const out = [];
  POOLS.forEach(p => {
    const r = pickRandom(wishes, period, randInt, Object.assign({}, opt, { pool: p.id, recentWinners: recent }));
    r.poolName = p.name; if (r.winner) recent[r.winner.openid] = period.end - 1; out.push(r);
  });
  return out;
}
// ---- 防作弊：计数增长速度校验（云函数 syncScore 使用）----
const MAX_TAP_PER_SEC = 8;
function growthOk(oldTotal, oldAt, newTotal, now, maxPerSec) {
  const sec = Math.max(1, (now - oldAt) / 1000), cap = Math.ceil(sec * (maxPerSec || MAX_TAP_PER_SEC)) + 5;
  return newTotal - oldTotal <= cap;
}
function fmtDate(ts) { // 北京时间
  const d = new Date(ts + 8 * 3600e3), p = n => (n < 10 ? '0' : '') + n;
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}
// ---- 心愿奖励（幸运儿免单券，自动进背包）+ 晒单 ----
const PHOTO_DAYS = 7, PHOTO_MAX = 3;
function prizeCode(rec, rnd) { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = 'XY'; for (let i = 0; i < 10; i++) c += A[Math.floor((rnd || Math.random)() * A.length)]; return c; }
function makePrize(rec, rnd) {   // 由开奖记录生成奖品（发到幸运儿背包）
  const w = rec.winner, t = w.tier || {};
  return { _id: 'P_' + rec._id, kind: 'wishPrize', openid: w.openid, recordId: rec._id, period: rec.period, pool: rec.pool, label: '创融科技心愿奖励',
    amount: t.cap || 0, prizeText: t.cap ? t.cap + ' 元免单券' : (t.prize || '奖品待定'), tierLabel: t.event ? t.label : (t.cap + ' 元档'), wishText: w.text, name: w.name, avatar: w.avatar,
    code: prizeCode(rec, rnd), createdAt: Date.now(), expireAt: Date.now() + 90 * DAY, status: 'unused', consentAt: 0, redeemedAt: 0, photoDue: 0, photos: [], photoStatus: 'none', withdrawn: false };
}
const CONSENT_TEXT = '核销即表示同意：晒单照片经审核后将在许愿墙“心愿兑现”区公开展示（仅显示昵称和档位）。请勿上传含人脸、证件、手机号等个人信息的照片。';
function overdueOf(prizes, now) { const o = {}; (prizes || []).forEach(p => { if (p.redeemedAt && p.photoDue && !(p.photos && p.photos.length) && p.photoDue < (now || Date.now())) o[p.openid] = p.photoDue; }); return o; }
function showcaseOf(prizes) {   // 心愿兑现区：管理员通过 + 未撤回（核销即同意展示）；只给昵称、档位、照片
  return (prizes || []).filter(p => p.photoStatus === 'approved' && p.consentAt && !p.withdrawn && p.photos && p.photos.length)
    .map(p => ({ id: p._id, name: p.name, avatar: p.avatar, tierLabel: p.tierLabel, prizeText: p.prizeText, photos: p.photos.map(x => x.url || x), at: p.photoAt || p.redeemedAt }));
}
// ---- 互动墙：文字说明 ≤20 字，不允许手机号、微信号、链接 ----
const POST_MAX = 20;
function validateCaption(text, badWords) {
  const s = (text || '').replace(/\s+/g, ' ').trim();
  if (textLen(s) > POST_MAX) return { err: '说明最多 ' + POST_MAX + ' 个字' };
  const digits = s.replace(/[\s\-]/g, '');
  if (/1[3-9]\d{9}/.test(digits) || /\d{7,}/.test(digits)) return { err: '请不要留手机号等联系方式' };
  if (/(微信|vx|v信|wx|weixin|wechat|加我|威信|薇信|qq)/i.test(s) || /[a-zA-Z][-_a-zA-Z0-9]{5,}/.test(s)) return { err: '请不要留微信号等联系方式' };
  if (/(https?:|www\.|\.com|\.cn|\.net|\.top|\.vip)/i.test(s)) return { err: '请不要发链接' };
  if ((badWords || []).some(w => s.indexOf(w) >= 0)) return { err: '说明里有不合适的内容' };
  return { text: s };
}
function canPost(profile) { return !(profile && profile.age === '18以下'); }   // 未满 18 岁：可以看、可以点赞，不能发帖
// 节日许愿（如圣诞心愿）的单独奖池：一期 = 活动当天（北京时间 0:00–24:00），在 pickDate 开奖
function eventPeriod(ev, year) {
  const d = (ev.dates && ev.dates[0]) || '12-25', p = d.length > 5 ? d.split('-').map(Number) : [year].concat(d.split('-').map(Number));
  const start = Date.UTC(p[0], p[1] - 1, p[2]) - BJ; return { key: 'E' + p[0] + '-' + (ev.id || 'xmas'), start, end: start + DAY * Math.max(1, (ev.dates || [1]).length) };
}
function pickEvent(wishes, ev, year, randInt, opt) {
  const per = eventPeriod(ev, year), r = pickRandom(wishes, per, randInt, Object.assign({}, opt || {}, { pool: ev.pool || ev.id }));
  r.poolName = ev.name || '圣诞心愿'; r.event = ev.id; return r;
}
module.exports = { eventPeriod, pickEvent, PHOTO_DAYS, PHOTO_MAX, makePrize, prizeCode, CONSENT_TEXT, overdueOf, showcaseOf, isOverdueFor, POST_MAX, validateCaption, canPost, XMAS_TIER, MILESTONES, FIRST, LAST, AFTER_STEP, MONTHLY_CAP, MAX_LEN, monthOf, lastClosed, drawAt, earnedFor, nextMilestone, quota, validate, makeWish, fmtDate, textLen, periodOf, TIERS, POOLS, poolOf, pickPools, tierFor, nthMilestone, nextWishTier, tierText, entriesFor, pickRandom, growthOk, MAX_TAP_PER_SEC, WIN_COOLDOWN, REPORT_HIDE: 3 };
