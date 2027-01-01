const fs = require('fs');
const { chromium, webkit } = require('playwright');
const URL = process.env.BASE_URL || fs.readFileSync('/workspace/fishing-app/current-url.txt', 'utf8').trim();

function loginAndGotoMap(page, gps) {
  return (async () => {
    await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForSelector('#login-phone', { timeout: 20000 });
    await page.fill('#login-phone', '13800138000');
    await page.fill('#login-code', '123456');
    await page.locator('button.p-btn-block').click();
    await page.waitForSelector('.tabbar', { timeout: 45000 });
    await page.waitForTimeout(2500);
    await page.locator('.tabbar-item').filter({ hasText: '地图' }).click();
    await page.waitForTimeout(3500);
  })();
}

async function run(engine, withGps) {
  const label = `${engine}/${withGps ? 'GPS' : '无定位'}`;
  const b = await (engine === 'webkit' ? webkit : chromium).launch({ headless: true });
  const opts = {
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  };
  if (withGps) opts.permissions = ['geolocation'];
  const ctx = await b.newContext(opts);
  if (withGps) await ctx.setGeolocation({ longitude: 113.264, latitude: 23.129 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const popups = [];
  ctx.on('page', (p) => {
    if (p !== page) popups.push(p.url());
  });

  console.log(`\n=== ${label} ===`);
  await loginAndGotoMap(page, withGps);

  // 点第一个 marker 打开钓点详情
  const marker = page.locator('svg g[style*="cursor: pointer"]').first();
  const markerCount = await marker.count();
  console.log('marker 数:', markerCount);
  if (!markerCount) {
    console.log('FAIL: 无 marker | JS错误:', errs.slice(0, 3));
    console.log('SVG 片段:', (await page.locator('svg').first().innerHTML().catch(() => '无svg')).slice(0, 400));
    console.log('页面文本:', (await page.locator('.app-pane:not(.is-hidden)').first().innerText().catch(() => '')).slice(0, 200).replace(/\s+/g, ' '));
    await b.close();
    return;
  }
  await marker.click({ force: true });
  await page.waitForSelector('.sheet', { timeout: 15000 });
  await page.waitForTimeout(500);
  const detailText = (await page.locator('.sheet').innerText()).replace(/\s+/g, ' ').slice(0, 90);
  console.log('详情卡:', detailText);

  // 点「导航前往」
  await page.locator('.sheet button:has-text("导航前往")').first().click();
  await page.waitForTimeout(1200);
  const navText = (await page.locator('.sheet').innerText()).replace(/\s+/g, ' ');
  console.log('导航弹窗:', navText.slice(0, 220));
  const apps = await page.locator('.sheet button:has-text("地图")').allInnerTexts();
  console.log('地图应用:', apps.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | '));
  console.log('出行方式滑块:', await page.locator('.sheet span[style*="inset: 0"]').count());

  // Sheet 吸底检查
  const geo = await page.evaluate(() => {
    const frame = document.querySelector('.phone-frame');
    const fr = frame.getBoundingClientRect();
    const border = parseFloat(getComputedStyle(frame).borderBottomWidth) || 0;
    const sh = document.querySelector('.sheet').getBoundingClientRect();
    return Math.round((fr.y + fr.height - border) - (sh.y + sh.height));
  });
  console.log('Sheet 吸底偏差:', geo, 'px');

  // 切步行
  const walkBtn = page.locator('.sheet button:has-text("步行")').first();
  if (await walkBtn.count()) {
    await walkBtn.click();
    await page.waitForTimeout(400);
  }

  // 先测复制坐标兜底
  const copyBtn = page.locator('.mp-nav-copy');
  console.log('复制坐标按钮:', await copyBtn.count());
  if (await copyBtn.count()) {
    await copyBtn.click();
    await page.waitForTimeout(400);
    console.log('复制反馈:', (await page.locator('.toast, [class*="toast"]').first().innerText().catch(() => '')).slice(0, 60));
  }

  // 点高德，捕获新窗口 URL
  await page.locator('.sheet button:has-text("高德地图")').first().click();
  await page.waitForTimeout(1500);
  console.log('唤起后当前页 URL 未变:', page.url().replace(/\/$/, '') === URL.replace(/\/$/, ''), '| 当前页:', page.url());
  console.log('新窗口 URL:', popups[0] || '(未捕获)');
  if (popups[0]) {
    const u = new globalThis.URL(popups[0]);
    const hasFakeOrigin = /from=113\.05|origin=29\.6/.test(popups[0]);
    console.log('跳转后参数: from=', u.searchParams.get('from') ?? u.searchParams.get('from[lnglat]') ?? u.searchParams.get('saddr'), '| to=', u.searchParams.get('to') ?? u.searchParams.get('to[lnglat]') ?? u.searchParams.get('daddr'), '| mode=', u.searchParams.get('mode') ?? u.searchParams.get('type'));
    console.log('含写死千岛湖假起点:', hasFakeOrigin);
  }

  console.log('JS 错误数:', errs.length, errs.slice(0, 2));
  await b.close();
}

(async () => {
  await run('chromium', true);
  await run('chromium', false);
  await run('webkit', true);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
