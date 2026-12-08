/**
 * H5 预览：用浏览器模拟 wx API，直接运行小游戏项目里的真实 game.js / openDataContext/index.js。
 * 登录、云存储、好友排行榜、分享、跳转小程序、音频全部是模拟。
 */
(async function () {
  // 本地预览(/preview/index.html)资源在上一级；发布到静态站点(index.html 与游戏文件同级)时用 './'
  const ROOT = /\/preview\/[^/]*$/.test(location.pathname) ? '../' : './';
  const IS_PHONE = Math.min(window.innerWidth, window.innerHeight) <= 600;
  const wrapEl = document.getElementById('wrap');
  if (IS_PHONE) { wrapEl.classList.add('full'); }
  const FILES = ['game.js', 'scene.js', 'merchants.js', 'categories.js', 'wish.js', 'gameconfig.js', 'festive.js', 'land.js', 'dogs/meta.js', 'audio.js', 'cloud.js', 'config.js', 'libs/qrcode.js', 'openDataContext/index.js'];
  const src = {};
  await Promise.all(FILES.map(async f => { src[f] = await (await fetch(ROOT + f + '?v=' + Date.now())).text(); }));

  const wrap = wrapEl, mainCanvas = document.getElementById('main');
  const rect = wrap.getBoundingClientRect();
  const W = Math.round(rect.width), H = Math.round(rect.height), DPR = Math.min(2, window.devicePixelRatio || 1);
  mainCanvas.width = W * DPR; mainCanvas.height = H * DPR;
  const ld = document.getElementById('loading'); if (ld) setTimeout(() => ld.remove(), 300);
  let first = true;
  const toastEl = document.getElementById('toast'); let toastT;

  // ---- 简易 CommonJS ----
  function makeRequire(wxObj, base) {
    const cache = {};
    function norm(from, rel) {
      const parts = (rel.startsWith('.') ? from.split('/').slice(0, -1).concat(rel.split('/')) : rel.split('/')), out = [];
      parts.forEach(p => { if (p === '..') out.pop(); else if (p !== '.' && p !== '') out.push(p); });
      return out.join('/');
    }
    function req(from) {
      return function (rel) {
        const id = norm(from, rel); if (cache[id]) return cache[id].exports;
        if (!(id in src)) throw new Error('module not found: ' + id);
        const m = { exports: {} }; cache[id] = m;
        new Function('module', 'exports', 'require', 'wx', src[id])(m, m.exports, req(id), wxObj);
        return m.exports;
      };
    }
    return req(base);
  }

  // ---- 存储 ----
  const store = {
    get(k) { const v = localStorage.getItem('h5_' + k); return v == null ? '' : JSON.parse(v); },
    set(k, v) { localStorage.setItem('h5_' + k, JSON.stringify(v)); }
  };

  // ---- 模拟好友（示例数据）----
  function avatarSvg(bg, fg) {
    const s = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="' + bg + '"/><circle cx="40" cy="32" r="15" fill="' + fg + '"/><ellipse cx="40" cy="74" rx="26" ry="22" fill="' + fg + '"/></svg>';
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(s);
  }
  const FRIENDS = [
    { nickname: '示例好友·阿星', avatarUrl: avatarSvg('#ff9aa2', '#fff'), n: 328, p: { n: '示例·阿星', d: '豆豆', b: 'shiba', a: 2 } },
    { nickname: '示例好友·小雪', avatarUrl: avatarSvg('#9ad1ff', '#fff'), n: 251, p: { n: '示例·小雪', d: '雪球', b: 'husky', a: 6 } },
    { nickname: '示例好友·北极熊', avatarUrl: avatarSvg('#b5ead7', '#fff'), n: 176, p: { n: '示例·北极熊', d: '短腿', b: 'corgi', a: 3 } },
    { nickname: '示例好友·晚风', avatarUrl: avatarSvg('#e2b6ff', '#fff'), n: 94, p: { n: '示例·晚风', d: '小柴', b: 'shiba', a: 8 } },
    { nickname: '示例好友·小满', avatarUrl: avatarSvg('#ffdfa0', '#fff'), n: 37, p: { n: '示例·小满', d: '二哈', b: 'husky', a: 9 } }
  ];
  const SELF = { nickName: '我', avatarUrl: avatarSvg('#ffd666', '#7a4a00') };

  // ---- 开放数据域（共享画布 + 独立的 wx）----
  const sharedCanvas = document.createElement('canvas'); sharedCanvas.width = 300; sharedCanvas.height = 400;
  const msgCbs = [];
  const subWx = {
    getSharedCanvas: () => sharedCanvas,
    onMessage: cb => msgCbs.push(cb),
    createImage: () => mkImage('openDataContext/'),   // 开放数据域：路径相对 openDataContext 目录
    getUserInfo: o => setTimeout(() => o.success && o.success({ data: [SELF] }), 30),
    getFriendCloudStorage: o => setTimeout(() => {
      const self = parseInt(store.get('meteor_total'), 10) || 0;
      const data = FRIENDS.map(f => ({ nickname: f.nickname, avatarUrl: f.avatarUrl, openid: f.nickname, KVDataList: [{ key: 'meteors', value: String(f.n) }, { key: 'profile', value: JSON.stringify(f.p) }] }));
      const kvs = [{ key: 'meteors', value: String(self) }]; const sp = localStorage.getItem('h5_cloud_profile'); if (sp) kvs.push({ key: 'profile', value: sp });
      data.push({ nickname: SELF.nickName, avatarUrl: SELF.avatarUrl, openid: 'self', KVDataList: kvs });
      o.success && o.success({ data });
    }, 60)
  };

  // ---- 音频（HTMLAudio，路径相对项目根）----
  // 手机浏览器/微信内置浏览器：音频必须在用户手势里解锁。首次触摸时把所有音频元素「静音播放一下再暂停」解锁，
  // 之后点喇叭开关即可正常出声；微信 WeixinJSBridgeReady 时再解锁一次。
  const allAudios = []; let unlocked = false; const pendingPlays = [];
  function unlockAudio() {
    if (unlocked) return; unlocked = true;
    allAudios.forEach(a => { const was = a.muted; a.muted = true; const p = a.play(); if (p && p.then) p.then(() => { if (!pendingPlays.includes(a)) { a.pause(); a.currentTime = 0; } a.muted = was; }).catch(() => { a.muted = was; }); });
    pendingPlays.splice(0).forEach(a => { a.muted = false; a.play().catch(() => {}); });
  }
  ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'click'].forEach(ev => window.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
  document.addEventListener('WeixinJSBridgeReady', () => { try { allAudios.forEach(a => { a.play().then(() => a.pause()).catch(() => {}); }); } catch (e) {} }, false);
  function createInnerAudioContext() {
    const a = new Audio(); a.preload = 'auto'; a.setAttribute('playsinline', ''); a.setAttribute('webkit-playsinline', ''); allAudios.push(a);
    return {
      set src(v) { a.src = ROOT + v; }, get src() { return a.src; },
      set loop(v) { a.loop = v; }, set volume(v) { a.volume = v; },
      play() { const p = a.play(); if (p && p.catch) p.catch(() => { if (!unlocked && !pendingPlays.includes(a)) pendingPlays.push(a); }); },
      pause() { a.pause(); const i = pendingPlays.indexOf(a); if (i >= 0) pendingPlays.splice(i, 1); },
      stop() { a.pause(); try { a.currentTime = 0; } catch (e) {} }
    };
  }

  // ---- 图片：路径映射到项目根 ----
  function mkImage(base) {
    const im = new Image(), desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(im, 'src', {
      set(v) { desc.set.call(im, /^(data:|https?:|blob:)/.test(v) ? v : ROOT + base + v); },
      get() { return desc.get.call(im); }
    });
    return im;
  }

  // ---- 云函数模拟（H5）：见 cloud-mock.js（checkText / wish / wishAdmin / luckyPick），规则直接复用 wish.js ----
  { const m = { exports: {} }; new Function('module', 'exports', src['wish.js'])(m, m.exports); window.__H5_CLOUD_MOCK__ = window.makeH5CloudMock(m.exports, 'me');
    const g = { exports: {} }; new Function('module', 'exports', src['gameconfig.js'])(g, g.exports);
    window.__GameCfgMerged = () => { let o = {}; try { o = JSON.parse(localStorage.getItem('h5_cloud_game_config')) || {}; } catch (e) {} return g.exports.merge(g.exports.DEFAULTS, o); };
    window.__GameCfgCap = g.exports.growthCap; }

  // ---- 键盘（wx.showKeyboard 模拟：底部出现一个输入框）----
  const kbCbs = { input: [], confirm: [], complete: [] }; let kbEl = null;
  function showKeyboard(o) {
    hideKeyboard(); kbEl = document.createElement('input'); kbEl.id = 'kb'; kbEl.maxLength = o.maxLength || 12; kbEl.value = o.defaultValue || '';
    kbEl.style.cssText = 'position:fixed;left:50%;bottom:0;transform:translateX(-50%);width:min(100vw,390px);box-sizing:border-box;padding:12px 14px;font:16px sans-serif;border:0;border-top:1px solid #ccc;z-index:20;outline:none';
    kbEl.addEventListener('input', () => kbCbs.input.forEach(f => f({ value: kbEl.value })));
    kbEl.addEventListener('keydown', e => { if (e.key === 'Enter') kbCbs.confirm.forEach(f => f({ value: kbEl.value })); });
    document.body.appendChild(kbEl); kbEl.focus();
  }
  function hideKeyboard() { if (kbEl) { kbEl.remove(); kbEl = null; kbCbs.complete.forEach(f => f({})); } }

  // ---- 触摸 ----
  const handlers = { start: [], move: [], end: [] };
  function pt(e) { const r = mainCanvas.getBoundingClientRect(); return { clientX: (e.clientX - r.left) * W / r.width, clientY: (e.clientY - r.top) * H / r.height }; }
  // 手机（含微信内置浏览器）用 touch 事件：touchend 才是 iOS 认可的「用户手势」，用来解锁音频；桌面用鼠标事件
  function touchPt(e, list) { const t = (e[list] && e[list][0]) || e.changedTouches[0]; const r = mainCanvas.getBoundingClientRect(); return { clientX: (t.clientX - r.left) * W / r.width, clientY: (t.clientY - r.top) * H / r.height }; }
  if ('ontouchstart' in window) {
    mainCanvas.addEventListener('touchstart', e => { e.preventDefault(); const p = touchPt(e, 'touches'); handlers.start.forEach(f => f({ touches: [p], changedTouches: [p] })); }, { passive: false });
    mainCanvas.addEventListener('touchmove', e => { e.preventDefault(); const p = touchPt(e, 'touches'); handlers.move.forEach(f => f({ touches: [p], changedTouches: [p] })); }, { passive: false });
    const end = e => { e.preventDefault(); const p = touchPt(e, 'changedTouches'); handlers.end.forEach(f => f({ touches: [], changedTouches: [p] })); };
    mainCanvas.addEventListener('touchend', end, { passive: false }); mainCanvas.addEventListener('touchcancel', end, { passive: false });
  } else {
    mainCanvas.addEventListener('pointerdown', e => { mainCanvas.setPointerCapture(e.pointerId); const p = pt(e); handlers.start.forEach(f => f({ touches: [p], changedTouches: [p] })); });
    mainCanvas.addEventListener('pointermove', e => { if (e.buttons) { const p = pt(e); handlers.move.forEach(f => f({ touches: [p], changedTouches: [p] })); } });
    mainCanvas.addEventListener('pointerup', e => { const p = pt(e); handlers.end.forEach(f => f({ touches: [], changedTouches: [p] })); });
  }
  document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });   // 禁止页面橡皮筋/下拉
  document.addEventListener('contextmenu', e => e.preventDefault());

  function showToast(o) {
    toastEl.textContent = o.title; toastEl.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => toastEl.style.opacity = 0, o.duration || 1800);
  }

  let privCb = null;
  const mainWx = {
    createCanvas() { if (first) { first = false; return mainCanvas; } return document.createElement('canvas'); },
    getSystemInfoSync: () => ({ windowWidth: W, windowHeight: H, pixelRatio: DPR, statusBarHeight: 20, safeArea: { top: 20, bottom: H, left: 0, right: W } }),
    getMenuButtonBoundingClientRect: () => ({ top: 26, bottom: 58, left: W - 95, right: W - 7, width: 88, height: 32 }),
    onTouchStart: f => handlers.start.push(f), onTouchMove: f => handlers.move.push(f), onTouchEnd: f => handlers.end.push(f),
    getStorageSync: k => store.get(k), setStorageSync: (k, v) => store.set(k, v),
    setClipboardData(o) { try { navigator.clipboard && navigator.clipboard.writeText(o.data); } catch (e) {} o.success && o.success(); },
    removeStorageSync: k => { try { localStorage.removeItem('h5_' + k); } catch (e) {} },
    vibrateShort() {},
    showToast,
    // —— 模拟隐私授权 / 模糊定位（H5 预览用；真机由微信接管）——
    onNeedPrivacyAuthorization(cb) { privCb = cb; },
    requirePrivacyAuthorize(o) {
      if (!privCb) { o.success && o.success(); return; }
      privCb(r => { if (r && r.event === 'agree') o.success && o.success(); else if (r && r.event === 'disagree') o.fail && o.fail(); });
    },
    openPrivacyContract(o) { alert('（模拟）这里会打开微信里的《隐私保护指引》\n正式版需在 MP 后台「设置 → 服务内容声明 → 用户隐私保护指引」填写'); },
    getFuzzyLocation(o) {   // 模拟：默认上海人民广场附近；localStorage.h5_deny_location=1 模拟拒绝授权；h5_loc=lat,lng 自定义
      setTimeout(() => {
        if (localStorage.getItem('h5_deny_location')) { o.fail && o.fail({ errMsg: 'getFuzzyLocation:fail auth deny' }); return; }
        const c = (localStorage.getItem('h5_loc') || '31.2304,121.4737').split(',').map(Number);
        o.success && o.success({ latitude: c[0], longitude: c[1] });
      }, 30);
    },
    login(o) { setTimeout(() => o.success && o.success({ code: 'mock_code_' + Math.random().toString(36).slice(2, 8) }), 20); },  // 模拟静默登录
    setUserCloudStorage(o) { try { (o.KVDataList || []).forEach(kv => localStorage.setItem('h5_cloud_' + kv.key, kv.value)); } catch (e) {} o.success && o.success({}); },
    getOpenDataContext: () => ({ canvas: sharedCanvas, postMessage: m => setTimeout(() => msgCbs.forEach(cb => cb(m)), 0) }),
    shareAppMessage(o) { showToast({ title: '（模拟）分享：' + o.title }); },
    showShareMenu() {}, onShareAppMessage() {}, onHide() {}, onShow() {},
    navigateToMiniProgram(o) {
      let name = o.appId;
      try { const ms = makeRequire(mainWx, 'x.js')('./merchants.js').MOCK_MERCHANTS; const m = ms.find(x => x.appId === o.appId); if (m) name = m.name; } catch (e) {}
      window.__lastNavigate = { appId: o.appId, path: o.path, name };
      alert('将跳转到商家小程序：' + name + '\nappId：' + o.appId + '\npath：' + o.path);
    },
    createImage: () => mkImage(''),
    showKeyboard, hideKeyboard,
    onKeyboardInput: f => kbCbs.input.push(f), onKeyboardConfirm: f => kbCbs.confirm.push(f), onKeyboardComplete: f => kbCbs.complete.push(f),
    createInnerAudioContext, setInnerAudioOption() {}, onAudioInterruptionBegin() {}, onAudioInterruptionEnd() {},
    chooseMedia(o) {   // H5：用文件选择框代替 wx.chooseMedia；图片缩小后转成 dataURL
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = (o.count || 1) > 1; inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = async () => {
        const files = Array.from(inp.files || []).slice(0, o.count || 1); inp.remove();
        if (!files.length) { o.fail && o.fail({ errMsg: 'cancel' }); return; }
        const out = await Promise.all(files.map(f => new Promise(res => { const fr = new FileReader(); fr.onload = () => { const im = new Image(); im.onload = () => {
          const k = Math.min(1, 480 / Math.max(im.width, im.height)), cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
          cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); res({ tempFilePath: cv.toDataURL('image/jpeg', 0.8), size: f.size, fileType: 'image', name: f.name }); }; im.src = fr.result; }; fr.readAsDataURL(f); })));
        o.success && o.success({ tempFiles: out, type: 'image' });
      };
      inp.click();
    },
  };
  window.wx = mainWx;
  // 仅在宽度变化（旋转/窗口缩放）时重载；手机地址栏收起造成的高度变化忽略，避免反复重载
  let lastW = window.innerWidth;
  window.addEventListener('resize', (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => { if (Math.abs(window.innerWidth - lastW) > 40) location.reload(); }, 400); }; })());


  // —— 隐藏的分时段调试器（H5 预览）：URL 加 ?debug=1，或连点左下角 5 次呼出 ——
  (function () {
    const box = document.createElement('div'); box.id = 'dbgTime';
    box.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99999;font:12px sans-serif;display:none;background:rgba(0,0,0,.65);color:#fff;padding:4px 6px;border-radius:8px';
    const opts = [['实际时间', ''], ['圣诞节 12/25 20:00', 'D2026-12-25-20'], ['平安夜 12/24 21:00', 'D2026-12-24-21'], ['圣诞主题 12/22 08:00', 'D2026-12-22-8'], ['春节 2027/2/6 10:00', 'D2027-02-06-10'], ['中秋 2027/9/15 20:00', 'D2027-09-15-20'], ['深夜 23:30', 'D2026-12-09-23.5'], ['早上 08:00（周三）', '8,3'], ['中午 12:00（周三）', '12,3'], ['下午 15:00（周三）', '15,3'], ['晚上 18:00（周三）', '18,3'], ['晚上 20:30（周三）', '20.5,3'], ['夜宵 23:00（周五）', '23,5'], ['凌晨 01:00（周六）', '1,6'], ['周六 15:00', '15,6'], ['周六 20:00', '20,6']];
    box.innerHTML = '🕒 <select style="font-size:12px">' + opts.map(o => '<option value="' + o[1] + '">' + o[0] + '</option>').join('') + '</select>';
    document.body.appendChild(box);
    box.querySelector('select').onchange = e => { const v = e.target.value; const g = window.__meteorGame; if (!g) return; if (!v) { g.setHour(null); g.setDate(null); } else if (v[0] === 'D') { const [y, mo, d, h] = v.slice(1).split('-').map(Number); g.setDate({ y, mo, d, h }); } else { const [h, d] = v.split(',').map(Number); g.setDate(null); g.setHour(h, d); } };
    if (/[?&]debug/.test(location.search)) box.style.display = 'block';
    let taps = 0, tt; const hot = document.createElement('div'); hot.style.cssText = 'position:fixed;left:0;bottom:0;width:24px;height:24px;z-index:99998';
    hot.addEventListener('click', () => { taps++; clearTimeout(tt); tt = setTimeout(() => taps = 0, 1500); if (taps >= 5) { box.style.display = 'block'; taps = 0; } }); document.body.appendChild(hot);
  })();
  // 先启动开放数据域，再启动主游戏
  makeRequire(subWx, 'openDataContext/index.js')('./index.js');
  makeRequire(mainWx, 'game.js')('./game.js');
})();
