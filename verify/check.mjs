// 页上实测脚本（不参与 Docker 镜像）：
// 用法：先启动站点（默认 http://127.0.0.1:5199），再 `node check.mjs`
// 覆盖：演示帧号递增、留片、共用时间轴“不晚于所选最近帧”、首帧前留空、
//       两段重叠、只换一栏、重开取景只清缓存且有新帧后才能换片、摄像头假设备、权限失败回退。
//
// 时序设计：重叠判定基于两段墙钟区间。先紧凑完成“留 A → 短等 → 留 B”，
// 保证慢环境下也有可观重叠；其余 scrub/截图后置。T6 用页面内高频采样捕获
// “重开后缓存=0 且按钮禁用 → 新帧到达后解禁”的瞬态门控。
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5199';
const results = [];
function check(name, cond, detail = '') {
  const ok = Boolean(cond);
  results.push({ name, ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function setTimeline(page, value) {
  await page.locator('[data-testid="timeline"]').evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await sleep(50);
}
async function frameNoOf(page, col) {
  return Number(await page.locator(`[data-testid="frame-no-${col}"]`).getAttribute('data-frame-no'));
}
async function relMsOf(page, col) {
  return Number(await page.locator(`[data-testid="rel-time-${col}"]`).getAttribute('data-rel-ms'));
}
async function canvasHash(page, testid) {
  return page.locator(`[data-testid="${testid}"]`).evaluate((c) => c.toDataURL('image/png'));
}
async function canvasColorStats(page, testid) {
  return page.locator(`[data-testid="${testid}"]`).evaluate((c) => {
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const colors = new Set();
    let sum = 0; let n = 0;
    for (let i = 0; i < d.length; i += 4 * 37) {
      sum += d[i] + d[i + 1] + d[i + 2]; n += 3;
      colors.add(`${d[i] >> 5},${d[i + 1] >> 5},${d[i + 2] >> 5}`);
    }
    return { mean: sum / n, colors: colors.size };
  });
}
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

const browser = await chromium.launch({
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="live-canvas-a"]', { timeout: 15000 });

  // ---------- T1 内置演示：帧号持续递增，画面非空 ----------
  await waitLiveFrames(page, 'a', 5);
  const no1 = Number((await page.locator('[data-testid="live-frame-a"]').textContent()).match(/#(\d+)/)[1]);
  await sleep(500);
  const no2 = Number((await page.locator('[data-testid="live-frame-a"]').textContent()).match(/#(\d+)/)[1]);
  check('T1 演示帧号随时间递增', no2 > no1, `#${no1} → #${no2}`);
  const liveStats = await canvasColorStats(page, 'live-canvas-a');
  check('T1 演示画布有实际齿轮画面（非空/多色）', liveStats.colors > 40 && liveStats.mean > 10, JSON.stringify(liveStats));

  // ---------- T2a 尽早留 A（短片段，供首帧留空测试） ----------
  await page.waitForSelector('[data-testid="save-btn-a"]:not([disabled])', { timeout: 10000 });
  await page.locator('[data-testid="save-btn-a"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-column-id="a"]')?.dataset.clipId != null, null, { timeout: 5000 });
  const clipA1 = await page.locator('section[data-column-id="a"]').getAttribute('data-clip-id');
  check('T2 A 栏留片成功并生成 clipId', Boolean(clipA1), clipA1);
  check('T2 留片按钮文案保持“留片”（便于识别）', (await page.locator('[data-testid="save-btn-a"]').textContent()).includes('留片'));
  check('T2 状态行提示第 1 次/换片', (await page.locator('[data-testid="clip-status-a"]').textContent()).includes('第 1 次'));

  // ---------- T3 紧凑留 B：两段必然重叠，提示条给出重叠毫秒 ----------
  await sleep(200);
  await page.waitForSelector('[data-testid="save-btn-b"]:not([disabled])', { timeout: 10000 });
  await page.locator('[data-testid="save-btn-b"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-column-id="b"]')?.dataset.clipId != null, null, { timeout: 5000 });
  const clipB1 = await page.locator('section[data-column-id="b"]').getAttribute('data-clip-id');
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="overlap-info"]')?.dataset.overlapMs || 0) > 0, null, { timeout: 5000 });
  const overlapMs = Number(await page.locator('[data-testid="overlap-info"]').getAttribute('data-overlap-ms'));
  const overlapText = await page.locator('[data-testid="overlap-info"]').textContent();
  check('T3 B 栏留片成功', Boolean(clipB1), clipB1);
  check('T3 两段保留区间被判定重叠且给出毫秒数', overlapMs >= 200 && /重叠/.test(overlapText), `overlap=${overlapMs}ms`);

  // ---------- T2b 首帧之前留空 / 零点最近帧 / 帧内画面 ----------
  await setTimeline(page, -3000);
  await page.waitForFunction(() => document.querySelector('section[data-column-id="a"]')?.dataset.scrubBlank === 'true', null, { timeout: 3000 });
  const blankVisible = await page.locator('[data-testid="blank-a"]').isVisible();
  const reason = await page.locator('[data-testid="blank-reason-a"]').textContent();
  check('T2 早于首帧时 A 栏留空占位可见并给出首帧相对时间', blankVisible && /首帧相对/.test(reason), reason);
  await page.screenshot({ path: join(SHOTS, '01-a-before-first-frame-blank.png') });

  await setTimeline(page, 0);
  await page.waitForFunction(() => document.querySelector('section[data-column-id="a"]')?.dataset.scrubBlank === 'false', null, { timeout: 3000 });
  const relA0 = await relMsOf(page, 'a');
  const frameA0 = await frameNoOf(page, 'a');
  const cmpStats0 = await canvasColorStats(page, 'compare-canvas-a');
  check('T2 零点显示不晚于按键时刻的最近帧（相对时间接近 0）', relA0 <= 0 && relA0 >= -150, `rel=${relA0}ms frame=#${frameA0}`);
  check('T2 徽章标出该帧相对时间与帧号', /相对 −\d\.\d{3} s/.test(await page.locator('[data-testid="rel-time-a"]').textContent()) && frameA0 > 0);
  check('T2 对照画布确实画出留住的齿轮帧', cmpStats0.colors > 30 && cmpStats0.mean > 10, JSON.stringify(cmpStats0));

  // ---------- T4 选帧语义：不晚于所选时刻的最近一帧 ----------
  await setTimeline(page, -1500);
  for (const col of ['a', 'b']) {
    const rel = await relMsOf(page, col);
    const fn = await frameNoOf(page, col);
    // 硬契约：显示帧相对时间必须 <= 所选值（不晚于）；容差覆盖慢环境不规则帧间隔。
    check(`T4 ${col.toUpperCase()} 所选 -1500ms → 显示帧不晚于所选且落在缓存窗口内`, rel <= -1500 && rel > -3000, `rel=${rel} frame=#${fn}`);
  }
  const hashAt1500 = await canvasHash(page, 'compare-canvas-a');
  await setTimeline(page, -1400);
  const hashAt1400 = await canvasHash(page, 'compare-canvas-a');
  check('T4 拖动时间轴后对照帧确实切换（画布像素变化）', hashAt1500 !== hashAt1400);

  // ---------- T5 重叠状态下只换 A：B 的片段/帧/相对时间/像素完全不变 ----------
  await setTimeline(page, -800);
  await sleep(80);
  const bBefore = {
    clip: await page.locator('section[data-column-id="b"]').getAttribute('data-clip-id'),
    frame: await frameNoOf(page, 'b'),
    rel: await relMsOf(page, 'b'),
    hash: await canvasHash(page, 'compare-canvas-b'),
  };
  const aClipBefore = await page.locator('section[data-column-id="a"]').getAttribute('data-clip-id');
  await page.locator('[data-testid="save-btn-a"]').click(); // 第二次留片 = 换片
  await page.waitForFunction((oldId) => document.querySelector('section[data-column-id="a"]')?.dataset.clipId !== oldId, aClipBefore, { timeout: 5000 });
  const aTake = await page.locator('section[data-column-id="a"]').getAttribute('data-clip-take');
  const aClipAfter = await page.locator('section[data-column-id="a"]').getAttribute('data-clip-id');
  const aFrameAfter = await frameNoOf(page, 'a');
  check('T5 A 栏换片成功（clipId 变化、第 2 次）', aClipAfter !== aClipBefore && aTake === '2', `${aClipBefore} → ${aClipAfter} take=${aTake}`);
  check('T5 A 新片段在 -800 处正常出帧', await page.locator('section[data-column-id="a"]').getAttribute('data-scrub-blank') === 'false', `frame=#${aFrameAfter}`);

  const bAfter = {
    clip: await page.locator('section[data-column-id="b"]').getAttribute('data-clip-id'),
    frame: await frameNoOf(page, 'b'),
    rel: await relMsOf(page, 'b'),
    hash: await canvasHash(page, 'compare-canvas-b'),
  };
  check('T5 只换 A 后 B 的片段身份不变', bAfter.clip === bBefore.clip, `${bBefore.clip} === ${bAfter.clip}`);
  check('T5 只换 A 后 B 在同一时间轴位置的帧/相对时间/像素完全不变',
    bAfter.frame === bBefore.frame && bAfter.rel === bBefore.rel && bAfter.hash === bBefore.hash,
    `frame ${bBefore.frame}→${bAfter.frame}, rel ${bBefore.rel}→${bAfter.rel}`);
  check('T5 换片后重叠提示条仍展示两栏区间（状态独立刷新）',
    await page.locator('[data-testid="overlap-range-a"]').count() > 0 && await page.locator('[data-testid="overlap-range-b"]').count() > 0);

  await setTimeline(page, -1500);
  await page.screenshot({ path: join(SHOTS, '02-both-saved-timeline--1500.png'), fullPage: true });
  await setTimeline(page, -800);
  await page.screenshot({ path: join(SHOTS, '03-only-a-replaced-b-unchanged.png'), fullPage: true });

  // ---------- T6 重开取景（B）：同步读取清空/门控瞬间；只清缓存、保留片段 ----------
  const bClipBeforeRestart = bAfter.clip;
  const bHashBeforeRestart = bAfter.hash;
  // 在同一个 evaluate 内同步点击重开并立即读回：handler 的同步段（停源→清缓存→
  // 更新计数→禁用留片键）在第一个 await 之前完成，因此能确定性捕获“清空 + 禁用”。
  const immediate = await page.evaluate(() => {
    const restartBtn = document.querySelector('[data-testid="restart-btn-b"]');
    const saveBtn = document.querySelector('[data-testid="save-btn-b"]');
    const cache = document.querySelector('[data-testid="cache-count-b"]');
    restartBtn.click();
    return {
      frames: Number(cache.dataset.cacheFrames || 0),
      saveDisabled: saveBtn.disabled,
      cacheText: cache.textContent,
      stateText: document.querySelector('[data-testid="live-state-b"]').textContent,
    };
  });
  check('T6 重开取景后缓存立即清空（帧数=0）', immediate.frames === 0, `frames=${immediate.frames} | ${immediate.cacheText}`);
  check('T6 缓存为空瞬间留片/换片键禁用（有新帧后才解禁）', immediate.saveDisabled === true, `saveDisabled=${immediate.saveDisabled}`);
  // 已留片段与当前对照帧不受重开影响
  const bClipAfterRestart = await page.locator('section[data-column-id="b"]').getAttribute('data-clip-id');
  const bHashAfterRestart = await canvasHash(page, 'compare-canvas-b');
  check('T6 重开取景不清除已留 B 片段', bClipAfterRestart === bClipBeforeRestart);
  check('T6 重开取景后时间轴上的 B 帧保持不变', bHashAfterRestart === bHashBeforeRestart);
  // 新帧到达（演示源重建，帧号从 #1 重新开始）：先等缓存有帧，再立刻读帧号
  await page.waitForFunction(
    () => Number(document.querySelector('[data-testid="cache-count-b"]')?.dataset.cacheFrames || 0) > 0,
    null,
    { timeout: 8000 },
  );
  await page.waitForSelector('[data-testid="save-btn-b"]:not([disabled])', { timeout: 8000 });
  const liveBText = await page.locator('[data-testid="live-frame-b"]').textContent();
  const liveBNumber = Number(liveBText.match(/#(\d+)/)[1]);
  check('T6 重开后有新帧到达且帧号重新计数', liveBNumber >= 1 && liveBNumber <= 12, `live B ${liveBText.trim()}`);
  // 有新帧后才可换片：执行 B 换片
  await page.locator('[data-testid="save-btn-b"]').click();
  await page.waitForFunction((oldId) => document.querySelector('section[data-column-id="b"]')?.dataset.clipId !== oldId, bClipBeforeRestart, { timeout: 5000 });
  const bTake = await page.locator('section[data-column-id="b"]').getAttribute('data-clip-take');
  check('T6 新帧到达后 B 可以换片（第 2 次）', bTake === '2', `take=${bTake}`);
  await setTimeline(page, -1200);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(250);
  await page.screenshot({ path: join(SHOTS, '04b-timeline-dock-viewport.png') });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(SHOTS, '04-b-restarted-and-replaced.png'), fullPage: true });

  // ---------- T7 播放扫帧 / 归零 ----------
  await page.locator('[data-testid="timeline-play"]').click();
  await sleep(450);
  const playingPressed = await page.locator('[data-testid="timeline-play"]').getAttribute('aria-pressed');
  const sliderDuringPlay = Number(await page.locator('[data-testid="timeline"]').inputValue());
  check('T7 播放扫帧时滑块自动移动且按钮为暂停态', playingPressed === 'true' && sliderDuringPlay < 0, `pressed=${playingPressed} slider=${sliderDuringPlay}`);
  await page.locator('[data-testid="timeline-play"]').click();
  await sleep(100);
  check('T7 再次点击可暂停扫帧', (await page.locator('[data-testid="timeline-play"]').getAttribute('aria-pressed')) === 'false');
  await page.locator('[data-testid="timeline-reset"]').click();
  check('T7 回到零点按钮把时间轴归 0', Number(await page.locator('[data-testid="timeline"]').inputValue()) === 0);

  check('主页面无未捕获页面错误/console error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  await context.close();
} finally {
  await browser.close();
}

// ---------- T8 摄像头来源（Chromium 假设备） ----------
const camBrowser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
try {
  const ctxCam = await camBrowser.newContext({ viewport: { width: 1280, height: 900 } });
  const camPage = await ctxCam.newPage();
  const camErrors = [];
  camPage.on('pageerror', (e) => camErrors.push(e.message));
  await camPage.goto(BASE, { waitUntil: 'domcontentloaded' });
  await camPage.waitForSelector('[data-testid="live-canvas-a"]', { timeout: 15000 });
  await camPage.locator('label:has([data-testid="source-camera-a"])').click();
  await camPage.waitForFunction(() => {
    const err = document.querySelector('[data-testid="source-error-a"]');
    const frames = Number(document.querySelector('[data-testid="cache-count-a"]')?.dataset.cacheFrames || 0);
    return err && err.hidden === true && frames > 0;
  }, null, { timeout: 20000 });
  await waitLiveFrames(camPage, 'a', 3, 10000);
  const camFrame = (await camPage.locator('[data-testid="live-frame-a"]').textContent()).match(/#(\d+)/)[1];
  check('T8 摄像头（假设备）出帧并进入缓存', Number(camFrame) >= 3, `frame #${camFrame}`);
  await camPage.waitForSelector('[data-testid="save-btn-a"]:not([disabled])', { timeout: 5000 });
  await camPage.locator('[data-testid="save-btn-a"]').click();
  await camPage.waitForFunction(() => document.querySelector('section[data-column-id="a"]')?.dataset.clipId != null, null, { timeout: 5000 });
  // 假设备摄像头在留片时缓存可能不足 0.5s，零点必出最新帧（-500 可能落入“首帧之前留空”，那是正确行为）
  await setTimeline(camPage, 0);
  const camBlank = await camPage.locator('section[data-column-id="a"]').getAttribute('data-scrub-blank');
  const camRel = await relMsOf(camPage, 'a');
  check('T8 摄像头片段可留片并在时间轴零点出帧', camBlank === 'false' && camRel <= 0, `blank=${camBlank} rel=${camRel}ms`);
  check('T8 摄像头流程无页面错误', camErrors.length === 0, camErrors.join(' | '));
  await camPage.screenshot({ path: join(SHOTS, '05-camera-fake-device.png') });
  await ctxCam.close();
} finally {
  await camBrowser.close();
}

// ---------- T9 摄像头被拒绝时的错误提示与一键回退演示 ----------
const deniedBrowser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--deny-permission-prompts'],
});
try {
  const ctx2 = await deniedBrowser.newContext({ viewport: { width: 1280, height: 800 } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p2.waitForSelector('[data-testid="live-canvas-a"]', { timeout: 15000 });
  await p2.locator('label:has([data-testid="source-camera-a"])').click();
  await p2.waitForSelector('[data-testid="source-error-a"]:not([hidden])', { timeout: 15000 });
  const errMsg = await p2.locator('[data-testid="source-error-text-a"]').textContent();
  check('T9 摄像头不可用时显示中文错误且不崩溃', /摄像头|权限|设备|占用/.test(errMsg), errMsg.slice(0, 100));
  await p2.locator('[data-testid="source-error-demo-a"]').click();
  await waitLiveFrames(p2, 'a', 3, 10000);
  check('T9 错误条“改用内置演示”可恢复出帧', true);
  await p2.screenshot({ path: join(SHOTS, '06-camera-denied-fallback.png') });
  await ctx2.close();
} finally {
  await deniedBrowser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync(join(HERE, 'results.json'), JSON.stringify({ base: BASE, total: results.length, failed: failed.length, results }, null, 2));
console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed ====`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => f.name).join('; '));
  process.exit(1);
}
