/**
 * 开放数据域：好友排行榜（按累计流星数）
 * 微信规定：好友关系链数据只能在开放数据域里读取，主域只能把 sharedCanvas 画到屏幕上。
 * 主域通过 openDataContext.postMessage 通知本文件：
 *   { type:'showRank', width, height }  显示排行榜（width/height 为 CSS 像素尺寸）
 *   { type:'scrollBy', dy }             列表滚动增量（边界在本文件内限制）
 * 数据来源：主域用 wx.setUserCloudStorage 上传 key='meteors'；这里用 wx.getFriendCloudStorage 读取。
 * 不需要昵称/头像授权。
 */
const sharedCanvas = wx.getSharedCanvas();
const ctx = sharedCanvas.getContext('2d');
const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
const ROW = 58;

const S = { w: 300, h: 400, k: 1, list: [], offset: 0, status: 'idle', selfInfo: null, imgs: {} };

function rr(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function loadImg(url) {
  if (!url) return null;
  if (S.imgs[url]) return S.imgs[url].ok ? S.imgs[url].img : null;
  const rec = S.imgs[url] = { img: null, ok: false };
  const cands = /^(https?:|data:|wxfile:)/.test(url) ? [url] : [url, 'openDataContext/' + url]; // 本地头像：兼容不同的相对路径基准
  let k = 0;
  (function tryNext() {
    const img = wx.createImage(); rec.img = img;
    img.onload = () => { rec.ok = true; draw(); };
    img.onerror = () => { k++; if (k < cands.length) tryNext(); };
    img.src = cands[k];
  })();
  return null;
}

function load() {
  S.status = 'loading'; draw();
  try {
    wx.getUserInfo({ openIdList: ['selfOpenId'], lang: 'zh_CN', success: r => { S.selfInfo = (r.data || [])[0] || null; draw(); }, fail: () => {} });
  } catch (e) {}
  wx.getFriendCloudStorage({
    keyList: ['meteors'],
    success: res => {
      const arr = (res.data || []).map(f => {
        const kv = (f.KVDataList || []).find(i => i.key === 'meteors');
        const pk = (f.KVDataList || []).find(i => i.key === 'profile');
        let pr = null; try { pr = pk ? JSON.parse(pk.value) : null; } catch (e) {}
        // 优先显示玩家在游戏里设置的昵称 + 预设头像；没设置过则退回微信昵称头像（开放数据域内无需授权）
        return {
          name: (pr && pr.n) || f.nickname || '神秘好友', dogName: (pr && pr.d) || '', breed: (pr && pr.b) || '',
          avatar: (pr && pr.a >= 0) ? 'avatars/a' + pr.a + '.png' : f.avatarUrl,
          count: kv ? parseInt(kv.value, 10) || 0 : 0, wxName: f.nickname, wxAvatar: f.avatarUrl
        };
      });
      arr.sort((a, b) => b.count - a.count);
      S.list = arr.slice(0, 50); S.status = 'ok'; draw();
    },
    fail: () => { S.status = 'error'; draw(); }
  });
}

function msg(text, y) {
  ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '14px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, S.w / 2, y || S.h / 2);
}

function draw() {
  const k = sharedCanvas.width / S.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, sharedCanvas.width, sharedCanvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (S.status === 'loading') return msg('加载好友数据中…');
  if (S.status === 'error') return msg('暂时无法获取好友数据，请稍后再试');
  if (S.status === 'ok' && !S.list.length) return msg('还没有好友在玩，快邀请好友一起数流星吧');
  const maxOff = Math.max(0, S.list.length * ROW - S.h);
  S.offset = Math.max(0, Math.min(maxOff, S.offset));
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, S.w, S.h); ctx.clip();
  S.list.forEach((f, i) => {
    const y = i * ROW - S.offset;
    if (y < -ROW || y > S.h) return;
    const me = S.selfInfo && S.selfInfo.nickName === f.wxName && S.selfInfo.avatarUrl === f.wxAvatar;
    ctx.fillStyle = me ? 'rgba(255,214,102,0.22)' : (i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.08)');
    rr(0, y + 3, S.w, ROW - 6, 14); ctx.fill();
    if (me) { ctx.strokeStyle = 'rgba(255,214,102,0.8)'; ctx.lineWidth = 1.2; ctx.stroke(); }
    // 名次
    const cy = y + ROW / 2;
    if (i < 3) {
      ctx.fillStyle = ['#ffd24a', '#cfd8e6', '#d9915a'][i]; ctx.beginPath(); ctx.arc(26, cy, 13, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#3a2a10'; ctx.font = 'bold 15px ' + FONT;
    } else { ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.font = 'bold 15px ' + FONT; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), 26, cy + 1);
    // 头像
    const ax = 62, ar = 19, img = loadImg(f.avatar);
    ctx.save(); ctx.beginPath(); ctx.arc(ax, cy, ar, 0, 6.283); ctx.clip();
    if (img) ctx.drawImage(img, ax - ar, cy - ar, ar * 2, ar * 2);
    else { ctx.fillStyle = '#4a6a9a'; ctx.fillRect(ax - ar, cy - ar, ar * 2, ar * 2); }
    ctx.restore();
    // 昵称
    // 昵称（第一行）+「和 狗狗名」+ 小品种图标（第二行），如：极光小熊 / 和 小柴
    const maxW = S.w - 190;
    const cut = (s, f) => { ctx.font = f; let n = s; while (ctx.measureText(n).width > maxW && n.length > 1) n = n.slice(0, -1); return n === s ? s : n + '…'; };
    ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
    if (f.dogName) {
      const nm = cut(f.name, '15px ' + FONT); ctx.fillText(nm, 92, cy - 8);
      const dn = cut('和 ' + f.dogName, '12px ' + FONT); ctx.fillStyle = 'rgba(255,224,160,0.9)'; ctx.fillText(dn, 92, cy + 11);
      if (f.breed) { const di = loadImg('dogs/' + f.breed + '.png'); if (di) ctx.drawImage(di, 92 + ctx.measureText(dn).width + 4, cy + 2, 18, 18); }
    } else { ctx.fillText(cut(f.name, '15px ' + FONT), 92, cy + 1); }
    // 数量
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffd666'; ctx.font = 'bold 18px ' + FONT;
    ctx.fillText(String(f.count), S.w - 40, cy + 1);
    ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '12px ' + FONT; ctx.fillText('颗', S.w - 14, cy + 3);
  });
  ctx.restore();
}

wx.onMessage(m => {
  if (!m) return;
  if (m.type === 'showRank') { S.w = m.width; S.h = m.height; S.offset = 0; load(); }
  else if (m.type === 'scrollBy') { S.offset += m.dy || 0; draw(); }
});
