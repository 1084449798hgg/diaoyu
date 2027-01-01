// 地图导航 URI 构造工具
// 参照「钓鱼佬」标准：起点优先真实 GPS，无定位时不传假起点、交由目标地图 App 自动定位；
// 终点按各地图坐标系转换（WGS-84 → GCJ-02 / BD-09），避免数百米偏移。
import { wgs84ToGcj02, wgs84ToBd09, outOfChina } from './geo.js';

const enc = encodeURIComponent;

export const NAV_PROVIDERS = [
  {
    key: 'amap', name: '高德地图', desc: '驾车导航 · 路况最全', color: '#1B9CFF',
    coord: 'GCJ-02', modes: { drive: 'car', walk: 'walk' },
  },
  {
    key: 'baidu', name: '百度地图', desc: '路线规划 · 公交步行全', color: '#2932E1',
    coord: 'BD-09', modes: { drive: 'driving', walk: 'walking' },
  },
  {
    key: 'tencent', name: '腾讯地图', desc: '精准到达 · 微信生态', color: '#12B7F5',
    coord: 'GCJ-02', modes: { drive: 'drive', walk: 'walk' },
  },
  {
    key: 'apple', name: '苹果地图', desc: 'iPhone 系统地图 · 免安装', color: '#2E8CFF',
    coord: 'WGS-84', modes: { drive: 'd', walk: 'w' },
    platforms: ['ios', 'desktop'],
  },
  {
    key: 'petal', name: '花瓣地图', desc: '鸿蒙 / 华为系统地图', color: '#E8453C',
    coord: 'GCJ-02', modes: { drive: 'drive', walk: 'walk' },
    platforms: ['android', 'desktop'],
  },
];

/** 根据 UA 判断平台：ios / android / desktop */
export function detectPlatform(ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android|HarmonyOS/i.test(ua)) return 'android';
  return 'desktop';
}

/** 按当前系统返回推荐顺序，系统自带地图优先 */
export function providersForPlatform(platform = detectPlatform()) {
  const all = NAV_PROVIDERS.filter((p) => !p.platforms || p.platforms.includes(platform));
  const preferred = platform === 'ios' ? 'apple' : platform === 'android' ? 'petal' : 'amap';
  return all.sort((a, b) => (a.key === preferred ? -1 : b.key === preferred ? 1 : 0));
}

function coordFor(lng, lat, provider) {
  if (provider === 'baidu') return wgs84ToBd09(lng, lat);
  if (provider === 'apple') {
    // Apple Maps 官方文档使用 WGS-84；境外坐标无需转换
    return outOfChina(lng, lat) ? { lng, lat } : { lng, lat };
  }
  // 高德 / 腾讯 / 花瓣：国内 GCJ-02
  return wgs84ToGcj02(lng, lat);
}

function fmt(n) {
  return Number(n).toFixed(6);
}

/**
 * 构造导航 URI
 * @param {object} spot   目标钓点（含 WGS-84 的 lng / lat / name / city）
 * @param {object|null} origin 真实 GPS 起点 { lng, lat }；为 null 时不传起点，让地图 App 自己定位
 * @param {string} provider  amap | baidu | tencent | apple | petal
 * @param {'drive'|'walk'} mode
 */
export function buildNavUrl(spot, origin, provider = 'amap', mode = 'drive') {
  const tRaw = { lng: Number(spot.lng), lat: Number(spot.lat) };
  const t = coordFor(tRaw.lng, tRaw.lat, provider);
  const f = origin ? coordFor(Number(origin.lng), Number(origin.lat), provider) : null;
  const p = NAV_PROVIDERS.find((x) => x.key === provider) || NAV_PROVIDERS[0];
  const m = p.modes[mode] || p.modes.drive;
  const name = spot.name || '钓点';
  const region = spot.city || '';

  if (provider === 'amap') {
    const from = f ? `from=${fmt(f.lng)},${fmt(f.lat)},${enc('我的位置')}&` : '';
    return `https://uri.amap.com/navigation?${from}to=${fmt(t.lng)},${fmt(t.lat)},${enc(name)}&mode=${m}&policy=0&src=diaoyu&coordinate=gaode&callnative=1`;
  }

  if (provider === 'baidu') {
    const from = f ? `origin=${fmt(f.lat)},${fmt(f.lng)}&` : '';
    const destination = `${fmt(t.lat)},${fmt(t.lng)}`;
    return `https://api.map.baidu.com/direction?${from}destination=${destination}&mode=${m}&region=${enc(region)}&output=html&coord_type=bd09ll&src=diaoyu`;
  }

  if (provider === 'tencent') {
    const fromCoord = f ? `&fromcoord=${fmt(f.lat)},${fmt(f.lng)}` : '';
    return `https://apis.map.qq.com/uri/v1/routeplan?type=${m}&from=${enc('我的位置')}${fromCoord}&to=${enc(name)}&tocoord=${fmt(t.lat)},${fmt(t.lng)}&referer=diaoyu`;
  }

  if (provider === 'apple') {
    const saddr = f ? `saddr=${fmt(f.lat)},${fmt(f.lng)}&` : '';
    return `https://maps.apple.com/?${saddr}daddr=${fmt(t.lat)},${fmt(t.lng)}&dirflg=${m}`;
  }

  // 花瓣地图 App Link（官方：saddr/daddr 为 lat,lng，国内 GCJ-02）
  const saddr = f ? `saddr=${fmt(f.lat)},${fmt(f.lng)}&` : '';
  return `https://www.petalmaps.com/navigate/?${saddr}daddr=${fmt(t.lat)},${fmt(t.lng)}&type=${m}&language=zh_CN&utm_source=diaoyu`;
}

/** 直线距离（km），用于导航弹窗展示 */
export function haversineKm(a, b) {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** 在新标签/窗口打开导航 URI，不替换当前 App 页面；返回是否成功发起 */
export function openNavUrl(url) {
  try {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

/** 复制文本到剪贴板，兼容非安全上下文 */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 降级 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
