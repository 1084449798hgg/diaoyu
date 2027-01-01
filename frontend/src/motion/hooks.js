/**
 * 交互基础 hooks：无障碍、触觉反馈、主题。
 * iOS Safari 无 navigator.vibrate，触觉调用静默降级（安卓 Chrome 生效）。
 */
import { useReducedMotion as useFramerReducedMotion, useMotionValue, animate } from 'framer-motion';
import { useEffect, useState, useCallback, useRef } from 'react';
import { SPRING } from './config.js';

/** 包装 framer-motion 的 useReducedMotion，null 视为 false */
export function useReducedMotionSafe() {
  const reduce = useFramerReducedMotion();
  return !!reduce;
}

/**
 * 触觉反馈。iOS Safari 不支持 Vibration API；
 * 未来若接入 Capacitor/Cordova 可在此替换为 Taptic Engine 桥接。
 */
export function useHaptic() {
  return useCallback((pattern = 10) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (_) {
      /* Web 触觉不可用时静默降级，绝不阻塞交互 */
    }
  }, []);
}

/**
 * 边缘滑动返回（跟手版）：从屏幕左缘 26px 内起手，画面实时跟随手指右移；
 * 松手按位移（>90px）或速度（>0.45px/ms）决定顺势滑出返回或弹簧归位。
 * 检测到纵向为主即放弃跟手，把事件交还页面滚动；不抢 pointer capture，
 * 保证内部按钮点击与逐小时横向滚动完全不受影响。
 */
export function useEdgeBack(onClose, enabled = true) {
  const vibrate = useHaptic();
  const reduce = useReducedMotionSafe();
  const x = useMotionValue(0);
  const start = useRef({ x: 0, y: 0, tracking: false, width: 0, t: 0, vertical: false });

  const onPointerDown = useCallback((e) => {
    if (!enabled) return;
    const px = e.clientX ?? (e.touches?.[0]?.clientX);
    const py = e.clientY ?? (e.touches?.[0]?.clientY);
    if (px == null || py == null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (px - rect.left > 26) return; // 非左缘起手，忽略
    start.current = { x: px, y: py, tracking: true, width: rect.width, t: performance.now(), vertical: false };
  }, [enabled]);

  const onPointerMove = useCallback((e) => {
    const st = start.current;
    if (!st.tracking) return;
    const px = e.clientX ?? (e.touches?.[0]?.clientX);
    const py = e.clientY ?? (e.touches?.[0]?.clientY);
    if (px == null || py == null) return;
    const dx = px - st.x;
    const dy = py - st.y;
    if (!st.vertical && Math.abs(dy) > Math.max(12, Math.abs(dx) * 1.2)) st.vertical = true;
    if (st.vertical) return;
    if (dx > 0) x.set(Math.min(dx, st.width * 0.92));
    else if (dx < -8) x.set(0);
  }, [x]);

  const settle = useCallback((e, cancelled) => {
    const st = start.current;
    if (!st.tracking) return;
    start.current.tracking = false;
    const px = e?.clientX ?? e?.changedTouches?.[0]?.clientX ?? st.x;
    const py = e?.clientY ?? e?.changedTouches?.[0]?.clientY ?? st.y;
    const dx = px - st.x;
    const dy = py - st.y;
    const velocity = dx / Math.max(1, performance.now() - st.t);
    const shouldClose = !cancelled && !st.vertical &&
      (dx > 90 || velocity > 0.45) && Math.abs(dx) > Math.abs(dy) * 1.2;
    if (shouldClose) {
      vibrate(10);
      // 从实时位置顺势滑出，与 FullLayer 的 exit 并行，可打断、无两段动画
      animate(x, st.width, { duration: reduce ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] });
      onClose();
    } else {
      animate(x, 0, reduce ? { duration: 0 } : SPRING.ui);
    }
  }, [onClose, reduce, vibrate, x]);

  const onPointerUp = useCallback((e) => settle(e, false), [settle]);
  const onPointerCancel = useCallback((e) => settle(e, true), [settle]);

  return enabled
    ? { style: { x }, onPointerDown, onPointerMove, onPointerUp, onPointerCancel }
    : {};
}

/** Dynamic Type：文字大小三档（HIG 无障碍） */
const FONT_KEY = 'fa_font_scale';

export function useFontScale() {
  const [scale, setScale] = useState(() => {
    try { return localStorage.getItem(FONT_KEY) || 'normal'; } catch (_) { return 'normal'; }
  });
  useEffect(() => {
    const map = { normal: '1', large: '1.12', xlarge: '1.24' };
    document.documentElement.setAttribute('data-fontscale', scale);
    document.documentElement.style.setProperty('--font-scale', map[scale] || '1');
    try { localStorage.setItem(FONT_KEY, scale); } catch (_) {}
  }, [scale]);
  const setFontScale = useCallback((next) => setScale(next), []);
  return { scale, setFontScale };
}

/** 主题三态：跟随系统 / 浅色 / 深色 */
const THEME_KEY = 'fa_theme_mode';

/**
 * 应用启动即写入 data-theme，确保登录页与任何页面首屏都是正确主题。
 * 在 main.jsx 顶层调用一次；useTheme 负责后续交互切换。
 */
export function initTheme() {
  const apply = () => {
    let mode = 'system';
    try { mode = localStorage.getItem(THEME_KEY) || 'system'; } catch (_) {}
    const dark = mode === 'dark' || (
      mode === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    );
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    // 文字大小首屏同步
    let fs = 'normal';
    try { fs = localStorage.getItem(FONT_KEY) || 'normal'; } catch (_) {}
    const map = { normal: '1', large: '1.12', xlarge: '1.24' };
    document.documentElement.setAttribute('data-fontscale', fs);
    document.documentElement.style.setProperty('--font-scale', map[fs] || '1');
  };
  apply();
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (mq) {
    const onChange = () => apply();
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
  }
}

export function useTheme() {
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (_) { return 'system'; }
  });
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const onChange = (e) => setSystemDark(e.matches);
    // Safari < 14 用 addListener，现代用 addEventListener
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, []);

  const resolved = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved);
    try { localStorage.setItem(THEME_KEY, mode); } catch (_) { /* 隐私模式忽略 */ }
  }, [mode, resolved]);

  const setThemeMode = useCallback((next) => setMode(next), []);
  return { mode, resolved, setThemeMode, isDark: resolved === 'dark' };
}
