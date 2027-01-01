/**
 * 水波音效：用 Web Audio 程序化合成「哗啦～」的柔和拨水声。
 * 不依赖外部音频文件（离线/弱网/隧道环境都能秒响），首次调用放在用户手势中，
 * 兼容 iOS Safari 的 AudioContext 自动播放限制。
 */

let ctx = null;
let noiseBuf = null;

function isEnabled() {
  if (typeof window === 'undefined') return false;
  if (window.__FA_DISABLE_SOUND__) return false;
  return window.localStorage?.getItem('fa_sound_on') !== '0';
}

function ensureContext() {
  if (!isEnabled()) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    if (!ctx) {
      ctx = new AC();
      const len = Math.floor(ctx.sampleRate * 0.8);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch (_) {
    return null;
  }
}

/** 在任意用户手势中提前解锁音频（如登录点击） */
export function unlockWaterSound() {
  ensureContext();
}

/** 播放一次轻快的水波声：带通白噪声下滑 + 低频水体 + 柔和正弦水滴泛音 */
export function playWaterSplash() {
  const c = ensureContext();
  if (!c || !noiseBuf) return;
  const t0 = c.currentTime + 0.001;

  // 1) 主水波：带通噪声从 720Hz 滑向 220Hz，模拟一波水推开的声音
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 0.95;
  bp.frequency.setValueAtTime(720, t0);
  bp.frequency.exponentialRampToValueAtTime(220, t0 + 0.32);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);
  src.connect(bp).connect(lp).connect(gain).connect(c.destination);
  src.start(t0);
  src.stop(t0 + 0.4);

  // 2) 低频水体：让声音有「水」的厚度而不尖锐
  const body = c.createBufferSource();
  body.buffer = noiseBuf;
  const bLP = c.createBiquadFilter();
  bLP.type = 'lowpass';
  bLP.frequency.setValueAtTime(340, t0);
  bLP.frequency.exponentialRampToValueAtTime(160, t0 + 0.3);
  const bGain = c.createGain();
  bGain.gain.setValueAtTime(0.0001, t0);
  bGain.gain.exponentialRampToValueAtTime(0.075, t0 + 0.05);
  bGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
  body.connect(bLP).connect(bGain).connect(c.destination);
  body.start(t0);
  body.stop(t0 + 0.36);

  // 3) 水滴泛音：短促下滑正弦，给切换一点清脆的点缀
  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(780, t0 + 0.015);
  osc.frequency.exponentialRampToValueAtTime(340, t0 + 0.2);
  const oGain = c.createGain();
  oGain.gain.setValueAtTime(0.0001, t0 + 0.015);
  oGain.gain.exponentialRampToValueAtTime(0.038, t0 + 0.045);
  oGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);
  osc.connect(oGain).connect(c.destination);
  osc.start(t0 + 0.015);
  osc.stop(t0 + 0.26);
}
