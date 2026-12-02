import './styles.css';
import { ColumnController, type ColumnConfig } from './column';
import { PuzzleController } from './puzzle';
import { formatRelMs, formatWall } from './format';

const COLUMNS: ColumnConfig[] = [
  { id: 'a', variant: 'before', title: '调校前', tag: 'A', defaultSource: 'demo' },
  { id: 'b', variant: 'after', title: '调校后', tag: 'B', defaultSource: 'demo' },
];

function mountColumns(): { a: ColumnController; b: ColumnController } {
  const controllers = {} as Record<'a' | 'b', ColumnController>;
  for (const cfg of COLUMNS) {
    const el = document.querySelector<HTMLElement>(`section.column[data-column-id="${cfg.id}"]`);
    if (!el) throw new Error(`找不到栏目容器 ${cfg.id}`);
    controllers[cfg.id] = new ColumnController(cfg, el);
  }
  return controllers as { a: ColumnController; b: ColumnController };
}

function setupTimeline(a: ColumnController, b: ColumnController, onScrub: () => void): void {
  const slider = document.querySelector<HTMLInputElement>('[data-testid="timeline"]');
  const readout = document.querySelector<HTMLElement>('[data-testid="timeline-readout"]');
  const playBtn = document.querySelector<HTMLButtonElement>('[data-testid="timeline-play"]');
  const resetBtn = document.querySelector<HTMLButtonElement>('[data-testid="timeline-reset"]');
  if (!slider || !readout || !playBtn || !resetBtn) throw new Error('时间轴元素缺失');

  const readoutValue = readout.querySelector('b') ?? document.createElement('b');
  if (!readout.querySelector('b')) readout.appendChild(readoutValue);

  let rel = 0;
  let playRaf = 0;
  let playing = false;

  const applyRel = (value: number): void => {
    rel = value;
    slider.value = String(value);
    readoutValue.textContent = formatRelMs(value);
    readout.dataset.relMs = String(Math.round(value));
    a.setScrubRel(value);
    b.setScrubRel(value);
    onScrub();
  };

  const stopPlay = (): void => {
    playing = false;
    cancelAnimationFrame(playRaf);
    playBtn.setAttribute('aria-pressed', 'false');
    playBtn.textContent = '▶ 播放扫帧';
  };

  const startPlay = (): void => {
    playing = true;
    playBtn.setAttribute('aria-pressed', 'true');
    playBtn.textContent = '⏸ 暂停扫帧';
    const startValue = rel >= 0 ? -3000 : rel;
    const startPerf = performance.now();
    const sweep = (now: number): void => {
      if (!playing) return;
      const elapsed = now - startPerf;
      const value = Math.min(0, startValue + elapsed);
      applyRel(value);
      if (value >= 0) {
        stopPlay();
        return;
      }
      playRaf = requestAnimationFrame(sweep);
    };
    playRaf = requestAnimationFrame(sweep);
  };

  slider.addEventListener('input', () => {
    stopPlay();
    applyRel(Number(slider.value));
  });
  slider.addEventListener('change', () => applyRel(Number(slider.value)));
  resetBtn.addEventListener('click', () => {
    stopPlay();
    applyRel(0);
  });
  playBtn.addEventListener('click', () => {
    if (playing) stopPlay();
    else startPlay();
  });

  // 键盘左右微调（range 原生已支持，这里补充 Home/End 与方向键在聚焦时的读屏语义无需额外处理）
  applyRel(0);
}

function setupOverlapBar(a: ColumnController, b: ColumnController): void {
  const bar = document.querySelector<HTMLElement>('[data-testid="overlap-info"]');
  if (!bar) throw new Error('重叠提示条缺失');

  const render = (): void => {
    const ca = a.getClip();
    const cb = b.getClip();
    bar.classList.remove('is-overlap');
    bar.dataset.overlapMs = '';
    bar.textContent = '';

    if (!ca || !cb) {
      bar.textContent = '两栏尚未都留片：分别点 A / B 栏的「留片」后，这里会显示两段保留区间是否重叠；两栏片段始终独立保存。';
      return;
    }

    const aStart = ca.frames[0].wall;
    const aEnd = ca.anchorWall;
    const bStart = cb.frames[0].wall;
    const bEnd = cb.anchorWall;
    const overlapMs = Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
    bar.dataset.overlapMs = String(Math.round(overlapMs));

    const badge = document.createElement('span');
    badge.className = overlapMs > 0 ? 'ov-badge' : 'ov-badge is-flat';
    badge.dataset.testid = 'overlap-value';
    badge.textContent = overlapMs > 0 ? `两段重叠 ${(overlapMs / 1000).toFixed(2)} s` : '两段区间不重叠';
    bar.appendChild(badge);

    const sep1 = document.createElement('span');
    sep1.className = 'ov-sep';
    sep1.textContent = '｜';
    bar.appendChild(sep1);

    const rangeA = document.createElement('span');
    rangeA.dataset.testid = 'overlap-range-a';
    rangeA.textContent = `A（调校前）${formatWall(aStart)} → ${formatWall(aEnd)}`;
    bar.appendChild(rangeA);

    const sep2 = document.createElement('span');
    sep2.className = 'ov-sep';
    sep2.textContent = '｜';
    bar.appendChild(sep2);

    const rangeB = document.createElement('span');
    rangeB.dataset.testid = 'overlap-range-b';
    rangeB.textContent = `B（调校后）${formatWall(bStart)} → ${formatWall(bEnd)}`;
    bar.appendChild(rangeB);

    const note = document.createElement('span');
    note.className = 'ov-note';
    note.textContent = overlapMs > 0
      ? '时间区间即使重叠，两栏片段仍各自独立：在任一栏再点「留片」只替换该栏。'
      : '两栏片段各自独立，可随时只替换其中一栏。';
    bar.appendChild(note);

    if (overlapMs > 0) bar.classList.add('is-overlap');
  };

  a.setClipChangeListener(render);
  b.setClipChangeListener(render);
  render();
}

async function bootstrap(): Promise<void> {
  const { a, b } = mountColumns();
  const puzzlePanel = document.querySelector<HTMLElement>('[data-testid="puzzle-panel"]');
  if (!puzzlePanel) throw new Error('拼图面板缺失');
  const puzzle = new PuzzleController(a, b, puzzlePanel);
  setupTimeline(a, b, () => puzzle.refreshReadiness());
  setupOverlapBar(a, b);
  // 两栏默认均为带帧号的内置演示，页面打开即有动态齿轮与帧号。
  await Promise.allSettled([a.start(), b.start()]);
  // 来源出帧后就绪态文案确定一次（此时尚无片段，仍为缺帧提示）。
  puzzle.refreshReadiness();
}

bootstrap().catch((err) => {
  console.error('[gear-compare] 启动失败', err);
  const root = document.getElementById('columns');
  if (root) {
    root.innerHTML = `<div class="column-loading" style="color:#ef6f6c">页面启动失败：${String(err)}。请用现代浏览器打开并确认静态资源由 Vite / 静态服务器提供。</div>`;
  }
});
