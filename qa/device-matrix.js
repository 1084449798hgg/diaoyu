const fs = require('fs');
const path = require('path');
const { chromium, webkit } = require('playwright');

/** 多机型双引擎验收矩阵（测试专家）
 *  用法：NODE_PATH=$(npm root -g) node qa/device-matrix.js
 *  可选：ONLY=fold-280,iphone-13-dark node qa/device-matrix.js
 *  产物：qa/shots/*.png + qa/matrix-result.json
 */
const URL = process.env.BASE_URL || fs.readFileSync(path.join(__dirname, '..', 'current-url.txt'), 'utf8').trim();
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const DEVICES = [
  { slug: 'iphone-se',     name: 'iPhone SE (3rd)',   engine: 'webkit',   viewport: { width: 375, height: 667 }, dpr: 2,   note: '小屏极限' },
  { slug: 'iphone-13',     name: 'iPhone 13 / 14',    engine: 'webkit',   viewport: { width: 390, height: 844 }, dpr: 3,   note: '主流基准' },
  { slug: 'iphone-15pm',   name: 'iPhone 15 Pro Max', engine: 'webkit',   viewport: { width: 430, height: 932 }, dpr: 3,   note: '大屏旗舰' },
  { slug: 'android-360',   name: '安卓小屏 360',       engine: 'chromium', viewport: { width: 360, height: 740 }, dpr: 2,   note: '紧凑安卓' },
  { slug: 'android-393',   name: '安卓主流 393',       engine: 'chromium', viewport: { width: 393, height: 873 }, dpr: 3,   note: 'Pixel/国产主流' },
  { slug: 'android-412',   name: '安卓大屏 412',       engine: 'chromium', viewport: { width: 412, height: 915 }, dpr: 2.5, note: '大屏安卓' },
  { slug: 'fold-280',      name: '折叠屏外屏 280',     engine: 'chromium', viewport: { width: 280, height: 653 }, dpr: 2,   note: '超窄屏压力' },
  { slug: 'tablet-768',    name: '平板预览 768',       engine: 'chromium', viewport: { width: 768, height: 1024 }, dpr: 2, note: '桌面壳模式' },
];

const SPECIALS = [
  { slug: 'iphone-13-dark', name: 'iPhone 13 · 深色', engine: 'webkit', viewport: { width: 390, height: 844 }, dpr: 3, colorScheme: 'dark', note: '深色主题' },
  { slug: 'iphone-13-xl',   name: 'iPhone 13 · 特大字', engine: 'webkit', viewport: { width: 390, height: 844 }, dpr: 3, fontScale: 'xlarge', note: 'Dynamic Type' },
  { slug: 'iphone-13-rm',   name: 'iPhone 13 · 减弱动效', engine: 'webkit', viewport: { width: 390, height: 844 }, dpr: 3, reducedMotion: 'reduce', note: '无障碍动效' },
  { slug: 'android-360-dark', name: '安卓小屏 · 深色', engine: 'chromium', viewport: { width: 360, height: 740 }, dpr: 2, colorScheme: 'dark', note: '深色+窄屏' },
];

const ALL = [...DEVICES, ...SPECIALS];

async function openWithLogin(browser, dev, errors) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    viewport: dev.viewport,
    deviceScaleFactor: dev.dpr,
    isMobile: dev.viewport.width < 480,
    hasTouch: dev.viewport.width < 480,
    permissions: ['geolocation'],
    colorScheme: dev.colorScheme || 'light',
    reducedMotion: dev.reducedMotion || 'no-preference',
  });
  await ctx.setGeolocation({ longitude: 113.264, latitude: 23.129 }); // 广州越秀
  // 本沙箱的 Playwright WebKit 构建缺 GStreamer 解码后端，任何 <video>/<audio> 加载媒体都会崩溃；
  // 真机 iOS Safari 支持 H.264 与 mp3，故仅在此测试容器降级为静态背景 + 静音（Chromium 仍实测视频/音效播放）。
  if (dev.engine === 'webkit') {
    await ctx.addInitScript(() => {
      window.__FA_DISABLE_VIDEO__ = true;
      window.__FA_DISABLE_SOUND__ = true;
    });
  }
  if (dev.fontScale) {
    await ctx.addInitScript((s) => {
      localStorage.setItem('fa_font_scale', s);
    }, dev.fontScale);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('#login-phone', { timeout: 20000 });
  await page.fill('#login-phone', '13800138000');
  await page.fill('#login-code', '123456');
  await page.locator('button.p-btn-block').click();
  await page.waitForSelector('.tabbar', { timeout: 45000 });
  await page.waitForSelector('.hx-home', { timeout: 30000 });
  await page.waitForTimeout(3800); // 等 GPS + 逆地理 + forecast
  return { ctx, page };
}

