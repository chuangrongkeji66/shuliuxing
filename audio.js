/**
 * audio.js —— 音频：默认静音，左上角喇叭开关，选择会存储。
 * 微信里用 wx.createInnerAudioContext + 打包进来的小体积 mp3（共约 220KB）。
 */
const FILES = {
  bgm: 'audio/bgm.mp3',
  whoosh: 'audio/whoosh.mp3',
  sparkle: 'audio/sparkle.mp3',
  chime: 'audio/chime.mp3'
};
const POOL = { whoosh: 2, sparkle: 3, chime: 2 };
const VOL = { bgm: 0.5, whoosh: 0.35, sparkle: 0.7, chime: 0.85 };
const KEY = 'meteor_audio_on';

function create() {
  let on = false;
  try { on = wx.getStorageSync(KEY) === true || wx.getStorageSync(KEY) === 1; } catch (e) {}
  let bgm = null; const pools = {}; const idx = {}; let lastWhoosh = 0;

  function mk(name, loop) {
    if (!wx.createInnerAudioContext) return null;
    const a = wx.createInnerAudioContext();
    a.src = FILES[name]; a.loop = !!loop; a.volume = VOL[name];
    return a;
  }
  try {
    if (wx.setInnerAudioOption) wx.setInnerAudioOption({ mixWithOther: true, obeyMuteSwitch: true });
    bgm = mk('bgm', true);
    Object.keys(POOL).forEach(n => {
      pools[n] = []; idx[n] = 0;
      for (let i = 0; i < POOL[n]; i++) pools[n].push(mk(n, false));
    });
  } catch (e) {}

  function applyBgm() {
    if (!bgm) return;
    try { on ? bgm.play() : bgm.pause(); } catch (e) {}
  }
  return {
    isOn: () => on,
    start() { if (on) applyBgm(); },
    toggle() {
      on = !on;
      try { wx.setStorageSync(KEY, on); } catch (e) {}
      applyBgm();
      if (on) this.play('sparkle');
      return on;
    },
    play(name) {
      if (!on) return;
      if (name === 'whoosh') { // 流星飞过的音效限频，保持轻柔
        const now = Date.now(); if (now - lastWhoosh < 2600) return; lastWhoosh = now;
      }
      const p = pools[name]; if (!p || !p.length) return;
      const a = p[idx[name]++ % p.length]; if (!a) return;
      try { a.stop(); a.play(); } catch (e) {}
    },
    pauseAll() { if (bgm) try { bgm.pause(); } catch (e) {} },
    resume() { if (on) applyBgm(); }
  };
}
module.exports = { create };
