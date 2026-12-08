/**
 * audio.js —— 音频：默认开启（音乐 + 音效），左上角喇叭开关，玩家的选择会记住。
 * 背景音乐 = 5 首原创钢琴轻音乐（tools/make_piano.py 合成）：按北京时间时段切换（早上/白天/傍晚/夜晚），流星雨时切到 shower，
 * 切换时 2.5 秒交叉淡入淡出。时段可在远程参数 bgmSlots 里改。
 * 打包体积：只打包 night 一首（audio/bgm_night.mp3）；其余放 audio_remote/：
 *   H5 直接从站点加载；微信里从 config.AUDIO_REMOTE_BASE（云存储/CDN，需配置 downloadFile 合法域名）下载并缓存到本地，
 *   没配置或下载失败就用打包的那首。
 * 微信：进入主场景即播放；切后台 / 音频被打断（来电等）暂停，回来继续。H5：浏览器禁止自动播放，玩家第一次点击时开始。
 */
const config = require('./config.js');
const SFX = { whoosh: 'audio/whoosh.mp3', sparkle: 'audio/sparkle.mp3', chime: 'audio/chime.mp3', bark_shiba: 'audio/bark_shiba.mp3', bark_corgi: 'audio/bark_corgi.mp3', bark_husky: 'audio/bark_husky.mp3' };
const POOL = { whoosh: 2, sparkle: 3, chime: 2, bark_shiba: 1, bark_corgi: 1, bark_husky: 1 };
const VOL = { whoosh: 0.3, sparkle: 0.7, chime: 0.85, bark_shiba: 0.45, bark_corgi: 0.45, bark_husky: 0.45 };
const BUNDLED = 'night', TRACKS = ['morning', 'day', 'evening', 'night', 'shower'];
const KEY = 'meteor_audio_on';
const isH5 = typeof window !== 'undefined' && !!window.__H5_CLOUD_MOCK__;

function create() {
  let on = true;   // 默认开启；玩家关过就记住
  try { const v = wx.getStorageSync(KEY); if (v === false || v === 0) on = false; } catch (e) {}
  let fg = true, interrupted = false, bgmVol = 0.5, fadeSec = 2.5;
  const pools = {}, idx = {}; let lastWhoosh = 0;
  const has = !!wx.createInnerAudioContext;
  function mk(src, loop, vol) { if (!has) return null; const a = wx.createInnerAudioContext(); a.src = src; a.loop = !!loop; a.volume = vol; return a; }
  try {
    if (wx.setInnerAudioOption) wx.setInnerAudioOption({ mixWithOther: true, obeyMuteSwitch: true });
    Object.keys(POOL).forEach(n => { pools[n] = []; idx[n] = 0; for (let i = 0; i < POOL[n]; i++) pools[n].push(mk(SFX[n], false, VOL[n])); });
  } catch (e) {}

  // ---- 曲目来源（本地打包 / 站点 / 远程缓存）----
  const cache = {};
  function srcOf(name) {
    if (name === BUNDLED) return 'audio/bgm_night.mp3';
    if (isH5) return 'audio_remote/bgm_' + name + '.mp3';
    if (cache[name]) return cache[name];
    try { const p = wx.getStorageSync('meteor_bgm_' + name); if (p && wx.getFileSystemManager) { wx.getFileSystemManager().accessSync(p); cache[name] = p; return p; } } catch (e) {}
    fetchRemote(name); return null;   // 还没下载好：先用打包曲
  }
  const fetching = {};
  function fetchRemote(name) {
    const base = config.AUDIO_REMOTE_BASE; if (!base || fetching[name] || !wx.downloadFile) return; fetching[name] = 1;
    wx.downloadFile({ url: base + 'bgm_' + name + '.mp3', success(r) {
      if (r.statusCode !== 200) return;
      try { wx.getFileSystemManager().saveFile({ tempFilePath: r.tempFilePath, filePath: wx.env.USER_DATA_PATH + '/bgm_' + name + '.mp3',
        success(s) { cache[name] = s.savedFilePath; try { wx.setStorageSync('meteor_bgm_' + name, s.savedFilePath); } catch (e) {} } }); } catch (e) { cache[name] = r.tempFilePath; }
    } });
  }

  // ---- 交叉淡入淡出 ----
  let cur = null, curName = '', want = '', fading = [];
  function playing() { return on && fg && !interrupted; }
  function switchTo(name) {
    const src = srcOf(name) || srcOf(BUNDLED); want = name;
    if (cur && cur.src0 === src) { curName = name; return; }
    const a = mk(src, true, 0); if (!a) return; a.src0 = src;
    if (cur) fading.push({ a: cur, from: cur.vol || bgmVol, t: 0, out: true });
    cur = a; curName = name; cur.vol = 0; fading.push({ a: cur, from: 0, t: 0, out: false });
    if (playing()) try { a.play(); } catch (e) {}
  }
  setInterval(() => {   // 音量渐变（50ms 一步）
    fading = fading.filter(f => {
      f.t += 0.05 / fadeSec; const k = Math.min(1, f.t);
      const v = f.out ? f.from * (1 - k) : bgmVol * k; f.a.vol = v; try { f.a.volume = v; } catch (e) {}
      if (k >= 1) { if (f.out) { try { f.a.stop(); f.a.destroy && f.a.destroy(); } catch (e) {} } return false; }
      return true;
    });
  }, 50);
  function apply() {
    if (!cur) return;
    try { playing() ? cur.play() : cur.pause(); } catch (e) {}
    if (!playing()) fading.forEach(f => { try { f.a.pause(); } catch (e) {} });
  }
  if (wx.onAudioInterruptionBegin) wx.onAudioInterruptionBegin(() => { interrupted = true; apply(); });
  if (wx.onAudioInterruptionEnd) wx.onAudioInterruptionEnd(() => { interrupted = false; apply(); });

  function slotFor(hour, slots) {
    for (const s of slots || []) { const inS = s.from <= s.to ? (hour >= s.from && hour < s.to) : (hour >= s.from || hour < s.to); if (inS) return s.id; }
    return BUNDLED;
  }
  return {
    isOn: () => on,
    get track() { return curName; },
    configure(c) { if (c && c.bgmVolume != null) bgmVol = c.bgmVolume; if (c && c.bgmCrossfadeSec) fadeSec = c.bgmCrossfadeSec; },
    // 每秒由游戏调用：按时段 / 是否流星雨选曲
    scene(hour, showerOn, slots) {
      const name = showerOn ? 'shower' : slotFor(hour, slots);
      if (name !== want || (!isH5 && name !== BUNDLED && cur && cur.src0 === srcOf(BUNDLED) && cache[name])) switchTo(name);
    },
    start() { apply(); },
    toggle() {
      on = !on; try { wx.setStorageSync(KEY, on); } catch (e) {}
      apply(); if (on) this.play('sparkle'); return on;
    },
    play(name) {
      if (!playing()) return;
      if (name === 'whoosh') { const now = Date.now(); if (now - lastWhoosh < 2600) return; lastWhoosh = now; }
      const p = pools[name]; if (!p || !p.length) return;
      const a = p[idx[name]++ % p.length]; if (!a) return;
      try { a.stop(); a.play(); } catch (e) {}
    },
    pauseAll() { fg = false; apply(); },
    resume() { fg = true; apply(); },
    TRACKS
  };
}
module.exports = { create };