async function metrics(page) {
  return page.evaluate(() => {
    const docOverflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    const activePane = document.querySelector('.app-pane:not(.is-hidden)');
    const visibleContent = activePane ? activePane.firstElementChild : null;
    const pageOverflow = visibleContent ? Math.max(0, visibleContent.scrollWidth - visibleContent.clientWidth) : 0;
    const frame = document.querySelector('.phone-frame');
    const fr = frame ? frame.getBoundingClientRect() : null;
    const border = frame ? (parseFloat(getComputedStyle(frame).borderBottomWidth) || 0) : 0;
    const tabbar = document.querySelector('.tabbar');
    const tr = tabbar ? tabbar.getBoundingClientRect() : null;
    const visibleCount = [...document.querySelectorAll('.app-pane:not(.is-hidden) > *')]
      .filter((el) => el.getBoundingClientRect().width > 0).length;
    return {
      docOverflow, pageOverflow, border,
      frameWidth: fr ? Math.round(fr.width) : 0,
      tabbarBottomGap: (fr && tr) ? Math.round((fr.y + fr.height - border) - (tr.y + tr.height)) : null,
      visiblePages: visibleCount,
      tabInd: document.querySelectorAll('.tab-ind').length,
    };
  });
}

async function checkDevice(browser, dev) {
  const errors = [];
  const result = {
    slug: dev.slug, name: dev.name, engine: dev.engine,
    viewport: dev.viewport, dpr: dev.dpr, note: dev.note,
    shots: [], checks: {}, errors: [], status: 'PASS',
  };
  let ctx;
  try {
    ({ ctx } = await openWithLogin(browser, dev, errors));
    const page = ctx.pages()[0];

    // 首页
    const m0 = await metrics(page);
    const score = (await page.locator('.hx-score-num').first().innerText().catch(() => '')).replace(/\s/g, '');
    const loc = (await page.locator('.hx-loc span').first().innerText().catch(() => '')).replace(/\s/g, '');
    result.loc = loc;
    result.score = score;
    result.checks.homeData = /^\d+\/100$/.test(score) && !score.startsWith('0/');
    result.checks.locationLinked = loc.includes('广州');
    result.checks.homeOverflow = m0.docOverflow <= 1 && m0.pageOverflow <= 1;
    result.checks.tabIndicator = m0.tabInd === 1;
    result.checks.tabbarAnchored = m0.tabbarBottomGap != null && Math.abs(m0.tabbarBottomGap) <= 2;
    result.m0 = m0;
    await page.screenshot({ path: path.join(OUT, `${dev.slug}-home.png`) });
    result.shots.push('home');

    // 5 Tab 巡检
    const tabNames = ['天气', '钓友圈', '地图', '我的', '首页'];
    const tabOverflow = [];
    for (const t of tabNames) {
      await page.locator(`.tabbar-item`).filter({ hasText: t }).click();
      await page.waitForTimeout(t === '天气' ? 2800 : 650);
      const m = await metrics(page);
      if (m.docOverflow > 1 || m.pageOverflow > 1 || m.visiblePages !== 1) {
        tabOverflow.push(`${t}(doc:${m.docOverflow},page:${m.pageOverflow},pages:${m.visiblePages})`);
      }
      if (t === '天气') {
        const wx = (await page.locator('.wx-locline span').first().innerText().catch(() => '')).replace(/\s/g, '');
        result.weatherLoc = wx;
        result.checks.weatherLinked = wx.includes('广州');
        await page.screenshot({ path: path.join(OUT, `${dev.slug}-weather.png`) });
        result.shots.push('weather');
      }
      if (t === '我的') {
        await page.screenshot({ path: path.join(OUT, `${dev.slug}-profile.png`) });
        result.shots.push('profile');
      }
    }
    result.checks.tabOverflow = tabOverflow.length === 0;
    result.tabOverflowDetail = tabOverflow;

    // Sheet 吸底 + 覆盖 TabBar
    await page.locator('.hx-loc').first().click();
    await page.waitForSelector('.sheet', { timeout: 15000 });
    await page.waitForFunction(() => {
      const sh = document.querySelector('.sheet');
      if (!sh) return false;
      const t = getComputedStyle(sh).transform;
      return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)';
    }, { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(250);
    const sheetGeo = await page.evaluate(() => {
      const frame = document.querySelector('.phone-frame');
      const fr = frame.getBoundingClientRect();
      const border = parseFloat(getComputedStyle(frame).borderBottomWidth) || 0;
      const sh = document.querySelector('.sheet').getBoundingClientRect();
      const mask = document.querySelector('.sheet-mask').getBoundingClientRect();
      return {
        bottomGap: Math.round((fr.y + fr.height - border) - (sh.y + sh.height)),
        coversTabbar: mask.bottom >= fr.bottom - border - 2,
        sheetWidth: Math.round(sh.width),
        frameInnerWidth: Math.round(fr.width - border * 2),
      };
    });
    result.sheetGeo = sheetGeo;
    result.checks.sheetBottom = Math.abs(sheetGeo.bottomGap) <= 2;
    result.checks.sheetCoversTabbar = sheetGeo.coversTabbar;
    await page.screenshot({ path: path.join(OUT, `${dev.slug}-sheet.png`) });
    result.shots.push('sheet');
    await page.locator('.sheet button.muted:has-text("关闭")').first().click().catch(() => {});
    await page.waitForTimeout(400);

    // 全屏页 + 左缘跟手返回（仅触屏机型）
    if (dev.viewport.width < 480) {
      const rs = page.locator('button.rs-entry:visible').first();
      if (await rs.count()) {
        await rs.click();
        await page.waitForSelector('.app-layer', { timeout: 15000 });
        await page.waitForTimeout(900);
        const layer = await page.locator('.app-layer').boundingBox();
        if (dev.reducedMotion === 'reduce') {
          // 减弱动效模式有意禁用边缘手势，改验返回按钮可用
          await page.locator('.rs-back').first().click();
          await page.waitForTimeout(500);
        } else if (layer) {
          const y = layer.y + 180;
          await page.mouse.move(layer.x + 8, y);
          await page.mouse.down();
          for (let i = 1; i <= 7; i++) {
            await page.mouse.move(layer.x + 8 + i * 22, y);
            await page.waitForTimeout(18);
          }
          await page.mouse.up();
          await page.waitForTimeout(900);
        }
        result.checks.backNavigation = (await page.locator('.app-layer').count()) === 0;
      } else {
        result.checks.backNavigation = null;
      }
    } else {
      result.checks.backNavigation = null;
    }

    result.errors = errors;
    result.checks.zeroErrors = errors.length === 0;
    result.status = Object.values(result.checks).every((v) => v === true || v === null) ? 'PASS' : 'ISSUE';
  } catch (e) {
    result.status = 'ERROR';
    result.errors = [...errors, 'script: ' + String(e.message).slice(0, 200)];
  } finally {
    if (ctx) await ctx.close().catch(() => {});
  }
  console.log(`[${result.status}] ${dev.name} | 分数:${result.score || '-'} | 地区:${result.loc || '-'} | 溢出:${result.m0 ? result.m0.docOverflow : '-'}/${result.m0 ? result.m0.pageOverflow : '-'} | Sheet底差:${result.sheetGeo ? result.sheetGeo.bottomGap : '-'} | 错误:${result.errors.length}`);
  if (result.errors.length) console.log('    ', result.errors.slice(0, 3).join(' | '));
  return result;
}

(async () => {
  const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
  const results = [];
  for (const engine of ['webkit', 'chromium']) {
    const targets = ALL.filter((d) => d.engine === engine && (!ONLY || ONLY.includes(d.slug)));
    if (!targets.length) continue;
    const browser = await (engine === 'webkit' ? webkit : chromium).launch({ headless: true });
    for (const dev of targets) {
      results.push(await checkDevice(browser, dev));
    }
    await browser.close();
  }
  const outFile = ONLY
    ? path.join(__dirname, 'matrix-partial.json')
    : path.join(__dirname, 'matrix-result.json');
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
  const pass = results.filter((r) => r.status === 'PASS').length;
  console.log(`\n=== 汇总: ${pass}/${results.length} PASS ===`);
})().catch((e) => { console.error('MATRIX FAILED:', e.message); process.exit(1); });
