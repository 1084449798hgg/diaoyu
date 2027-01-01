/**
 * Tab 切换音效：用户提供的「第一滴水滴」实录音效。
 *
 * 即时出声的关键两点：
 * 1. 音频以 base64 内联在 bundle 里（waterSoundData.js），页面加载即解码为 AudioBuffer，
 *    切换时同步调度 AudioBufferSourceNode.start(0) —— 不走网络、不走 <audio> 的
 *    seek/缓冲/状态机，隧道或弱网下也不会等 3 秒才响。
 * 2. 触发提前到 pointerdown（手指按下即响），不等 click / pointerup。
 *
 * Web Audio 不可用时回退到 <audio> 元素池 + /sound/tab-water.mp3。
 * 无音频能力或已静音时静默降级，绝不报错阻塞交互。
 */
import { WATER_MP3_BASE64 } from './waterSoundData.js';

const FALLBACK_URL = '/sound/tab-water.mp3';
const POOL_SIZE = 4;
const VOLUME = 0.9;
/** pointerdown 已播过同一 key 时，随后的 goTab(click) 不再重复播 */
const ARM_WINDOW_MS = 1200;

let ctx = null;
let buffer = null;
let decodePromise = null;
let audioPool = null;
let poolCursor = 0;
let armed = null; // { key, at }

function isEnabled() {
  if (typeof window === 'undefined') return false;
  if (window.__FA_DISABLE_SOUND__) return false;
  try { return window.localStorage?.getItem('fa_sound_on') !== '0'; } catch (_) { return true; }
}

function getCtx() {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  } catch (_) { ctx = null; }
  return ctx;
}

function resumeCtx() {
  const c = getCtx();
  if (c && c.state === 'suspended') {
    try { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
  }
  return c;
}

/** base64 → ArrayBuffer → AudioBuffer，只做一次；非用户手势中调用同样安全（仅解码，不播放） */
function decodeInline() {
  if (buffer || decodePromise) return decodePromise;
  const c = getCtx();
  if (!c) return null;
  let raw;
  try {
    const bin = atob(WATER_MP3_BASE64);
    raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  } catch (_) { return null; }
  decodePromise = c.decodeAudioData(raw.buffer)
    .then((b) => { buffer = b; return b; })
    .catch(() => { decodePromise = null; return null; });
  return decodePromise;
}

function initFallbackPool() {
  if (audioPool) return audioPool;
  try {
    audioPool = Array.from({ length: POOL_SIZE }, () => {
      const a = new Audio(FALLBACK_URL);
      a.preload = 'auto';
      a.volume = VOLUME;
      return a;
    });
  } catch (_) { audioPool = []; }
  return audioPool;
}

/** 页面加载即预解码，保证用户第一次点击时 buffer 已就绪 */
export function preloadWaterSound() {
  if (!isEnabled()) return;
  decodeInline();
}

/** 在用户手势中解锁音频（登录点击、Tab 栏 pointerdown）；iOS Safari 要求手势内 resume */
export function unlockWaterSound() {
  if (!isEnabled()) return;
  resumeCtx();
  decodeInline(); // 内联数据，不产生任何网络请求
}

function emit() {
  const c = resumeCtx();
  if (c && buffer) {
    try {
      const src = c.createBufferSource();
      src.buffer = buffer;
      const g = c.createGain();
      g.gain.value = VOLUME;
      src.connect(g);
      g.connect(c.destination);
      src.start(0); // 立即调度，无需缓冲/seek
      return;
    } catch (_) { /* 落到 <audio> 兜底 */ }
  }
  // buffer 尚未解码完（极端首帧）或 Web Audio 不可用：立即用 <audio> 出声，同时继续预解码
  decodeInline();
  const list = initFallbackPool();
  if (!list.length) return;
  const a = list[poolCursor++ % list.length];
  try {
    a.pause();
    a.currentTime = 0;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* 静音/受限环境下静默降级 */ }
}

/** 手指按下 Tab 时调用：按下即出声，并标记本次手势，避免 click 阶段重复播放 */
export function armWaterSound(key) {
  if (!isEnabled()) return;
  armed = { key, at: performance.now() };
  emit();
}

/**
 * 切换 Tab 时播放一次水滴声。
 * 传入 key 时，若同一 key 刚在 pointerdown 播过则跳过（已即时出声）；
 * 其它入口（首页快捷跳转等）没有 pointerdown 标记，仍会正常播放。
 */
export function playWaterSplash(key) {
  if (!isEnabled()) return;
  const now = performance.now();
  if (key != null && armed && armed.key === key && now - armed.at < ARM_WINDOW_MS) {
    armed = null;
    return;
  }
  armed = null;
  emit();
}
