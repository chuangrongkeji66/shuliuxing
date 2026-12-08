/**
 * H5 预览用的「云函数」模拟（数据存在本机 localStorage，规则与 cloudfunctions/ 一致，直接复用 wish.js）。
 *   checkText  ← 模拟 security.msgSecCheck（命中示例敏感词即不通过）
 *   wish       ← 玩家端：quota/add/list/delete/wall/like/report
 *   wishAdmin  ← 管理员审核：pending/review（admin.html 使用）
 *   luckyPick  ← 每月随机挑选幸运儿：run/latest（正式版由定时触发器运行；admin.html 只能「补跑」，不能指定人选）
 *   getConfig  ← 远程游戏参数（流星频率等），admin.html 可实时调
 * 示例好友的愿望是「演示自动通过审核」的；玩家自己的公开愿望进入「待审核」，在 admin.html 里通过（或勾选演示自动通过）。
 */
window.makeH5CloudMock = function (WL, ME) {
  const RISKY = ['赌博', '暴力', '色情', '毒品', '诈骗', '代开发票'];
  const REVIEW = ['人工', '待确认'];   // 演示：含这些词 → 机器检测结果为「疑似」，进人工队列
  const verdict = t => RISKY.some(w => String(t).indexOf(w) >= 0) ? 'risky' : (REVIEW.some(w => String(t).indexOf(w) >= 0) ? 'review' : 'pass');
  const mode = () => { try { return ((window.__GameCfgMerged && window.__GameCfgMerged()) || {}).reviewMode || 'auto'; } catch (e) { return 'auto'; } };
  window.__H5Verdict = verdict; window.__H5ReviewMode = mode;
  const K = 'h5_cloud_wishdb_v4', J = (k, v) => { try { const x = JSON.parse(localStorage.getItem(k)); return x == null ? v : x; } catch (e) { return v; } };
  const CFG = () => Object.assign({ day: 1, hour: 20 }, (J('h5_cloud_game_config', {}) || {}).draw || {});   // 开奖日：每月 day 日 hour 点（北京时间）
  function randInt(n) { const a = new Uint32Array(1); const lim = Math.floor(4294967296 / n) * n; do { crypto.getRandomValues(a); } while (a[0] >= lim); return a[0] % n; }   // 无偏的加密安全随机数
  function seed() {
    const now = Date.now(), p = WL.monthOf(now, CFG()), t0 = Math.max(p.start + 3600e3, now - 3 * 86400e3);
    const F = [['示例·阿星', 2, '豆豆', 'shiba', '希望爸爸妈妈身体健康，天天开心', 23], ['示例·小雪', 6, '雪球', 'husky', '愿明年冬天能去看一次真的极光', 41],
      ['示例·北极熊', 3, '短腿', 'corgi', '考研上岸！', 17], ['示例·晚风', 8, '小柴', 'shiba', '希望奶奶的腿快点好起来', 35], ['示例·小满', 9, '二哈', 'husky', '想和好朋友一直做好朋友', 12]];
    const tiers = [WL.tierFor(999), WL.tierFor(3999), WL.tierFor(6999), WL.tierFor(9999), WL.tierFor(999)];
    const wishes = F.map((f, i) => ({ tier: tiers[i], id: 'mock' + i, openid: 'friend' + i, text: f[4], createdAt: t0 + i * 3.1e6, visibility: 'public',
      wall: { status: 'approved', reviewedAt: t0 + i * 3.1e6 + 6e5, likes: f[5], reports: 0, demoAuto: true }, author: { name: f[0], avatar: f[1], dogName: f[2], dogBreed: f[3] } }));
    const recs = WL.pickPools(wishes, p, randInt, { algorithm: 'crypto.getRandomValues（H5 演示）' });
    return { used: 0, wishes, likes: {}, reports: [], records: recs };
  }
  const load = () => { let d = J(K, null); if (!d) { d = seed(); save(d); } return d; }, save = d => localStorage.setItem(K, JSON.stringify(d));
  const pub = w => ({ id: w.id, text: w.text, createdAt: w.createdAt, visibility: w.visibility, wall: w.wall, author: w.author, mine: w.openid === ME });
  const handlers = {
    checkText: d => { const v = verdict(d.text || ''); return { ok: v !== 'risky', suggest: v }; },
    wish(d) {
      const db = load(), total = J('h5_meteor_total', 0), earned = WL.earnedFor(total);
      const a = d.action;
      if (a === 'quota') return { ok: true, earned, used: db.used, left: Math.max(0, earned - db.used) };
      if (a === 'list') {
        const rec = db.records.slice().reverse().find(r => r.winner && r.winner.openid === ME);
        return { ok: true, wishes: db.wishes.filter(w => w.openid === ME).sort((x, y) => y.createdAt - x.createdAt).map(pub), myWin: rec ? { period: rec.period, text: rec.winner.text, prize: rec.prize, tier: rec.winner.tier } : null };
      }
      if (a === 'delete') { db.wishes = db.wishes.filter(w => !(w.id === d.id && w.openid === ME)); save(db); return { ok: true }; }
      if (a === 'wall') {
        const all = db.records.slice().sort((x, y) => y.createdAt - x.createdAt);
        const lastMonth = (all[0] || {}).period;
        const picks = all.filter(r => r.period === lastMonth && r.winner).map(r => ({ pool: r.pool, poolName: r.poolName, period: r.period, prize: r.prize, isMe: r.winner.openid === ME,
          winner: { name: r.winner.name, avatar: r.winner.avatar, dogName: r.winner.dogName, text: r.winner.text, tier: r.winner.tier } }));
        return { ok: true, wishes: db.wishes.filter(w => w.visibility === 'public' && w.wall.status === 'approved').sort((x, y) => y.createdAt - x.createdAt)
          .map(w => Object.assign(pub(w), { liked: !!db.likes[w.id + '_' + ME] })), picks };
      }
      if (a === 'like') {
        const w = db.wishes.find(x => x.id === d.id); if (!w) return { ok: false };
        const k = d.id + '_' + ME, on = !db.likes[k]; if (on) db.likes[k] = 1; else delete db.likes[k];
        w.wall.likes = Math.max(0, (w.wall.likes || 0) + (on ? 1 : -1)); save(db); return { ok: true, liked: on, likes: w.wall.likes };
      }
      if (a === 'report') {
        if (db.reports.some(r => r.wishId === d.id && r.openid === ME)) return { ok: true, dup: true };
        db.reports.push({ wishId: d.id, openid: ME, reason: d.reason || '', createdAt: Date.now() });
        const w = db.wishes.find(x => x.id === d.id); if (w) { w.wall.reports = (w.wall.reports || 0) + 1; if (w.wall.reports >= WL.REPORT_HIDE) w.wall.status = 'hidden'; }
        save(db); return { ok: true };
      }
      if (a === 'add') {
        const v = WL.validate(d.text, []); if (v.err) return { ok: false, reason: 'length' };
        const vd = verdict(v.text); if (vd === 'risky') return { ok: false, reason: 'risky' };
        const dup = db.wishes.find(w => w.clientId && w.clientId === d.clientId); if (dup) return { ok: true, id: dup.id, dup: true };
        if (earned - db.used <= 0) return { ok: false, reason: 'no_chance', earned, used: db.used };
        const pf = J('h5_meteor_profile', {}) || {}, dg = J('h5_meteor_dog', {}) || {};
        const tier = WL.nextWishTier(db.used), w = WL.makeWish(v.text, Date.now(), 'c' + Date.now().toString(36), !!d.isPublic, tier);
        w.openid = ME; w.clientId = d.clientId; w.author = { name: pf.name || '神秘玩家', avatar: pf.avatar || 0, dogName: dg.name || '', dogBreed: dg.breed || 'shiba' };
        if (w.wall && vd === 'pass' && mode() === 'auto') { w.wall.status = 'approved'; w.wall.reviewedAt = Date.now(); w.wall.auto = true; }   // 审核策略：机器检测通过 → 自动发布
        if (w.wall && vd === 'review') w.wall.queue = 'manual';
        db.used++; db.wishes.push(w); save(db);
        if (w.wall && localStorage.getItem('h5_auto_approve') === '1') setTimeout(() => { const x = load(), y = x.wishes.find(q => q.id === w.id); if (y) { y.wall.status = 'approved'; y.wall.reviewedAt = Date.now(); y.wall.demoAuto = true; save(x); } }, 1500);
        return { ok: true, id: w.id, createdAt: w.createdAt, tier, status: w.wall ? w.wall.status : 'private', earned, used: db.used };
      }
      return { ok: false, reason: 'bad_action' };
    },
    wishAdmin(d) {
      const db = load();
      if (d.action === 'pending') return { ok: true, wishes: db.wishes.filter(w => w.visibility === 'public' && ['pending', 'hidden'].indexOf(w.wall.status) >= 0) };
      if (d.action === 'review') { const w = db.wishes.find(x => x.id === d.id); if (!w) return { ok: false }; w.wall.status = d.approve ? 'approved' : 'rejected'; w.wall.reviewedAt = Date.now(); save(db); return { ok: true }; }
      return { ok: false };
    },
    luckyPick(d) {   // 每月随机挑选：一档一个奖池（4 个月池）；只在已通过审核的公开愿望里，每位玩家每池 1 条；排除被标记账号、30 天内已当选的玩家
      const db = load();
      if (d.action === 'latest') return { ok: true, records: db.records.slice().sort((x, y) => y.createdAt - x.createdAt).slice(0, 8) };
      if (d.action === 'run') {
        const per = WL.monthOf(d.periodTs || Date.now(), CFG());   // 演示：直接对「本月这一期」补跑（正式版对已到开奖时刻的上一期）
        const old = db.records.filter(r => r.period === per.key);
        if (old.length && !d.rerunDemo) return { ok: true, records: old, already: true };
        const recent = {}; db.records.filter(r => r.period !== per.key && r.winner).forEach(r => { recent[r.winner.openid] = r.createdAt; });
        const flagged = J('h5_cloud_flags', {});
        const out = WL.pickPools(db.wishes, per, randInt, { flagged, recentWinners: recent, overdue: d.overdue || {}, algorithm: 'crypto.getRandomValues（H5 演示）' });
        db.records = db.records.filter(x => x.period !== per.key).concat(out); save(db); return { ok: true, records: out };
      }
      return { ok: false };
    },
    getConfig() { return { ok: true, config: J('h5_cloud_game_config', {}) }; },
    syncScore(d) {   // 与云函数同一套校验：增长超过「配置允许的最大流星速率」或人手点击上限 → 拒绝并标记
      const st = J('h5_cloud_score', null), now = Date.now(), total = d.total | 0, cfg = window.__GameCfgMerged ? window.__GameCfgMerged() : null;
      if (st && cfg && total - st.total > window.__GameCfgCap(cfg, (now - st.at) / 1000)) { const f = J('h5_cloud_flags', {}); f.me = now; localStorage.setItem('h5_cloud_flags', JSON.stringify(f)); return { ok: false, reason: 'suspicious' }; }
      localStorage.setItem('h5_cloud_score', JSON.stringify({ total, at: now })); return { ok: true, total };
    }
  };
  return (name, data) => new Promise(res => setTimeout(() => res(handlers[name] ? handlers[name](data || {}) : null), 80));
};
