/**
 * Tab 切换音效：播放用户提供的「第一滴水滴」实录音效（/sound/tab-water.mp3）。
 * 用 Audio 元素池轮换，支持快速连点重叠播放；首次交互在用户手势中 load()，
 * 兼容 iOS Safari 的自动播放限制。无音频/不支持时静默降级，绝不报错阻塞交互。
 */

const SOUND_URL = '/sound/tab-water.mp3';
const POOL_SIZE = 4;
const VOLUME = 0.9;
let pool = null;
let cursor = 0;

function isEnabled() {
  if (typeof window === 'undefined') return false;
  if (window.__FA_DISABLE_SOUND__) return false;
  return window.localStorage?.getItem('fa_sound_on') !== '0';
}

function initPool() {
  if (pool) return pool;
  try {
    pool = Array.from({ length: POOL_SIZE }, () => {
      const a = new Audio(SOUND_URL);
      a.preload = 'auto';
      a.volume = VOLUME;
      return a;
    });
  } catch (_) {
    pool = [];
  }
  return pool;
}

/** 在任意用户手势中提前解锁音频（登录点击、Tab 栏 pointerdown） */
export function unlockWaterSound() {
  if (!isEnabled()) return;
  initPool().forEach((a) => { try { a.load(); } catch (_) {} });
}

/** 每次切换播放一次水滴声 */
export function playWaterSplash() {
  if (!isEnabled()) return;
  const list = initPool();
  if (!list.length) return;
  const a = list[cursor++ % list.length];
  try {
    a.pause();
    a.currentTime = 0;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) { /* 静音/受限环境下静默降级 */ }
}
