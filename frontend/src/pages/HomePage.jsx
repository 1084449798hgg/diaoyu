import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, todayStr } from '../api.js';
import { useToast, useLocation } from '../store.jsx';
import { Sheet, Spinner, AnimatedNumber } from '../components/ui.jsx';
import Icon from '../components/icons.jsx';
import FishArt from '../components/fishArt.jsx';
import { resolveFishImage, FISH_ATLAS } from '../fishAtlas.js';
import { goldenWindows } from '../utils/windows.js';
import { useGeolocation } from '../hooks/useGeolocation.js';
import { reverseGeocode } from '../utils/reverseGeocode.js';
import { useReducedMotionSafe } from '../motion/hooks.js';

/**
 * 首页 v4：深墨绿 hero（品牌 / 四钓法 / 大评分 / 黄金段）
 * + 浅色面板（四格指标 / 五入口 / 最新渔获双列 / 本地热门鱼种 / TANK / 附近钓点）
 */

const METHODS = [
  { key: 'freshwater', label: '台钓', en: 'FLOAT', cat: 'freshwater', defaultSpecies: '鲫鱼' },
  { key: 'lure', label: '路亚', en: 'LURE', cat: 'freshwater', defaultSpecies: '翘嘴' },
  { key: 'sea', label: '海钓', en: 'SEA', cat: 'sea', defaultSpecies: '海鲈鱼' },
  { key: 'pond', label: '钓场', en: 'POND', cat: 'freshwater', defaultSpecies: '鲫鱼' },
];

/** 顶部钓法 type → 对应的写实场景背景图（静态资源，四张同色调统一处理） */
const HERO_BG = {
  freshwater: '/hero/freshwater.webp', // 湖泊薄雾 · 台钓
  lure: '/hero/lure.webp',             // 山间溪流 · 路亚
  sea: '/hero/sea.webp',               // 礁石海岸 · 海钓
  pond: '/hero/pond.webp',             // 黑坑钓场 · 钓场
};

/** 已有动态背景的钓法（无水印、无音轨、静音循环；无视频时沿用静态图） */
const HERO_VIDEO = {
  freshwater: '/hero/freshwater.mp4', // 台钓 · 薄雾流动 / 浮漂微澜
};

function scoreTitle(score) {
  if (score >= 78) return '极佳';
  if (score >= 68) return '良好';
  if (score >= 52) return '一般';
  return '鱼口冷';
}

function windLevel(ms) {
  if (ms < 1.6) return '0';
  if (ms < 3.4) return '1';
  if (ms < 5.5) return '2';
  if (ms < 8.0) return '3';
  if (ms < 10.8) return '4';
  if (ms < 13.9) return '5';
  return '6';
}

function timeAgo(iso) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  return `${Math.floor(diff / 86400)}天前`;
}

const hh = (h) => String(h).padStart(2, '0');

const DEFAULT_LOC = { lng: 119.05, lat: 29.6 }; // 定位失败时的兜底坐标（千岛湖）
const METHOD_WATER = { freshwater: '湖泊', lure: '河流', sea: '近海', pond: '黑坑' };
const methodWaterType = (m) => METHOD_WATER[m] || '湖泊';
const regionLabelText = (r) => (r ? [r.city || r.province, r.district].filter(Boolean).join('·') : '');

/**
 * 首页图片去重：同一屏里同一张写实标本只出现一次。
 * 以「最终会用到的图片」为键去重，避免「翘嘴 / 翘嘴鲌」这类别名落到同一张图上。
 */
