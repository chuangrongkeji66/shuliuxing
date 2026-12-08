/**
 * H5 演示的「云函数」扩展（v1.3）：心愿奖励（免单券自动进背包 + 核销同意 + 晒单）/ 圣诞心愿 / 互动墙 / 发帖奖励 / 计数校验。
 * 正式版对应：cloudfunctions/prize、cloudfunctions/post、wishAdmin（晒单/互动墙审核）、luckyPick（发奖）、syncScore（奖励额度）。
 * 包装 cloud-mock.js 的 makeH5CloudMock；数据存本机 localStorage。
 */
(function () {
  const orig = window.makeH5CloudMock;
  window.makeH5CloudMock = function (WL, ME) {
    const base = orig(WL, ME);
    const RISKY = ['赌博', '暴力', '色情', '毒品', '诈骗', '代开发票'];
    const J = (k, v) => { try { const x = JSON.parse(localStorage.getItem(k)); return x == null ? v : x; } catch (e) { return v; } };
    const S = (k, v) => localStorage.setItem(k, JSON.stringify(v));
    const WK = 'h5_cloud_wishdb_v4', PK = 'h5_cloud_prizes_v1', TK = 'h5_cloud_posts_v1', CK = 'h5_cloud_credits_v1';
    const cfg = () => (window.__GameCfgMerged ? window.__GameCfgMerged() : {});
    const today = () => (window.__FestiveNow ? window.__FestiveNow() : null) || (() => { const t = new Date(Date.now() + 8 * 3600e3); const p = n => (n < 10 ? '0' : '') + n; return { y: t.getUTCFullYear(), key: t.getUTCFullYear() + '-' + p(t.getUTCMonth() + 1) + '-' + p(t.getUTCDate()) }; })();
    const events = () => (cfg().events) || window.__FestiveEvents || [];
    const flagged = () => J('h5_cloud_flags', {});
    const profile = () => J('h5_meteor_profile', {}) || {}, dogInfo = () => J('h5_meteor_dog', {}) || {};
    function randInt(n) { const a = new Uint32Array(1); const lim = Math.floor(4294967296 / n) * n; do { crypto.getRandomValues(a); } while (a[0] >= lim); return a[0] % n; }
    // 模拟 security.mediaCheckAsync：文件名含 risky → 违规；含 review → 疑似（进人工队列）；其余通过
    const mediaVerdict = ph => /risky/i.test((ph && ph.name) || '') ? 'risky' : (/review/i.test((ph && ph.name) || '') ? 'review' : 'pass');
    const worst = vs => vs.indexOf('risky') >= 0 ? 'risky' : (vs.indexOf('review') >= 0 ? 'review' : 'pass');
    const textVerdict = t => (window.__H5Verdict ? window.__H5Verdict(t) : 'pass'), autoMode = () => (window.__H5ReviewMode ? window.__H5ReviewMode() : 'auto') === 'auto';

    // ---- 奖励额度（发帖 +10 等）：单独记账，syncScore 校验时额外放行，不算作弊 ----
    function credits() { return J(CK, []); }
    function creditBal(o) { return credits().filter(c => c.openid === o).reduce((s, c) => s + c.amount, 0); }
    function addCredit(o, amount, reason, ref, day) { const c = credits(); c.push({ openid: o, amount, reason, ref, day, at: Date.now() }); S(CK, c); }
    // ---- 奖品 ----
    function prizes() { return J(PK, []); }
    function issuePrizes(recs) {   // 开奖后：幸运儿的免单券自动发到背包
      const ps = prizes(); (recs || []).forEach(r => { if (r.winner && !ps.some(p => p.recordId === r._id)) ps.push(WL.makePrize(r)); }); S(PK, ps); return ps;
    }
    // ---- 互动墙 ----
    const seedPosts = () => {
      const now = Date.now(), F = [['示例·小雪', 6, '雪球', '山顶的星空，太美了', 'sky', 9], ['示例·阿星', 2, '豆豆', '和豆豆一起等流星', 'dog', 4], ['示例·北极熊', 3, '短腿', '今晚的银河', 'milky', 6]];
      const posts = F.map((f, i) => ({ id: 'mp' + i, openid: 'friend' + i, caption: f[3], photos: [{ url: 'demo:' + f[4] }], createdAt: now - (i + 1) * 3.6e6 * 5, status: 'approved', reports: 0, author: { name: f[0], avatar: f[1], dogName: f[2] } }));
      const likes = {}; posts.forEach((p, i) => { for (let k = 0; k < F[i][5]; k++) likes[p.id + '_fan' + k] = 1; });
      return { posts, likes, bless: {}, reports: [] };
    };
    const pdb = () => { let d = J(TK, null); if (!d) { d = seedPosts(); S(TK, d); } return d; };
    // 账号信息（注册时间、累计游戏时长）：示例粉丝都是老账号；「我」按本机首次打开时间
    const accounts = () => { const a = J('h5_cloud_accounts', {}); if (!a.me) { a.me = { createdAt: Date.now(), playSec: 0 }; S('h5_cloud_accounts', a); } return a; };
    function qualified(o) {   // 只有注册满 minAccountDays 天、且有真实游戏时长的账号点的赞才计入「最受欢迎」
      if (flagged()[o]) return false; if (/^fan|^friend/.test(o)) return true;
      const R = cfg().popularReward || {}, a = accounts()[o], ps = o === ME ? (+localStorage.getItem('h5_meteor_play_sec') || 0) : (a && a.playSec) || 0;
      return !!a && Date.now() - a.createdAt >= (R.minAccountDays || 3) * 86400e3 && ps >= (R.minPlaySec || 600);
    }
    const likeCount = (d, id) => { const fl = flagged(); return Object.keys(d.likes).filter(k => k.indexOf(id + '_') === 0 && !fl[k.slice(id.length + 1)]).length; };   // 显示用：被标记账号的赞不计
    const qualLikes = (d, id) => Object.keys(d.likes).filter(k => k.indexOf(id + '_') === 0 && qualified(k.slice(id.length + 1))).length;
    function weekOf(ts) { const E = Date.UTC(2024, 0, 1) - 8 * 3600e3, L = 7 * 86400e3, i = Math.floor((ts - E) / L); return { start: E + i * L, end: E + (i + 1) * L }; }
    function weekClose(d, at) {   // 每周一 0:00 结算上一周：最受欢迎帖子的作者 +100（单独记账）；4 周内同一人最多一次
      const R = cfg().popularReward || { amount: 100, cooldownWeeks: 4 }, w = weekOf((at || Date.now()) - 7 * 86400e3), key = 'W' + w.start;
      d.weekly = d.weekly || []; if (d.weekly.some(x => x.key === key)) return d.weekly.find(x => x.key === key);
      let best = null;
      d.posts.filter(p => p.status === 'approved' && p.createdAt >= w.start && p.createdAt < w.end).forEach(p => {
        const n = qualLikes(d, p.id); if (n > 0 && (!best || n > best.n || (n === best.n && p.createdAt < best.p.createdAt))) best = { p, n };
      });
      const recentWin = o => d.weekly.some(x => x.winner === o && w.start - x.start < (R.cooldownWeeks || 4) * 7 * 86400e3);
      const rec = { key, start: w.start, postId: best ? best.p.id : null, winner: null, likes: best ? best.n : 0, at: Date.now() };
      if (best && !recentWin(best.p.openid)) { rec.winner = best.p.openid; addCredit(best.p.openid, R.amount, 'popular', best.p.id, key); }
      d.weekly.push(rec); S(TK, d); return rec;
    }
    function popular(d) {   // 本周最受欢迎：本周（周一–周日，北京时间）通过审核、点赞最多；同票取最早
      const w = weekOf(Date.now()); let best = null;
      d.posts.filter(p => p.status === 'approved' && p.createdAt >= w.start && p.createdAt < w.end).forEach(p => {
        const n = qualLikes(d, p.id); if (!best || n > best.n || (n === best.n && p.createdAt < best.p.createdAt)) best = { p, n };
      });
      return best ? Object.assign(pubPost(d, best.p), { likes: best.n }) : null;
    }
    const pubPost = (d, p) => ({ id: p.id, caption: p.caption, photos: p.photos.map(x => x.url), createdAt: p.createdAt, status: p.status, author: p.author, mine: p.openid === ME,
      likes: likeCount(d, p.id), liked: !!d.likes[p.id + '_' + ME], blessed: !!d.bless[p.id + '_' + ME], rewardNote: p.openid === ME && p.status === 'pending' && p.rewardEligible ? '审核通过后 +' + (cfg().postReward || {}).amount : '' });
    function reward(d, p) {   // 审核通过后才发 +10；每天（北京时间）最多 dailyCap
      const R = cfg().postReward || { amount: 10, dailyCap: 10 }, day = new Date(p.createdAt + 8 * 3600e3).toISOString().slice(0, 10);
      const got = credits().filter(c => c.openid === p.openid && c.reason === 'post' && c.day === day).reduce((s, c) => s + c.amount, 0);
      const amt = Math.min(R.amount, Math.max(0, R.dailyCap - got)); if (amt > 0) { addCredit(p.openid, amt, 'post', p.id, day); p.rewarded = amt; }
    }
    function clawback(p) { if (p.rewarded) { addCredit(p.openid, -p.rewarded, 'post_removed', p.id, ''); p.rewarded = 0; } }

    const ext = {
      wish(d) {
        if (d.action === 'add' && d.gift) {   // 节日赠送的许愿机会（圣诞心愿）：服务端按北京时间核对当天 + 每人一次
          const ev = events().find(e => e.id === d.gift), td = today();
          if (!ev || !(ev.dates || []).some(x => (x.length > 5 ? x : td.y + '-' + x) === td.key)) return { ok: false, reason: 'gift_expired' };
          const db = J(WK, null) || {}; db.gifts = db.gifts || {}; const gk = ev.id + td.y;
          if (db.gifts[gk]) return { ok: false, reason: 'gift_used' };
          const gv = textVerdict(d.text); if (gv === 'risky') return { ok: false, reason: 'risky' };
          const pf = profile(), dg = dogInfo(), tier = WL.XMAS_TIER(ev), w = WL.makeWish(WL.validate(d.text, []).text, Date.now(), 'g' + Date.now().toString(36), !!d.isPublic, tier);
          w.openid = ME; w.clientId = d.clientId; w.author = { name: pf.name || '神秘玩家', avatar: pf.avatar || 0, dogName: dg.name || '', dogBreed: dg.breed || 'shiba' };
          if (w.wall && gv === 'pass' && autoMode()) { w.wall.status = 'approved'; w.wall.reviewedAt = Date.now(); w.wall.auto = true; }
          db.gifts[gk] = Date.now(); db.wishes.push(w); S(WK, db);
          return Promise.resolve({ ok: true, id: w.id, createdAt: w.createdAt, tier, gift: ev.id });
        }
        if (d.action === 'quota') return base('wish', d).then(r => { const db = J(WK, {}); return Object.assign(r || {}, { gifts: db.gifts || {} }); });
        if (d.action === 'wall') return base('wish', d).then(r => {
          if (r) { r.showcase = WL.showcaseOf(prizes()); const ev = (J(WK, {}).records || []).filter(x => x.event && x.winner).slice(-1)[0];
            if (ev && Date.now() - ev.createdAt < 30 * 86400e3) r.picks = (r.picks || []).concat([{ pool: ev.pool, poolName: ev.poolName, period: ev.period, prize: ev.prize, isMe: ev.winner.openid === ME, winner: ev.winner }]); }
          return r;
        });
        return null;
      },
      luckyPick(d) {
        if (d.action === 'runEvent') {   // 圣诞心愿池：12/26 开奖（演示可补跑）
          const ev = events().find(e => e.id === (d.event || 'xmas')); if (!ev) return { ok: false };
          const db = J(WK, {}), year = d.year || today().y, recent = {}; (db.records || []).forEach(r => { if (r.winner) recent[r.winner.openid] = r.createdAt; });
          const per0 = WL.eventPeriod(ev, year), demoWs = (d.testWinner || d.rerunDemo) ? db.wishes.map(w => (w.tier && w.tier.pool === (ev.pool || ev.id)) ? Object.assign({}, w, { createdAt: per0.start + 60e3 }) : w) : db.wishes;   // H5 演示：调试日期只是模拟，补跑时把圣诞心愿视为当天所许
          const rec = WL.pickEvent(demoWs, ev, year, d.testWinner ? (n => 0) : randInt, { flagged: flagged(), recentWinners: recent, overdue: WL.overdueOf(prizes()), algorithm: 'crypto.getRandomValues（H5 演示）' });
          db.records = (db.records || []).filter(x => x._id !== rec._id).concat([rec]); S(WK, db); issuePrizes([rec]); return Promise.resolve({ ok: true, records: [rec] });
        }
        if (d.action === 'run' && d.testWinner) {   // 仅自动化测试：让「我」成为 999 档幸运儿，以便测试发奖流程（后台没有这个按钮）
          const db = J(WK, {}), per = WL.monthOf(Date.now(), Object.assign({ day: 1, hour: 20 }, cfg().draw || {}));
          const mine = db.wishes.filter(w => w.openid === ME && WL.poolOf(w.tier) === 't999');
          const recs = WL.pickPools(db.wishes, per, n => 0, { flagged: {}, recentWinners: {}, algorithm: 'test' }).map(r => (r.pool === 't999' && mine.length) ? WL.pickRandom(mine, per, () => 0, { pool: 't999' }) : r);
          recs.forEach(r => { r.poolName = r.poolName || '20 元档'; });
          db.records = (db.records || []).filter(x => x.period !== per.key).concat(recs); S(WK, db); issuePrizes(recs); return Promise.resolve({ ok: true, records: recs });
        }
        if (d.action === 'run') return base('luckyPick', Object.assign({}, d, { overdue: WL.overdueOf(prizes()) })).then(r => { if (r && r.records) issuePrizes(r.records); return r; });
        return null;
      },
      prize(d) {
        const ps = prizes(), p = d.id && ps.find(x => x._id === d.id && x.openid === ME), now = Date.now();
        if (d.action === 'list') return { ok: true, prizes: ps.filter(x => x.openid === ME) };
        if (!p) return { ok: false, reason: 'not_found' };
        if (d.action === 'consent') { if (!p.consentAt) p.consentAt = now; p.consentText = WL.CONSENT_TEXT; S(PK, ps); return { ok: true, prize: p }; }
        if (d.action === 'redeem') {   // 商家扫码核销（演示）：必须先确认过核销须知
          if (!p.consentAt) return { ok: false, reason: 'need_consent' };
          if (p.status !== 'unused') return { ok: false, reason: 'used' };
          p.status = 'used'; p.redeemedAt = now; p.photoDue = now + WL.PHOTO_DAYS * 86400e3; S(PK, ps); return { ok: true, prize: p };
        }
        if (d.action === 'photos') {
          if (!p.redeemedAt) return { ok: false, reason: 'not_redeemed' };
          const list = (d.photos || []).slice(0, WL.PHOTO_MAX); if (!list.length) return { ok: false, reason: 'empty' };
          const mv = worst(list.map(mediaVerdict)); if (mv === 'risky') return { ok: false, reason: 'media_risky' };
          p.photos = list.map(x => ({ url: x.url, name: x.name || '' })); p.photoAt = now; p.photoStatus = (mv === 'pass' && autoMode()) ? 'approved' : 'pending'; p.photoAuto = p.photoStatus === 'approved';
          S(PK, ps); return { ok: true, prize: p };
        }
        if (d.action === 'withdraw') { p.withdrawn = !!d.on; S(PK, ps); return { ok: true, prize: p }; }
        return { ok: false };
      },
      post(d) {
        const db = pdb(), now = Date.now();
        if (d.action === 'list') return { ok: true, posts: db.posts.filter(p => p.status === 'approved' || p.openid === ME).filter(p => p.status !== 'deleted').sort((a, b) => b.createdAt - a.createdAt).map(p => pubPost(db, p)), popular: popular(db), credit: creditBal(ME) };
        if (d.action === 'add') {
          if (!WL.canPost(profile())) return { ok: false, reason: 'minor' };
          const v = WL.validateCaption(d.caption || '', []); if (v.err) return { ok: false, reason: 'caption', msg: v.err };
          const ph = (d.photos || []).slice(0, 3); if (!ph.length) return { ok: false, reason: 'empty' };
          const vd = worst([textVerdict(v.text)].concat(ph.map(mediaVerdict)));   // 模拟 msgSecCheck + mediaCheckAsync
          if (vd === 'risky') return { ok: false, reason: 'risky', msg: '这条内容可能不太合适，换一张照片或换个说法吧' };
          const pf = profile(), dg = dogInfo();
          const p = { id: 'p' + now.toString(36) + Math.random().toString(36).slice(2, 6), openid: ME, caption: v.text, photos: ph.map(x => ({ url: x.url, name: x.name || '' })), createdAt: now, status: 'pending', reports: 0, rewardEligible: true, author: { name: pf.name || '神秘玩家', avatar: pf.avatar || 0, dogName: dg.name || '' } };
          db.posts.push(p); S(TK, db);
          if (vd === 'pass' && autoMode()) { ext.postAdmin({ action: 'review', id: p.id, approve: true, auto: true }); return { ok: true, id: p.id, post: pubPost(pdb(), pdb().posts.find(x => x.id === p.id)), auto: true }; }   // 检测通过 → 立即发布 +10
          return { ok: true, id: p.id, post: pubPost(db, p), queued: true };
        }
        if (d.action === 'weekClose') return { ok: true, rec: weekClose(db, d.at) };
        const p = db.posts.find(x => x.id === d.id); if (!p) return { ok: false };
        if (d.action === 'like') { const k = p.id + '_' + ME; if (db.likes[k]) delete db.likes[k]; else db.likes[k] = 1; S(TK, db); return { ok: true, liked: !!db.likes[k], likes: likeCount(db, p.id) }; }
        if (d.action === 'bless') { db.bless[p.id + '_' + ME] = 1; S(TK, db); return { ok: true }; }   // 祝福星：只是装饰性的心意，不计数、不兑换
        if (d.action === 'report') {
          if (db.reports.some(r => r.id === p.id && r.openid === ME)) return { ok: true, dup: true };
          db.reports.push({ id: p.id, openid: ME, at: now }); p.reports++; if (p.reports >= WL.REPORT_HIDE) p.status = 'hidden'; S(TK, db); return { ok: true };   // 满 3 次举报 → 下墙回到人工队列
        }
        if (d.action === 'delete' && p.openid === ME) { p.status = 'deleted'; S(TK, db); return { ok: true }; }
        return { ok: false };
      },
      postAdmin(d) {   // 互动墙审核（admin.html）
        const db = pdb();
        if (d.action === 'published') return { ok: true, posts: db.posts.filter(p => p.status === 'approved').sort((a, b) => b.createdAt - a.createdAt).map(p => Object.assign(pubPost(db, p), { reports: p.reports, openid: p.openid })) };
        if (d.action === 'pending') return { ok: true, posts: db.posts.filter(p => p.status === 'pending' || p.status === 'hidden').map(p => Object.assign(pubPost(db, p), { reports: p.reports, openid: p.openid })) };
        const p = db.posts.find(x => x.id === d.id); if (!p) return { ok: false };
        if (d.action === 'review') {
          if (d.approve) { const first = !p.reviewedOnce; p.status = 'approved'; p.reviewedOnce = true; if (first && p.rewardEligible) reward(db, p); }
          else { p.status = 'removed'; clawback(p); }   // 违规下架（含已自动发布的）：收回发帖奖励
          p.auto = !!d.auto;
          S(TK, db); return { ok: true };
        }
        return { ok: false };
      },
      photoAdmin(d) {   // 晒单审核（admin.html）
        const ps = prizes();
        if (d.action === 'pending') return { ok: true, prizes: ps.filter(p => p.photos && p.photos.length && (p.photoStatus === 'pending' || d.all)) };
        const p = ps.find(x => x._id === d.id); if (!p) return { ok: false };
        if (d.action === 'review') { p.photoStatus = d.approve ? 'approved' : 'rejected'; p.photoReviewedAt = Date.now(); S(PK, ps); return { ok: true }; }
        return { ok: false };
      },
      credits() { return { ok: true, balance: creditBal(ME), list: credits().filter(c => c.openid === ME) }; },
      syncScore(d) {   // 与云函数一致：增长 ≤ 流星速率上限 + 新到账的奖励额度（单独记账、不算作弊）
        const st = J('h5_cloud_score', null), now = Date.now(), total = d.total | 0, c = cfg(), bal = creditBal(ME);
        const extra = st ? Math.max(0, bal - (st.credit || 0)) : bal;
        if (st && window.__GameCfgCap && total - st.total > window.__GameCfgCap(c, (now - st.at) / 1000) + extra) { const f = flagged(); f.me = now; S('h5_cloud_flags', f); return { ok: false, reason: 'suspicious' }; }
        S('h5_cloud_score', { total, at: now, credit: bal }); return { ok: true, total, credit: bal };
      }
    };
    return (name, data) => {
      const h = ext[name];
      if (h) { const r = h(data || {}); if (r !== null && r !== undefined) return Promise.resolve(r).then(x => new Promise(res => setTimeout(() => res(x), 60))); }
      return base(name, data);
    };
  };
})();
