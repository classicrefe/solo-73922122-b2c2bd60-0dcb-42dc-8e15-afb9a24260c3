// 拼图状态机单测：模拟 PuzzleController 中“点击序号定最新 + 失败保留旧图”的核心判定，
// 不依赖浏览器 DOM。运行：node verify/unit-puzzle.mjs
let failures = 0;
function check(name, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

// 与 src/puzzle.ts 内联同构的最小状态机：成功按 seq 定最新；失败不动当前图。
function createMachine() {
  let latestSuccessSeq = 0;
  let currentUrl = null;
  const history = [];
  return {
    finish(seq, ok) {
      if (!ok) return { replaced: false, currentUrl };
      if (seq <= latestSuccessSeq) return { replaced: false, currentUrl }; // 乱序完成的旧任务
      latestSuccessSeq = seq;
      currentUrl = `blob:img-${seq}`;
      history.push(seq);
      return { replaced: true, currentUrl };
    },
    get latestSuccessSeq() { return latestSuccessSeq; },
    get currentUrl() { return currentUrl; },
    get history() { return [...history]; },
  };
}

const m = createMachine();

// 1) 首次成功 → 成为最新
let r = m.finish(1, true);
check('首次成功替换预览', r.replaced && m.currentUrl === 'blob:img-1', m.currentUrl);

// 2) 任务 2 失败 → 保留任务 1 的图
r = m.finish(2, false);
check('失败保留已可下载的图', !r.replaced && m.currentUrl === 'blob:img-1' && m.latestSuccessSeq === 1);

// 3) 任务 3、4 已入队（点击 3 早于 4），4 先完成 → 4 成为最新
r = m.finish(4, true);
check('较晚点击的任务先完成也能成为最新', r.replaced && m.currentUrl === 'blob:img-4' && m.latestSuccessSeq === 4);

// 4) 3 之后才完成（乱序）→ 不能替换
r = m.finish(3, true);
check('乱序完成的较早点击任务不替换最新图', !r.replaced && m.currentUrl === 'blob:img-4' && m.latestSuccessSeq === 4);

// 5) 任务 5 失败 → 仍是 4
r = m.finish(5, false);
check('再次失败仍保留最新成功图', !r.replaced && m.currentUrl === 'blob:img-4');

// 6) 任务 6 成功 → 更新为 6，历史为 [1,4,6]（失败与乱序不入“成功记录”）
r = m.finish(6, true);
check('恢复后成功更新且成功记录只含真正成为最新的任务',
  r.replaced && m.currentUrl === 'blob:img-6' && JSON.stringify(m.history) === JSON.stringify([1, 4, 6]),
  JSON.stringify(m.history));

console.log(failures === 0 ? '\nPUZZLE UNIT OK' : `\nPUZZLE UNIT FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
