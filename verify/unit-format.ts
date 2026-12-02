// 纯逻辑单测：latestFrameAtOrBefore 的“不晚于所选时刻的最近一帧”语义。
// 运行：node --experimental-strip-types verify/unit-format.ts
import { latestFrameAtOrBefore } from '../src/format.ts';
import type { Frame } from '../src/types.ts';

function makeFrame(t: number, i: number): Frame {
  return {
    seq: i, frameNo: i + 1, t, wall: 0, width: 640, height: 360,
    bitmap: {} as ImageBitmap, source: 'demo',
  };
}

// 刻意采用慢环境下观察到的不规则间隔（含启动期大间隔），按 t 升序。
const frames = [-2102, -1602, -1560, -1526, -843, -52].map((t, i) => makeFrame(t, i));

const cases: Array<[number, number | null, string]> = [
  [-3000, null, '早于首帧 → null（页面对应留空）'],
  [-2102, -2102, '恰好首帧 → 首帧'],
  [-2103, null, '比首帧早 1ms → null'],
  [-1500, -1526, '常规间隔：选 -1500 取序列中不晚于它的最后一帧 -1526'],
  [-1526, -1526, '恰好命中某帧'],
  [-1527, -1560, '目标比 -1526 早 1ms → 回退到 -1560'],
  [-1400, -1526, '目标在 -1526 与 -843 之间 → 取 -1526'],
  [0, -52, '零点取片段最新帧（其相对时间略小于 0）'],
  [-52, -52, '恰好最新帧'],
];

// 复现 run3 实测 A 栏的启动期不规则间隔：-1602 之后下一帧已到 -1490。
const startupFrames = [-2102, -1602, -1490, -52].map((t, i) => makeFrame(t, i));
const startupGot = latestFrameAtOrBefore(startupFrames, -1500)?.t ?? null;
console.log(`${startupGot === -1602 ? 'PASS' : 'FAIL'}  target=-1500 got=${startupGot} want=-1602  — run3 A 栏启动期大间隔案例`);
if (startupGot !== -1602) process.exit(1);

let failures = 0;
for (const [target, want, label] of cases) {
  const got = latestFrameAtOrBefore(frames, target)?.t ?? null;
  const ok = got === want;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  target=${target} got=${got} want=${want}  — ${label}`);
}
console.log(failures === 0 ? '\nUNIT OK' : `\nUNIT FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