function dedupeByImage(list = [], limit = 4) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = resolveFishImage(item.fishSpecies) || item.fishSpecies || '未知';
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export default function HomePage({ active = true, onNavigateToMap, onNavigateToCommunity, onNavigateToProfile, onPublish, onOpenReasoning, onOpenAtlas }) {
  const showToast = useToast();
  const { setLocation } = useLocation();
  const reduce = useReducedMotionSafe();
  const [spots, setSpots] = useState([]);
  const [speciesList, setSpeciesList] = useState([]);
  const [spotId, setSpotId] = useState(1);
  const [method, setMethod] = useState('freshwater');
  const [species, setSpecies] = useState('鲫鱼');
  const [forecast, setForecast] = useState(null);
  const [catches, setCatches] = useState([]);
  const [tide, setTide] = useState(null);
  const [loading, setLoading] = useState(true);
  const [spotPicker, setSpotPicker] = useState(false);
  const [vipSheet, setVipSheet] = useState(false);
  const [waterSheet, setWaterSheet] = useState(false);
  const [noticeSheet, setNoticeSheet] = useState(false);
  // 省市区选择（仅「切换钓点」弹窗内部使用，不改变任何现有交互与布局）
  const [cities, setCities] = useState([]);
  const [currentCity, setCurrentCity] = useState('杭州');
  const [citySearch, setCitySearch] = useState('');
  const [loadingCity, setLoadingCity] = useState(false);
  // GPS 实时定位（UI 完全不变，只替换文案数据与指数数据源）
  const { location: gps, status: geoStatus, locate } = useGeolocation();
  const [region, setRegion] = useState(null);          // 逆地理得到的地区名
  const [geoReady, setGeoReady] = useState(false);     // 定位链路是否已定局（含软超时）
  const [manualSpotId, setManualSpotId] = useState(null); // 手动选点临时覆盖，null=用 GPS
  const geoToastRef = useRef(false);                    // 降级 toast 去重

  const today = todayStr(0);
  const nowHour = useMemo(() => new Date().getHours(), []);
  const methodCfg = METHODS.find((m) => m.key === method);
  const hasGps = !!gps;
  const activeLoc = gps || DEFAULT_LOC;
  const spot = spots.find((s) => s.id === spotId); // 提前定义：下面的同步 effect 依赖数组会引用

  // 预加载四张钓法背景图，切换 type 时不出现空白/闪烁
  useEffect(() => {
    Object.values(HERO_BG).forEach((src) => { const img = new Image(); img.src = src; });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [spotsData, speciesData] = await Promise.all([
          api.spots({ lng: 119.05, lat: 29.6, radius: 40000 }),
          api.species(),
        ]);
        setSpots(spotsData.spots.filter((s) => !s.banned));
        setSpeciesList(speciesData.items);
      } catch (e) { showToast(e.message, 'error'); }
    })();
  }, [showToast]);

  // 加载内置城市列表（供「切换钓点」弹窗内选择）
  useEffect(() => {
    api.spotsCities().then((d) => setCities(d.cities || [])).catch(() => {});
  }, []);

  // —— GPS 实时定位链路（不改变任何 UI / 交互）——
  // active 时定位（切回首页绕过防抖立即定位）；切回首页时清除手动选点覆盖，回到 GPS 优先
  useEffect(() => {
    if (active) {
      setManualSpotId(null);
      locate({ minInterval: 0 });
    }
  }, [active, locate]);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && active) locate(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [active, locate]);

  // 软超时：2.5s 后先用默认坐标出指数，避免权限弹窗挂起导致空白；GPS 到达后再静默重算
  useEffect(() => {
    const t = setTimeout(() => setGeoReady(true), 2500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (geoStatus === 'ok' || ['denied', 'error', 'unsupported'].includes(geoStatus)) setGeoReady(true);
  }, [geoStatus]);

  // GPS 坐标变化（用户移动）→ 清除手动选点覆盖 + 逆地理取地区名
  // 注意：切回首页清覆盖由 active effect 负责（含坐标未变的情况），这里只管坐标真实变化
  useEffect(() => {
    if (!gps) { setRegion(null); return; }
    setManualSpotId(null);
    let alive = true;
    reverseGeocode(gps.lng, gps.lat)
      .then((r) => { if (alive) setRegion(r); })
      .catch(() => { if (alive) setRegion(null); });
    return () => { alive = false; };
  }, [gps?.lng, gps?.lat]);

  // 定位失败/被拒绝 → 轻提示（沿用现有 toast，去重）
  useEffect(() => {
    if (['denied', 'error', 'unsupported'].includes(geoStatus) && !geoToastRef.current) {
      geoToastRef.current = true;
      showToast('未获取到定位，显示默认区域', 'error');
    }
    if (geoStatus === 'ok') geoToastRef.current = false; // 成功后允许下次再提示
  }, [geoStatus, showToast]);

  // 选择城市：加载该城市钓点并自动聚焦第一个，触发指数按当地天气重算
  const pickCity = async (city) => {
    setCitySearch('');
    setLoadingCity(true);
    try {
      let data = city.spotCount > 0
        ? await api.spotsByCity(city.cityCode || city.name)
        : await api.ensureSpots({ cityCode: city.cityCode || city.name, province: city.province, district: city.district, lng: city.lng, lat: city.lat });
      const list = (data.spots || []).filter((s) => !s.banned);
      if (list.length) {
        setSpots(list);
        setCurrentCity(city.name);
        setSpotId(list[0].id);
        setManualSpotId(list[0].id); // 手动选城市 → 临时覆盖 GPS，下次定位再回到 GPS
      } else {
        showToast('该城市暂无可用钓点', 'error');
      }
    } catch (e) { showToast(e.message, 'error'); }
    finally { setLoadingCity(false); }
  };

  // 搜索城市（地理编码，支持不在内置列表的城市）
  const searchCity = async (e) => {
    e.preventDefault();
    const name = citySearch.trim();
    if (!name) return;
    setLoadingCity(true);
    try {
      const d = await api.geocode(name);
      if (d.results && d.results.length) {
        pickCity(d.results[0]);
      } else {
        // 地理编码无结果时，降级匹配内置城市列表（中文覆盖更全）
        const local = cities.find((c) => c.name.includes(name) || name.includes(c.name));
        if (local) pickCity(local);
        else showToast('未找到该城市', 'error');
      }
    } catch (err) { showToast(err.message, 'error'); }
    finally { setLoadingCity(false); }
  };

  useEffect(() => {
    if (!geoReady) return; // 等定位链路定局，避免先发一次默认坐标请求造成闪烁
    (async () => {
      setLoading(true);
      const base = { date: today, species, days: 15 };
      // 优先级：手动选点 > GPS 坐标 > 默认 spotId
      const params = manualSpotId
        ? { ...base, spotId: manualSpotId }
        : hasGps
          ? { ...base, lng: activeLoc.lng, lat: activeLoc.lat, waterType: methodWaterType(method), cityName: regionLabelText(region) }
          : { ...base, spotId };
      try {
        let data;
        try {
          data = await api.forecast(params);
        } catch (geoErr) {
          // 坐标模式失败 → 降级回 spotId 模式，保证永远有指数
          if (hasGps && !manualSpotId) data = await api.forecast({ ...base, spotId });
          else throw geoErr;
        }
        setForecast(data);
      } catch (e) { showToast(e.message, 'error'); }
      finally { setLoading(false); }
    })();
  }, [spotId, species, today, showToast, geoReady, manualSpotId, hasGps, activeLoc.lng, activeLoc.lat, region, method]);

  // —— 把首页的生效位置同步为全站地区数据源（UI/交互零改动）——
  // 优先级与上面的 forecast 完全一致：手动选点 > GPS 坐标 > 默认 spotId，
  // 这样天气/推理/地图/我的/发布页会跟着首页的定位或城市切换一起变。
  useEffect(() => {
    if (!geoReady) return;
    if (manualSpotId) {
      const hasSpotCoord = Number.isFinite(Number(spot?.lng)) && Number.isFinite(Number(spot?.lat));
      const cityLabel = spot?.city || currentCity || '';
      const regionObj = { province: spot?.province || '', city: cityLabel, district: spot?.district || '', street: '' };
      setLocation({
        spotId: manualSpotId,
        lng: hasSpotCoord ? Number(spot.lng) : null,
        lat: hasSpotCoord ? Number(spot.lat) : null,
        waterType: methodWaterType(method),
        cityName: cityLabel,
        region: regionObj,
        label: [cityLabel, spot?.name].filter(Boolean).join('·') || '当前钓点',
        source: 'manual',
      });
    } else if (hasGps) {
      const label = regionLabelText(region) || '当前位置';
      setLocation({
        spotId: null,
        lng: activeLoc.lng,
        lat: activeLoc.lat,
        waterType: methodWaterType(method),
        cityName: label,
        region,
        label,
        source: 'gps',
      });
    } else {
      setLocation({ spotId: 1, waterType: methodWaterType(method), cityName: '杭州市', region: null, label: '千岛湖', source: 'default' });
    }
  }, [geoReady, manualSpotId, hasGps, activeLoc.lng, activeLoc.lat, region, method, currentCity, spot?.city, spot?.name, setLocation]);

  useEffect(() => {
    api.catches({ page: 1, pageSize: 8 }).then((d) => setCatches(d.items)).catch(() => {});
  }, []);

  useEffect(() => {
    if (method !== 'sea') return;
    api.tide(today).then(setTide).catch(() => setTide(null));
  }, [method, today]);

  const speciesOptions = useMemo(
    () => speciesList.filter((s) => s.category === methodCfg.cat),
    [speciesList, methodCfg]
  );

  useEffect(() => {
    if (speciesOptions.length && !speciesOptions.some((s) => s.species === species)) {
      setSpecies(speciesOptions[0].species);
    }
  }, [speciesOptions, species]);

  const hourly = forecast?.hourly || [];
  const cur = hourly[nowHour] || hourly[0];
  const topHour = useMemo(
    () => hourly.reduce((a, b) => (b.score > a.score ? b : a), hourly[0] || { score: 0 }),
    [hourly]
  );
  const bw = forecast?.bestWindow;
  const p3h = cur && hourly[Math.max(0, nowHour - 3)];
  const pDelta = cur && p3h ? Math.round((cur.pressure - p3h.pressure) * 10) / 10 : 0;
  const wDelta = cur && hourly[Math.max(0, nowHour - 3)]
    ? Math.round((cur.waterTemp - hourly[Math.max(0, nowHour - 3)].waterTemp) * 10) / 10 : 0;
  // v1.1：优先取后端模型日分（score），回退旧字段确保兼容
  const score = Math.round(forecast?.score ?? bw?.avgScore ?? topHour.score ?? 0);
  const segments = useMemo(() => goldenWindows(hourly), [hourly]);
  const shownCatches = useMemo(() => dedupeByImage(catches, 4), [catches]);

  const nearby = useMemo(() => {
    const list = [...spots];
    if (method === 'pond') {
      list.sort((a, b) => (b.waterType === '黑坑' ? 1 : 0) - (a.waterType === '黑坑' ? 1 : 0));
    }
    return list.filter((s) => s.distance != null).sort((a, b) => a.distance - b.distance).slice(0, 4);
  }, [spots, method]);

  /** 本地热门鱼种：避开渔获卡已用过的标本图，优先展示已有写实图的常见淡水鱼 */
  const hotSpecies = useMemo(() => {
    const used = new Set(shownCatches.map((c) => resolveFishImage(c.fishSpecies)).filter(Boolean));
    const common = ['鳙鱼', '草鱼', '鳊鱼', '乌鳢', '黄颡鱼', '鲶鱼', '鲫鱼', '翘嘴鲌'];
    const pool = FISH_ATLAS.filter((f) => f.group === 'freshwater' && f.img && !used.has(f.img));
    pool.sort((a, b) => {
      const ai = common.indexOf(a.name), bi = common.indexOf(b.name);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
    return pool.slice(0, 3).map((f) => ({ species: f.name, img: f.img }));
  }, [shownCatches]);

  const rating = (r) => (r === 1 ? '5.0' : r === 2 ? '4.8' : '4.5');

  const quad = (() => {
    if (!cur) return [];
    const windCell = { icon: 'wind', label: '风力', value: windLevel(cur.windSpeed), unit: '级', sub: `${cur.windDir}风 ${Math.round(cur.windSpeed)}m/s` };
    const pressureCell = { icon: 'gauge', label: '气压', value: `${Math.round(cur.pressure)}`, unit: 'hPa', sub: `${pDelta >= 0 ? '↑' : '↓'} ${Math.abs(pDelta)} hPa`, subColor: pDelta >= 0 ? 'var(--q-up)' : 'var(--q-down)' };
    const tempCell = { icon: 'thermo', label: '气温', value: `${Math.round(cur.temp)}`, unit: '℃', sub: `体感 ${Math.round(cur.temp - 1)}℃` };
    const waterCell = { icon: 'water', label: '水温', value: `${cur.waterTemp?.toFixed?.(1) ?? '--'}`, unit: '℃', sub: `${wDelta >= 0 ? '↑' : '↓'} ${Math.abs(wDelta)}℃`, subColor: wDelta >= 0 ? 'var(--q-up)' : 'var(--q-down)' };
    const o2Cell = { icon: 'drop', label: '溶氧', value: cur.dissolvedOxygen?.toFixed?.(1) ?? '--', unit: 'mg/L', sub: '光合估算' };
    if (method === 'sea') return [windCell, { icon: 'water', label: '浪高', value: '0.4', unit: 'm', sub: '近岸平稳' }, { icon: 'clock', label: '潮汐', value: tideLabel(tide), unit: '', sub: tideSub(tide) }, waterCell];
    if (method === 'lure') return [waterCell, windCell, pressureCell, o2Cell];
    if (method === 'pond') return [tempCell, windCell, pressureCell, waterCell];
    return [tempCell, windCell, pressureCell, waterCell];
  })();

  if (loading && !forecast) return <div className="page hx-home"><Spinner /></div>;

  return (
    <div className="page hx-home">
      {/* ---------- Hero ---------- */}
      <div className="hx-hero">
        {/* 背景随顶部钓法 type 切换，交叉淡入；有视频的钓法播放无水印动态背景，其余用静态图 */}
        <AnimatePresence initial={false}>
          <motion.div
            key={method}
            className="hx-hero-bg"
            style={{ '--hero-img': `url(${HERO_BG[method] || HERO_BG.freshwater})` }}
            initial={{ opacity: 0, scale: 1.045 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.62, ease: [0.22, 1, 0.36, 1] }}
            aria-hidden="true"
          >
            {!reduce && HERO_VIDEO[method] && (
              <HeroVideo src={HERO_VIDEO[method]} poster={HERO_BG[method]} />
            )}
          </motion.div>
        </AnimatePresence>
        <div className="hx-hero-veil" aria-hidden="true" />

        <div className="hx-top">
          <div style={{ minWidth: 0 }}>
            <div className="hx-brand">钓鱼佬<sup>ANGLER</sup></div>
            <button className="hx-loc" onClick={() => setSpotPicker(true)} style={{ maxWidth: 210 }}>
              <Icon name="pin" size={11} strokeWidth={1.8} />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hasGps && !manualSpotId && region
                ? `${region.city || region.province || '当前位置'} · ${region.district || region.street || '当前区域'}`
                : `${spot?.city || '杭州市'} · ${spot?.name || '千岛湖'}`}</span>
            </button>
          </div>
          <div style={{ flex: 1 }} />
          <div style={{ textAlign: 'right', marginRight: 2, marginTop: 3 }}>
            <div className="p-eyebrow" style={{ color: 'rgba(255,255,255,.42)' }}>{weekdayEn()}</div>
            <div style={{ fontFamily: 'var(--font-num)', fontSize: 11, color: 'rgba(255,255,255,.7)', marginTop: 2, letterSpacing: '.04em' }}>{dateEn()}</div>
          </div>
          <button className="hx-icon-btn" onClick={() => setNoticeSheet(true)} aria-label="通知">
            <Icon name="bell" size={17} />
          </button>
        </div>

        <div className="hx-method">
          {METHODS.map((m) => (
            <button key={m.key} className={`hx-method-item ${method === m.key ? 'active' : ''}`} onClick={() => { setMethod(m.key); setSpecies(m.defaultSpecies); }}>
              <span className="m-cn">{m.label}</span>
              <span className="m-en">{m.en}</span>
              {method === m.key && <i />}
            </button>
          ))}
        </div>

        <div className="hx-score">
          <div className="hx-score-num"><AnimatedNumber value={score} /><span>/100</span></div>
          <div className="hx-score-side">
            <div className="hx-level"><i className="hx-level-dot" />{scoreTitle(score)}</div>
            <div className="hx-score-sub">城市实时{methodCfg.label}指数 · {hasGps && !manualSpotId && region
              ? (region.district || region.city || '当前位置').slice(0, 6)
              : (spot?.name?.slice(0, 6) || '千岛湖')}</div>
          </div>
        </div>

        <p className="hx-advice">{forecast?.advice || '正在解析今日钓况…'}</p>

        <div className="hx-golden">
          <div className="hx-golden-head">
            <span className="hx-golden-label">GOLDEN <em>黄金窗口</em></span>
            <button className="hx-vip-mini" onClick={() => setVipSheet(true)}>
              <Icon name="gem" size={11} /> 15天
            </button>
          </div>
          <div className="hx-golden-pills">
            {segments.length > 0
              ? segments.map((s) => <span key={s.startH} className="hx-golden-pill">{hh(s.startH)}:00 – {hh(s.endH)}:00</span>)
              : <span className="hx-golden-pill">--</span>}
          </div>
        </div>
      </div>

      {/* ---------- 浅色面板 ---------- */}
      <div className="hx-panel">
        <div className="hx-panel-inner">
          <div className="hx-quad">
            {quad.map((q) => (
              <div key={q.label} className="hx-quad-cell">
                <div className="hx-quad-label">
                  <Icon name={q.icon} size={11} strokeWidth={1.9} />
                  {q.label}
                </div>
                <div className="hx-quad-value">{q.value}<small>{q.unit}</small></div>
                {q.sub && <div className="hx-quad-sub" style={{ color: q.subColor }}>{q.sub}</div>}
              </div>
            ))}
          </div>

          <div className="hx-quick">
            <QuickBtn icon="camera" label="记渔获" dark onClick={onPublish} />
            <QuickBtn icon="water" label={method === 'sea' ? '潮汐表' : '江河水位'} onClick={() => setWaterSheet(true)} />
            <QuickBtn icon="book" label="我的图鉴" onClick={onOpenAtlas} />
            <QuickBtn icon="tank" label="赛博鱼缸" onClick={onNavigateToProfile} />
            <QuickBtn icon="filter" label="全部" onClick={onNavigateToCommunity} />
          </div>

          {/* 鱼情推理 · 开源混合引擎入口 */}
          <button className="rs-entry" onClick={() => onOpenReasoning && onOpenReasoning()}>
            <span className="rs-entry-ico"><Icon name="target" size={20} strokeWidth={1.8} /></span>
            <span className="rs-entry-txt">
              <span className="rs-entry-en">HYBRID REASONER · 鱼情推理</span>
              <span className="rs-entry-cn">今日鱼情，如何推断</span>
              <span className="rs-entry-sub">气象 → 地理 → 水域 · 三层可解释推理链</span>
            </span>
            <Icon name="right" size={18} className="rs-entry-arrow" />
          </button>

          {/* 鱼种图鉴 · 写实标本入口 */}
          <button className="rs-entry-line" style={{ marginTop: 10, marginBottom: 0 }} onClick={() => onOpenAtlas && onOpenAtlas()}>
            <span className="rs-el-ico"><Icon name="book" size={18} strokeWidth={1.7} /></span>
            <div>
              <b>鱼种图鉴 · {FISH_ATLAS.length} 种写实标本</b>
              <em>FISH ATLAS · ILLUSTRATED</em>
            </div>
            <Icon name="right" size={16} />
          </button>

          {/* 最新渔获 */}
          <div className="p-sec-head" style={{ marginTop: 20 }}>
            <div className="p-sec-title">最新渔获 <em>LATEST</em></div>
            <button className="p-more" onClick={onNavigateToCommunity}>更多渔获 <Icon name="right" size={11} /></button>
          </div>
          <div className="catch-grid">
            {shownCatches.map((c, idx) => (
              <article key={c.id} className="catch-card" onClick={onNavigateToCommunity}>
                <FishArt species={c.fishSpecies} height={126} seed={idx}>
                  <div className="catch-user">
                    <span className="catch-avatar">{(c.nickname || '钓')[0]}</span>
                    {c.nickname || '钓友'}
                  </div>
                  <div className="catch-likes">
                    <Icon name="heart" size={9} strokeWidth={2} />{c.likesCount ?? 0}
                  </div>
                </FishArt>
                <div className="catch-body">
                  <div className="catch-line">
                    <span className="catch-name">{c.fishSpecies || '渔获'}</span>
                    {c.weightKg != null && <span className="catch-weight">{c.weightKg}<small>kg</small></span>}
                  </div>
                  <div className="catch-meta">
                    <Icon name="clock" size={9} strokeWidth={2} />{timeAgo(c.createdAt)}
                    <span style={{ opacity: .5 }}>·</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.spotName || '千岛湖'}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* 本地热门鱼种 */}
          <div className="p-sec-head" style={{ marginTop: 20 }}>
            <div className="p-sec-title">本地热门鱼种 <em>杭州市</em></div>
            <button className="p-more" onClick={onOpenAtlas}>鱼种百科 <Icon name="right" size={11} /></button>
          </div>
          <div className="species-strip">
            {hotSpecies.map((s) => (
              <button key={s.species} className="species-card" onClick={onOpenAtlas}>
                <div className="species-art" style={{ background: 'linear-gradient(160deg, #1a3329, #0b1813)' }}>
                  {(s.img || resolveFishImage(s.species)) ? (
                    <img className="species-photo" src={s.img || resolveFishImage(s.species)} alt={s.species} loading="lazy" />
                  ) : (
                    <>
                      <svg className="species-pending-art" viewBox="0 0 120 58" width="82%" aria-hidden="true">
                        <path d="M22 30c16-15 36-18 51-12 5 2.4 10 5.6 13 9-3 3.4-8 6.6-13 9-15 6-35 3-51-12z" fill="rgba(255,255,255,.34)" />
                        <path d="M22 30 12 40 12 20z" fill="rgba(255,255,255,.34)" />
                        <circle cx="64" cy="26" r="2.1" fill="#fff" opacity=".5" />
                      </svg>
                      <span className="species-pending">SPECIMEN PENDING</span>
                    </>
                  )}
                </div>
                <div className="species-name">{s.species}<em style={{ display: 'flex' }}><Icon name="right" size={11} strokeWidth={1.8} /></em></div>
              </button>
            ))}
          </div>

          {/* TANK 横幅 */}
          <button className="hx-tank" onClick={onNavigateToProfile}>
            <span className="hx-sheen" />
            <div className="hx-tank-kicker">SHOW YOUR TANK</div>
            <div className="hx-tank-title">晒出你的鱼缸</div>
            <div className="hx-tank-sub">按赞领会员 · 记录每一次出钓</div>
            <span className="hx-tank-cta">去参加 <Icon name="right" size={11} /></span>
            <div className="hx-tank-fish"><Icon name="fish" size={46} strokeWidth={1.1} color="rgba(216,248,79,.55)" /></div>
          </button>

          {/* 附近钓点 */}
          <div className="p-sec-head" style={{ marginTop: 20 }}>
            <div className="p-sec-title">{method === 'pond' ? '附近钓场' : '附近钓点'} <em>NEARBY</em></div>
            <button className="p-more" onClick={() => onNavigateToMap()}>更多钓点 <Icon name="right" size={11} /></button>
          </div>
          <div style={{ background: 'var(--surface)', borderRadius: 'var(--r-lg)', border: '1px solid var(--hair)', boxShadow: 'var(--shadow-card)', overflow: 'hidden' }}>
            {nearby.map((s, i) => (
              <button key={s.id} onClick={() => onNavigateToMap(s)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', textAlign: 'left', borderBottom: i === nearby.length - 1 ? 'none' : '1px solid #f2f4ee' }}>
                <div style={{ width: 42, height: 42, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
                  <Icon name="pin" size={18} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                  <div style={{ fontSize: 9.5, color: 'var(--ink-3)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
                    {s.waterType}
                    <span style={{ opacity: .5 }}>·</span>
                    {s.distance ? (s.distance / 1000).toFixed(1) : '--'}km
                    <span style={{ opacity: .5 }}>·</span>
                    <span style={{ color: s.fee?.includes('免费') ? '#4d7c3a' : '#a35322' }}>{s.fee}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 10.5, fontWeight: 700, color: 'var(--ink)' }}>
                  <Icon name="star" size={10} fill="var(--lime-deep)" color="var(--lime-deep)" />{rating(s.reliability)}
                </div>
              </button>
            ))}
            {nearby.length === 0 && <div style={{ padding: '18px 14px', fontSize: 11, color: 'var(--ink-3)' }}>暂无附近钓点数据</div>}
          </div>

          <p style={{ fontSize: 9.5, color: 'var(--ink-3)', lineHeight: 1.8, textAlign: 'center', margin: '18px 0 4px' }}>
            {forecast?.disclaimer || '预测仅供参考，不构成出钓决策保证'} · 请遵守当地禁渔法规
          </p>
        </div>
      </div>

      {/* ---------- Sheets ---------- */}
      <Sheet open={spotPicker} title="切换钓点" onClose={() => setSpotPicker(false)}>
        {/* 城市选择区（仅追加，原钓点列表与交互完全不变） */}
        <div style={{ marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid var(--hair)' }}>
          <div style={{ fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.08em', marginBottom: 8 }}>
            选择城市 · 按当地实时天气计算鱼情
          </div>
          <form onSubmit={searchCity} style={{ display: 'flex', gap: 6, marginBottom: 9 }}>
            <input className="input" value={citySearch} onChange={(e) => setCitySearch(e.target.value)}
              placeholder="搜索城市，如 厦门 / 大理" style={{ flex: 1, height: 34, fontSize: 12 }} />
            <button type="submit" className="p-btn p-btn-dark" style={{ height: 34, padding: '0 14px', fontSize: 12 }}>
              {loadingCity ? '…' : '搜索'}
            </button>
          </form>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 132, overflowY: 'auto' }}>
            {cities.map((c) => (
              <button key={c.cityCode + c.name} onClick={() => pickCity(c)}
                className="chip" style={{
                  padding: '5px 11px', fontSize: 11.5, cursor: 'pointer',
                  background: currentCity === c.name ? 'var(--forest)' : undefined,
                  color: currentCity === c.name ? '#fff' : undefined,
                  borderColor: currentCity === c.name ? 'var(--forest)' : undefined,
                }}>
                {c.name}
              </button>
            ))}
          </div>
        </div>
        {spots.map((s) => (
          <button key={s.id} className="p-card" style={{ width: '100%', textAlign: 'left', display: 'block' }}
            onClick={() => { setSpotId(s.id); setManualSpotId(s.id); setSpotPicker(false); }}>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>{s.name}</div>
            <div style={{ marginTop: 4, fontSize: 10.5, color: 'var(--ink-3)' }}>
              {s.waterType} · 渔获 {s.catchesCount} 条 · {s.fee}
            </div>
          </button>
        ))}
      </Sheet>

      <Sheet open={vipSheet} title="15 天鱼口趋势" onClose={() => setVipSheet(false)}>
        <VipTrend spotId={spotId} species={species} manualSpotId={manualSpotId}
          coords={hasGps ? activeLoc : null} waterType={methodWaterType(method)} cityName={regionLabelText(region)} />
      </Sheet>

      <Sheet open={waterSheet} title={method === 'sea' ? '潮汐表' : '江河水位'} onClose={() => setWaterSheet(false)}>
        {method === 'sea' ? <TidePanel tide={tide} /> : <WaterPanel cur={cur} forecast={forecast} />}
      </Sheet>

      <Sheet open={noticeSheet} title="消息" onClose={() => setNoticeSheet(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[
            ['sparkle', '欢迎回来', `今日${methodCfg.label}指数 ${score} 分，黄金时段已为你标出`],
            ['gem', '会员权益', '开通会员解锁 15 天趋势与 AI 黄金窗口预测'],
            ['book', '图鉴进度', '记录渔获即可点亮鱼种图鉴，集齐有惊喜'],
          ].map(([ic, t, d]) => (
            <div key={t} style={{ display: 'flex', gap: 11, padding: '13px 14px', background: 'var(--surface-2)', borderRadius: 14 }}>
              <Icon name={ic} size={17} style={{ marginTop: 1 }} />
              <div>
                <b style={{ fontSize: 12.5 }}>{t}</b>
                <p style={{ margin: '3px 0 0', fontSize: 10.5, color: 'var(--ink-3)', lineHeight: 1.6 }}>{d}</p>
              </div>
            </div>
          ))}
        </div>
      </Sheet>
    </div>
  );
}

/** 静音循环动态背景：显式设置 muted 保证 iOS Safari 允许自动播放；后台时暂停省电。
 *  解码失败或测试环境无视频后端时自动回退到底层静态图，绝不影响首屏。 */
function HeroVideo({ src, poster }) {
  const ref = useRef(null);
  const [failed, setFailed] = useState(() => !!window.__FA_DISABLE_VIDEO__);
  useEffect(() => {
    if (failed) return;
    const v = ref.current;
    if (!v) return;
    v.muted = true;
    const play = () => { v.play().catch(() => {}); };
    const onVis = () => {
      if (document.visibilityState === 'visible') play();
      else v.pause();
    };
    play();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [src, failed]);
  if (failed) return null;
  return (
    <video
      ref={ref}
      className="hx-hero-video"
      src={src}
      poster={poster}
      autoPlay muted loop playsInline preload="auto"
      onError={() => setFailed(true)}
      aria-hidden="true"
    />
  );
}

function QuickBtn({ icon, label, dark, onClick }) {
  return (
    <button className={`hx-quick-btn ${dark ? 'dark' : ''}`} onClick={onClick}>
      <span className="hx-quick-ico"><Icon name={icon} size={19} strokeWidth={1.75} /></span>
      <span className="hx-quick-lab">{label}</span>
    </button>
  );
}

function nextTide(tide) {
  if (!tide?.tides?.length) return null;
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const parsed = tide.tides
    .map((t) => ({ ...t, mins: Number(t.time.slice(0, 2)) * 60 + Number(t.time.slice(3, 5)) }))
    .filter((t) => !Number.isNaN(t.mins));
  return parsed.find((t) => t.mins >= nowMins) || parsed[0] || null;
}
const tideLabel = (tide) => nextTide(tide)?.type || '--';
const tideSub = (tide) => {
  const n = nextTide(tide);
  return n ? `${n.time} 转${n.type === '高潮' ? '退' : '涨'}` : '';
};

function TidePanel({ tide }) {
  if (!tide) return <Spinner />;
  return (
    <div>
      <p style={{ fontSize: 11, color: 'var(--ink-2)', lineHeight: 1.8, marginBottom: 14 }}>
        {tide.advice || '半日潮模型推算：每日两涨两退，涨潮初段与落潮末段海钓口最佳。'}
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 7 }}>
        {tide.tides.map((e, i) => (
          <div key={i} style={{
            borderRadius: 13, padding: '12px 4px', textAlign: 'center',
            background: e.type === '高潮' ? 'var(--lime-soft)' : 'var(--surface-2)',
            border: `1px solid ${e.type === '高潮' ? '#dcecab' : 'var(--hair)'}`,
          }}>
            <div style={{ fontFamily: 'var(--font-num)', fontSize: 14, fontWeight: 800 }}>{e.time}</div>
            <div style={{ fontSize: 9.5, color: 'var(--ink-3)', marginTop: 3 }}>{e.type}</div>
            <div style={{ fontSize: 9.5, color: 'var(--ink-2)', marginTop: 2 }}>{e.height?.toFixed ? `${e.height.toFixed(1)}m` : e.height}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function WaterPanel({ cur, forecast }) {
  const rain24 = (forecast?.hourly || []).slice(0, 24).reduce((a, h) => a + (h.precip || 0), 0);
  const pDrop = cur ? 1013 - cur.pressure : 0;
  const level = Math.max(0, Math.min(100, Math.round(52 + rain24 * 2.2 + pDrop * 3)));
  const trendWord = level > 60 ? '上涨' : level < 45 ? '回落' : '平稳';
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <div className="p-display" style={{ fontSize: 44 }}>{level}<span style={{ fontSize: 14, color: 'var(--ink-3)', marginLeft: 3 }}>cm</span></div>
        <div className="p-pill p-pill-lime">{trendWord}</div>
      </div>
      <div style={{ height: 8, borderRadius: 5, background: 'var(--surface-2)', marginTop: 14, overflow: 'hidden' }}>
        <div style={{ width: `${level}%`, height: '100%', borderRadius: 5, background: 'linear-gradient(90deg, var(--lime-deep), #6fbf8e)' }} />
      </div>
      <p style={{ fontSize: 10.5, color: 'var(--ink-3)', lineHeight: 1.85, marginTop: 14 }}>
        基于近 24h 降雨量（{rain24.toFixed(1)}mm）与气压变化（{pDrop > 0 ? '-' : '+'}{Math.abs(pDrop).toFixed(1)}hPa）规则推算，仅供参考。
        江河涨水期鱼靠边觅食，水退后 1-2 天口性转稳；持续降雨建议改钓缓流区。
      </p>
    </div>
  );
}

function VipTrend({ spotId, species, manualSpotId, coords, waterType, cityName }) {
  const [trend, setTrend] = useState(null);
  useEffect(() => {
    // 与首页分数同源：手动选点 > GPS 坐标 > 默认 spotId
    const p = manualSpotId
      ? { spotId: manualSpotId }
      : coords
        ? { lng: coords.lng, lat: coords.lat, waterType, cityName }
        : { spotId };
    api.forecast({ ...p, date: todayStr(0), species, days: 15 })
      .then((d) => setTrend(d.dailyTrend))
      .catch(() => setTrend([]));
  }, [spotId, species, manualSpotId, coords?.lng, coords?.lat, waterType, cityName]);

  if (!trend) return <Spinner />;
  const max = Math.max(...trend.map((t) => t.score), 1);
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 5, height: 130, padding: '0 2px' }}>
        {trend.map((t) => (
          <div key={t.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <span style={{ fontFamily: 'var(--font-num)', fontSize: 9, color: t.score >= 82 ? 'var(--ink)' : 'var(--ink-3)' }}>{t.score}</span>
            <div style={{
              width: '100%', borderRadius: 4, height: `${(t.score / max) * 84}px`,
              background: t.score >= 82 ? 'var(--lime-deep)' : t.score >= 68 ? '#b7d478' : '#dfe3d5',
              opacity: t.isVip ? 0.6 : 1,
            }} />
            <span style={{ fontSize: 8, color: 'var(--ink-3)' }}>{t.date.slice(8)}</span>
          </div>
        ))}
      </div>
      <p style={{ fontSize: 10.5, color: 'var(--ink-3)', lineHeight: 1.8, marginTop: 12 }}>
        会员专享：未来 15 天逐日鱼口趋势，提前锁定适合出竿的时间。今天/明天免费查看。
      </p>
    </div>
  );
}

/* ---------- 工具 ---------- */
function weekdayEn() {
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][new Date().getDay()];
}
function dateEn() {
  const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const d = new Date();
  return `${M[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}`;
}
