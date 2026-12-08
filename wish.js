/**
 * 许愿（v1.2）——纯数据逻辑，便于测试。
 * 许愿机会靠「里程碑」解锁：流星计数到 99、199、299、399…（每 +100）各得 1 次，未用的会累积。
 *   已获得 earned 由累计流星数 total 直接算出（不是一次性领取的奖励，所以不可能重复领取）；
 *   已使用 used 本地 + 云端各存一份，取较大值；剩余 = earned - used。
 * 愿望数据模型：
 *   { id, text, createdAt, visibility: 'public'|'private', wall: null | { status: 'pending'|'approved'|'rejected'|'hidden', reviewedAt, likes, reports } , author }
 *   公开愿望 → 内容安全检查 → 'pending'（待审核）→ 管理员通过 'approved' 才上墙；被举报达到阈值自动 'hidden' 等待复审。
 * 每周随机挑选一位幸运儿（默认每周一期，可配置）：云函数用加密安全随机数从本期已上墙的愿望里公平挑选，并保存记录（含参与名单与随机下标，可复核）。
 * 奖品按心愿档位（解锁它的里程碑）：99→20 元、199→100、299→300、399→500、499 及 599–9899→800、9999→10000（终极心愿），均为创融科技出资的免单券。
 * 本文件同时被游戏、H5 模拟云和云函数（tools/sync_wishlib.js 复制）使用，保证规则一致。
 */
const FIRST = 99, STEP = 100, MAX_LEN = 30;
function earnedFor(total) { return total >= FIRST ? Math.floor((total - FIRST) / STEP) + 1 : 0; }
function nextMilestone(total) { return total < FIRST ? FIRST : FIRST + (Math.floor((total - FIRST) / STEP) + 1) * STEP; }
function textLen(s) { return Array.from(s || '').length; }
function quota(total, used) {
  const earned = earnedFor(total), u = Math.min(used || 0, earned);
  return { earned, used: u, left: earned - u, next: nextMilestone(total), need: nextMilestone(total) - total };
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
// ---- 期次：按北京时间。weekly = 周一 00:00 起算的自然周；也可配成 N 天一期（periodDays）----
const DAY = 86400e3, BJ = 8 * 3600e3, EPOCH_MON = Date.UTC(2024, 0, 1) - BJ;   // 2024-01-01 是周一（北京时间 0 点）
function periodOf(ts, cfg) {
  const days = (cfg && cfg.periodDays) || 7, len = days * DAY;
  const idx = Math.floor((ts - EPOCH_MON) / len), start = EPOCH_MON + idx * len;
  return { key: (days === 7 ? 'W' : 'P' + days + '-') + idx, start, end: start + len };
}
// ---- 心愿档位：每个心愿带上解锁它的里程碑档位，幸运儿的奖品 = 该心愿档位上限（创融科技出资的免单券，非现金、不可提现）----
const TIERS = [[99, 20], [199, 100], [299, 300], [399, 500]];
function tierFor(milestone) {
  if (milestone === 9999) return { milestone, cap: 10000, ultimate: true, label: '终极心愿' };
  const t = TIERS.find(x => x[0] === milestone);
  return { milestone, cap: t ? t[1] : 800, ultimate: false, label: '' };
}
function nthMilestone(i) { return FIRST + i * STEP; }               // 第 i 个（0 起）里程碑：99、199、299…
function nextWishTier(used) { return tierFor(nthMilestone(used || 0)); }   // 下一次许愿用的是最早一个未用的里程碑
function tierText(t) { return (t.ultimate ? '终极心愿 · ' : '') + '本次心愿最高可兑现 ' + t.cap + ' 元免单券'; }

// ---- 每周随机挑选幸运儿（云函数定时运行，管理员只能审核内容/处理作弊，不能指定人选）----
// 参与条目：本期 approved 的公开愿望；每位玩家只算 1 条（取其档位最高、同档最早的一条）；
// 排除：被标记异常的账号、30 天内已当选过的玩家。randInt(n) 由调用方注入（云端 crypto.randomInt，公平且记录日志）。
const WIN_COOLDOWN = 30 * 86400e3;
function entriesFor(wishes, period, opt) {
  opt = opt || {}; const flagged = opt.flagged || {}, recent = opt.recentWinners || {}, best = {};
  wishes.filter(w => w.visibility === 'public' && w.wall && w.wall.status === 'approved' && w.createdAt >= period.start && w.createdAt < period.end
      && !flagged[w.openid] && !(recent[w.openid] && period.end - recent[w.openid] < WIN_COOLDOWN))
    .forEach(w => {
      const o = best[w.openid], c = (w.tier && w.tier.cap) || 0, oc = o ? ((o.tier && o.tier.cap) || 0) : -1;
      if (!o || c > oc || (c === oc && w.createdAt < o.createdAt)) best[w.openid] = w;
    });
  return Object.keys(best).sort().map(k => best[k]);   // 按 openid 排序，保证条目顺序与随机数无关、可复核
}
function pickRandom(wishes, period, randInt, opt) {
  const entries = entriesFor(wishes, period, opt);
  const rec = { _id: period.key, period: period.key, start: period.start, end: period.end, method: 'random', algorithm: (opt && opt.algorithm) || 'crypto.randomInt',
    entries: entries.length, entrants: entries.map(e => e.openid), createdAt: Date.now(), winner: null };
  if (!entries.length) return rec;
  const i = randInt(entries.length), w = entries[i], tier = w.tier || tierFor(FIRST);
  rec.pickIndex = i;
  rec.prize = (tier.ultimate ? '终极心愿 · ' : '') + '最高 ' + tier.cap + ' 元免单券';
  rec.winner = { openid: w.openid, wishId: w.id, text: w.text, tier, name: (w.author && w.author.name) || '神秘玩家', avatar: w.author ? w.author.avatar : 0, dogName: w.author ? w.author.dogName : '', dogBreed: w.author ? w.author.dogBreed : '' };
  return rec;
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
module.exports = { FIRST, STEP, MAX_LEN, earnedFor, nextMilestone, quota, validate, makeWish, fmtDate, textLen, periodOf, TIERS, tierFor, nthMilestone, nextWishTier, tierText, entriesFor, pickRandom, growthOk, MAX_TAP_PER_SEC, WIN_COOLDOWN, REPORT_HIDE: 3 };
