// 拼图（公开部位框选 → 拼接 PNG）专项页上实测，不参与 Docker 镜像。
// 用法：先启动站点（默认 http://127.0.0.1:4173），再 `node puzzle-check.mjs`
// 覆盖：
//  P1 缺帧/缺框逐项指出
//  P2 两栏框选后成功生成 PNG（格式、尺寸=两框宽之和+缝、像素确实来自框内）
//  P3 改框后重新生成：尺寸变化、历史新增、预览/下载指向最新
//  P4 生成进行中换片：任务不中断且用的是点击瞬间的画面与选框
//  P5 生成进行中拖时间轴不影响任务
//  P6 生成失败后保留已可下载的图；恢复后可再次成功
//  P7 换片清除该栏选框（需重选才能再生成）
//  P8 清除选框按钮与就绪芯片联动
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const results = [];
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  results.push({ name, ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitLiveFrames(page, col, minNo = 3, timeout = 15000) {
  await page.waitForFunction(
    ({ col, minNo }) => {
      const el = document.querySelector(`[data-testid="live-frame-${col}"]`);
      const m = el?.textContent?.match(/#(\d+)/);
      return m && Number(m[1]) >= minNo;
    },
    { col, minNo },
    { timeout },
  );
}

async function setTimeline(page, value) {
  await page.locator('[data-testid="timeline"]').evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await sleep(60);
}

/** 在对照画布上按“画布像素比例坐标”拖出一个框。 */
async function drawCrop(page, col, x1Pct, y1Pct, x2Pct, y2Pct) {
  const box = await page.locator(`[data-testid="crop-layer-${col}"]`).boundingBox();
  await page.mouse.move(box.x + box.width * x1Pct, box.y + box.height * y1Pct);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x2Pct, box.y + box.height * y2Pct, { steps: 6 });
  await page.mouse.up();
  await sleep(60);
}

async function cropInfo(page, col) {
  return page.locator(`section[data-column-id="${col}"]`).evaluate((sec) => ({
    ready: sec.dataset.cropReady,
    rect: (() => {
      const r = sec.querySelector('[data-testid^="crop-rect-"]');
      if (!r || r.hidden) return null;
      return {
        left: r.style.left, top: r.style.top, width: r.style.width, height: r.style.height,
      };
    })(),
  }));
}

async function frameNoOf(page, col) {
  return Number(await page.locator(`[data-testid="frame-no-${col}"]`).getAttribute('data-frame-no'));
}

async function waitStatus(page, re, timeout = 8000) {
  await page.waitForFunction(
    (pattern) => new RegExp(pattern).test(document.querySelector('[data-testid="puzzle-status"]')?.textContent || ''),
    re.source,
    { timeout },
  );
}

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="live-canvas-a"]', { timeout: 15000 });
  await waitLiveFrames(page, 'a', 5);
  await waitLiveFrames(page, 'b', 5);

  // ---------- P1 未留片：两栏都缺帧，生成被拒并指出缺什么 ----------
  await page.locator('[data-testid="puzzle-generate"]').click();
  const status1 = await page.locator('[data-testid="puzzle-status"]').textContent();
  check('P1 两栏未留片时拒绝生成并分别指出缺帧', /A 栏缺帧/.test(status1) && /B 栏缺帧/.test(status1), status1);
  check('P1 就绪芯片标记为未就绪',
    (await page.locator('[data-testid="puzzle-ready-a"]').getAttribute('data-ready')) === 'false' &&
    (await page.locator('[data-testid="puzzle-ready-b"]').getAttribute('data-ready')) === 'false');

  // 两栏留片，拖到出帧位置
  await page.locator('[data-testid="save-btn-a"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-column-id="a"]')?.dataset.clipId != null);
  await sleep(150);
  await page.locator('[data-testid="save-btn-b"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-column-id="b"]')?.dataset.clipId != null);
  await setTimeline(page, -600);
  await page.waitForFunction(
    () => document.querySelector('section[data-column-id="a"]')?.dataset.scrubBlank === 'false' &&
          document.querySelector('section[data-column-id="b"]')?.dataset.scrubBlank === 'false',
  );

  // ---------- P1b 有帧无框：指出未选框 ----------
  await page.locator('[data-testid="puzzle-generate"]').click();
  const status2 = await page.locator('[data-testid="puzzle-status"]').textContent();
  check('P1 有帧但未选框时拒绝生成并指出未选框', /A 栏.*未选框/.test(status2) && /B 栏.*未选框/.test(status2), status2);

  // 只框 A：B 仍缺框
  await drawCrop(page, 'a', 0.1, 0.2, 0.45, 0.75);
  const cropA = await cropInfo(page, 'a');
  check('P1 A 栏拖框成功（出现矩形且标记就绪）', cropA.ready === 'true' && cropA.rect !== null, JSON.stringify(cropA.rect));
  await page.locator('[data-testid="puzzle-generate"]').click();
  const status3 = await page.locator('[data-testid="puzzle-status"]').textContent();
  check('P1 仅 A 选框时只指出 B 未选框', !/A 栏/.test(status3) && /B 栏.*未选框/.test(status3), status3);
  check('P1 A 芯片就绪、B 芯片未就绪',
    (await page.locator('[data-testid="puzzle-ready-a"]').getAttribute('data-ready')) === 'true' &&
    (await page.locator('[data-testid="puzzle-ready-b"]').getAttribute('data-ready')) === 'false');

  // 框 B
  await drawCrop(page, 'b', 0.55, 0.3, 0.9, 0.8);
  const cropB = await cropInfo(page, 'b');
  check('P1 B 栏拖框成功', cropB.ready === 'true' && cropB.rect !== null);

  // ---------- P2 成功生成：PNG 格式、尺寸、像素来源 ----------
  const frameA1 = await frameNoOf(page, 'a');
  const frameB1 = await frameNoOf(page, 'b');
  // 从芯片文案读框尺寸（如 “框 224×198”）
  const chipA = await page.locator('[data-testid="puzzle-ready-a"]').textContent();
  const chipB = await page.locator('[data-testid="puzzle-ready-b"]').textContent();
  const mA = chipA.match(/框 (\d+)×(\d+)/);
  const mB = chipB.match(/框 (\d+)×(\d+)/);
  const cwA = Number(mA[1]); const chA = Number(mA[2]);
  const cwB = Number(mB[1]); const chB = Number(mB[2]);

  await page.locator('[data-testid="puzzle-generate"]').click();
  await waitStatus(page, /生成成功/);
  const meta1 = await page.locator('[data-testid="puzzle-meta"]').textContent();
  check('P2 首次生成成功并记录两栏点击时帧号',
    new RegExp(`帧 A #${String(frameA1).padStart(6, '0')} / B #${String(frameB1).padStart(6, '0')}`).test(meta1), meta1);

  const imgInfo = await page.locator('[data-testid="puzzle-preview"]').evaluate(async (img) => {
    const loaded = img.complete && img.naturalWidth > 0
      ? true
      : await new Promise((res) => { img.onload = () => res(true); img.onerror = () => res(false); });
    // 取前若干字节判 PNG 魔数
    const head = await fetch(img.src).then((r) => r.arrayBuffer()).then((buf) =>
      Array.from(new Uint8Array(buf.slice(0, 8))).map((b) => b.toString(16).padStart(2, '0')).join(' '));
    return { loaded, nw: img.naturalWidth, nh: img.naturalHeight, head };
  });
  check('P2 输出为 PNG（魔数 89 50 4e 47）且预览已加载',
    imgInfo.loaded && imgInfo.head.startsWith('89 50 4e 47'), imgInfo.head);
  const expectedW = cwA + 4 + cwB;
  const expectedH = Math.max(chA, chB);
  check('P2 拼贴尺寸 = A 框宽 + 4px 缝 + B 框宽，高度取两框最大值',
    imgInfo.nw === expectedW && imgInfo.nh === expectedH,
    `got ${imgInfo.nw}×${imgInfo.nh}, want ${expectedW}×${expectedH} (frames A#${frameA1} B#${frameB1})`);

  // 像素核验：拼图 A 半区中心像素 == A 对照画布框内中心像素（按真实框宽定位）
  const pixelCheck = await page.evaluate(() => {
    const img = document.querySelector('[data-testid="puzzle-preview"]');
    const probe = (canvasTestid, cropTestid) => {
      const c = document.querySelector(`[data-testid="${canvasTestid}"]`);
      const r = document.querySelector(`[data-testid="${cropTestid}"]`);
      const cw = c.getBoundingClientRect(); const rw = r.getBoundingClientRect();
      const fx = Math.round(((rw.left + rw.width / 2) - cw.left) / cw.width * c.width);
      const fy = Math.round(((rw.top + rw.height / 2) - cw.top) / cw.height * c.height);
      const d = c.getContext('2d').getImageData(fx, fy, 1, 1).data;
      const cropW = Math.round((rw.width / cw.width) * c.width);
      return { px: [d[0], d[1], d[2]], cropW };
    };
    const a = probe('compare-canvas-a', 'crop-rect-a');
    const pc = document.createElement('canvas');
    pc.width = img.naturalWidth; pc.height = img.naturalHeight;
    const pctx = pc.getContext('2d');
    pctx.drawImage(img, 0, 0);
    const ia = pctx.getImageData(Math.round(a.cropW / 2), Math.round(img.naturalHeight / 2), 1, 1).data;
    return { pA: a.px, ia: [ia[0], ia[1], ia[2]] };
  });
  // B 半区单独探针：按真实几何 A 宽 + 4px 缝 + B 半宽定位，避开缝隙
  const pixelCheckB = await page.evaluate(() => {
    const img = document.querySelector('[data-testid="puzzle-preview"]');
    const c = document.querySelector('[data-testid="compare-canvas-b"]');
    const r = document.querySelector('[data-testid="crop-rect-b"]');
    const cw = c.getBoundingClientRect(); const rw = r.getBoundingClientRect();
    const fx = Math.round(((rw.left + rw.width / 2) - cw.left) / cw.width * c.width);
    const fy = Math.round(((rw.top + rw.height / 2) - cw.top) / cw.height * c.height);
    const d = c.getContext('2d').getImageData(fx, fy, 1, 1).data;
    const canvasA = document.querySelector('[data-testid="compare-canvas-a"]');
    const rectA = document.querySelector('[data-testid="crop-rect-a"]');
    const aBox = rectA.getBoundingClientRect(); const aCanvasBox = canvasA.getBoundingClientRect();
    const cropAW = Math.round((aBox.width / aCanvasBox.width) * canvasA.width);
    const pc = document.createElement('canvas');
    pc.width = img.naturalWidth; pc.height = img.naturalHeight;
    const pctx = pc.getContext('2d');
    pctx.drawImage(img, 0, 0);
    const bx = cropAW + 4 + Math.round((img.naturalWidth - cropAW - 4) / 2);
    const out = pctx.getImageData(bx, Math.round(pc.height / 2), 1, 1).data;
    return { src: [d[0], d[1], d[2]], out: [out[0], out[1], out[2]] };
  });
  check('P2 拼图左半像素来自 A 框内',
    !pixelCheck.error && pixelCheck.ia.join(',') === pixelCheck.pA.join(','),
    `out=${pixelCheck.ia} srcA=${pixelCheck.pA}`);
  check('P2 拼图右半像素来自 B 框内',
    pixelCheckB.out.join(',') === pixelCheckB.src.join(','),
    `out=${pixelCheckB.out} srcB=${pixelCheckB.src}`);

  // 下载链接是有效 PNG blob，文件名 .png
  const dlHref = await page.locator('[data-testid="puzzle-download"]').getAttribute('href');
  const dlName = await page.locator('[data-testid="puzzle-download"]').getAttribute('download');
  check('P2 下载链接指向 blob 且文件名以 .png 结尾', /^blob:/.test(dlHref) && /\.png$/.test(dlName), dlName);
  // 真实点击应触发浏览器下载（无残留的点击拦截）
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('[data-testid="puzzle-download"]').click(),
  ]);
  check('P2 点击下载按钮真实触发下载且建议文件名 .png', /\.png$/.test(download.suggestedFilename()), download.suggestedFilename());
  await page.screenshot({ path: join(SHOTS, 'puzzle-01-first-generated.png'), fullPage: true });

  // ---------- P3 改框后重新生成：尺寸变化、历史+1、预览 seq 更新 ----------
  await drawCrop(page, 'a', 0.05, 0.1, 0.6, 0.9); // 更大的 A 框
  const chipA2 = await page.locator('[data-testid="puzzle-ready-a"]').textContent();
  const mA2 = chipA2.match(/框 (\d+)×(\d+)/);
  const cwA2 = Number(mA2[1]); const chA2 = Number(mA2[2]);
  await page.locator('[data-testid="puzzle-generate"]').click();
  await waitStatus(page, /#2.*生成成功|生成成功.*#2/);
  const successCount = await page.locator('[data-testid="puzzle-panel"]').getAttribute('data-success-count');
  const latestSeq = await page.locator('[data-testid="puzzle-panel"]').getAttribute('data-latest-seq');
  check('P3 改框重出后成功数=2 且最新序号=2', successCount === '2' && latestSeq === '2', `count=${successCount} latest=${latestSeq}`);
  const img2 = await page.locator('[data-testid="puzzle-preview"]').evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, seq: img.dataset.seq }));
  check('P3 新图尺寸随新框变化且预览 seq=2',
    img2.seq === '2' && img2.w === cwA2 + 4 + cwB && img2.h === Math.max(chA2, chB),
    JSON.stringify(img2));
  const histItems = await page.locator('[data-testid^="puzzle-history-item-"]').count();
  check('P3 历史记录列出 2 条且 #2 标记为最新',
    histItems === 2 && (await page.locator('[data-testid="puzzle-history-item-2"]').getAttribute('class'))?.includes('is-latest'));
  const dlHref2 = await page.locator('[data-testid="puzzle-download"]').getAttribute('href');
  check('P3 下载链接已切换到最新图（blob 地址变化）', dlHref2 !== dlHref);

  // ---------- P4 生成进行中换片：任务用点击瞬间画面，完成后正常成功 ----------
  await page.evaluate(() => { window.__puzzleTest.delayMs = 900; });
  const frameABefore = await frameNoOf(page, 'a');
  await page.locator('[data-testid="puzzle-generate"]').click();
  await sleep(150); // 任务已入队、正在延迟中
  const working = await page.locator('[data-testid="puzzle-panel"]').getAttribute('data-working');
  check('P4 生成期间面板处于 working 态且按钮仍可再次点击',
    working === 'true' && (await page.locator('[data-testid="puzzle-generate"]').isEnabled()));
  // 生成中换 A 片：A 选框被清除、对照帧切换，但任务 #3 已持有点击瞬间快照
  await page.waitForSelector('[data-testid="save-btn-a"]:not([disabled])', { timeout: 5000 });
  await page.locator('[data-testid="save-btn-a"]').click();
  await page.waitForFunction(
    (oldFrame) => document.querySelector('section[data-column-id="a"]')?.dataset.cropReady !== 'true' &&
      Number(document.querySelector('section[data-column-id="a"]')?.dataset.shownFrameNo || 0) !== oldFrame,
    frameABefore,
    { timeout: 5000 },
  );
  const cropAfterSwap = await cropInfo(page, 'a');
  check('P4 换片后 A 栏选框已清除（需重选）', cropAfterSwap.ready !== 'true');
  await waitStatus(page, /#3.*生成成功|生成成功.*#3/, 10000);
  const meta3 = await page.locator('[data-testid="puzzle-meta"]').textContent();
  check('P4 生成中换片不影响已入队任务，#3 仍成功且记录点击时 A 帧号',
    new RegExp(`帧 A #${String(frameABefore).padStart(6, '0')}`).test(meta3), meta3);
  await page.evaluate(() => { window.__puzzleTest.delayMs = 0; });

  // ---------- P5 生成进行中拖时间轴：任务同样成功 ----------
  await page.evaluate(() => { window.__puzzleTest.delayMs = 800; });
  // 重新框 A（换片后被清）
  await drawCrop(page, 'a', 0.12, 0.22, 0.5, 0.7);
  const frameAtClickA = await frameNoOf(page, 'a');
  const frameAtClickB = await frameNoOf(page, 'b');
  const chipAtClickA = await page.locator('[data-testid="puzzle-ready-a"]').textContent();
  const chipAtClickB = await page.locator('[data-testid="puzzle-ready-b"]').textContent();
  await page.locator('[data-testid="puzzle-generate"]').click();
  await sleep(120);
  await setTimeline(page, -1500);
  await sleep(100);
  await setTimeline(page, -300);
  check('P5 生成期间时间轴可拖动且两栏随轴刷新（无卡死）',
    (await page.locator('[data-testid="timeline"]').inputValue()) === '-300');
  await waitStatus(page, /#4.*生成成功|生成成功.*#4/, 10000);
  const meta4 = await page.locator('[data-testid="puzzle-meta"]').textContent();
  // meta 文案为“点击时帧 A #… / B #…”，B 前不再重复“帧”字，故按编号子串核对
  const wantA = `A #${String(frameAtClickA).padStart(6, '0')}`;
  const wantB = `B #${String(frameAtClickB).padStart(6, '0')}`;
  check('P5 #4 记录的是点击时（拖动前）两栏帧号',
    meta4.includes(wantA) && meta4.includes(wantB),
    `meta=${meta4} want ${wantA} / ${wantB}; chips@click=${chipAtClickA} || ${chipAtClickB}`);
  await page.evaluate(() => { window.__puzzleTest.delayMs = 0; });

  // ---------- P6 失败保留旧图；恢复后可再成功 ----------
  const goodHref = await page.locator('[data-testid="puzzle-download"]').getAttribute('href');
  const goodImgSrc = await page.locator('[data-testid="puzzle-preview"]').getAttribute('src');
  await page.evaluate(() => { window.__puzzleTest.forceFail = true; });
  await page.locator('[data-testid="puzzle-generate"]').click();
  await waitStatus(page, /生成失败/, 8000);
  const failStatus = await page.locator('[data-testid="puzzle-status"]').textContent();
  const hrefAfterFail = await page.locator('[data-testid="puzzle-download"]').getAttribute('href');
  const srcAfterFail = await page.locator('[data-testid="puzzle-preview"]').getAttribute('src');
  check('P6 失败状态明确提示', /失败/.test(failStatus), failStatus);
  check('P6 失败后下载与预览仍指向上一张成功图', hrefAfterFail === goodHref && srcAfterFail === goodImgSrc);
  const failResp = await page.evaluate((u) => fetch(u).then((r) => ({ ok: r.ok, type: r.headers.get('content-type') })), goodHref);
  check('P6 旧图 blob 仍可下载且为 PNG', failResp.ok && /png/.test(failResp.type || ''), JSON.stringify(failResp));

  await page.evaluate(() => { window.__puzzleTest.forceFail = false; });
  await page.locator('[data-testid="puzzle-generate"]').click();
  // #5 已被失败任务占用序号，恢复后成功的是 #6
  await waitStatus(page, /#6.*生成成功|生成成功.*#6/, 8000);
  check('P6 恢复后可再次成功生成，最新序号=6',
    (await page.locator('[data-testid="puzzle-panel"]').getAttribute('data-latest-seq')) === '6');

  // ---------- P7 换片清框的独立确认（B 栏）+ P8 清除按钮 ----------
  await setTimeline(page, -600);
  await page.waitForFunction(() => document.querySelector('section[data-column-id="b"]')?.dataset.scrubBlank === 'false');
  const bReadyBefore = (await cropInfo(page, 'b')).ready;
  await page.locator('[data-testid="save-btn-b"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-column-id="b"]')?.dataset.cropReady !== 'true');
  check('P7 B 栏换片后选框同样被清除', bReadyBefore === 'true' && (await cropInfo(page, 'b')).ready !== 'true');
  check('P7 换片后芯片回到未选框态',
    (await page.locator('[data-testid="puzzle-ready-b"]').getAttribute('data-has-crop')) === 'false');

  await drawCrop(page, 'b', 0.2, 0.2, 0.7, 0.7);
  check('P8 重选后清除按钮可用',
    (await page.locator('[data-testid="crop-clear-b"]').isEnabled()));
  await page.locator('[data-testid="crop-clear-b"]').click();
  check('P8 点清除选框后矩形消失且芯片更新',
    (await cropInfo(page, 'b')).ready !== 'true' &&
    (await page.locator('[data-testid="puzzle-ready-b"]').getAttribute('data-ready')) === 'false');

  check('拼图流程主页面无 console error / pageerror', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  await page.screenshot({ path: join(SHOTS, 'puzzle-02-final-state.png'), fullPage: true });
  await context.close();
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync(
  join(HERE, 'puzzle-results.json'),
  JSON.stringify({ base: BASE, total: results.length, failed: failed.length, results }, null, 2),
);
console.log(`\n==== ${results.length - failed.length}/${results.length} puzzle checks passed ====`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => f.name).join('; '));
  process.exit(1);
}
