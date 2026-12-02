import type { ColumnController } from './column';
import type { CropBox } from './types';

/** 测试开关：延迟/强制失败，仅自动化验证时通过 window.__puzzleTest 写入。 */
export interface PuzzleTestSeam {
  /** 每个生成任务在拼装前额外等待的毫秒数（用于在生成期间操作界面）。 */
  delayMs?: number;
  /** 强制让生成任务失败（验证失败后仍可下载上一张成功图）。 */
  forceFail?: boolean;
}

export interface ColumnExportInfo {
  hasFrame: boolean;
  hasCrop: boolean;
  crop: CropBox | null;
  frameNo: number | null;
}

export interface PuzzleHistoryItem {
  seq: number;
  createdAt: number;
  width: number;
  height: number;
  /** 触发该次生成时两栏各自使用的帧号，便于核对“点击时的画面”。 */
  frameA: number | null;
  frameB: number | null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * 拼图生成器：把两栏「点击生成瞬间」同步截取的框内像素左右拼成一张 PNG。
 *
 * 关键契约：
 * - 点击时同步取走各自当前帧的框内像素（离屏 canvas），生成期间拖时间轴/改框/换片
 *   甚至关闭片段都不影响已入队任务；
 * - 生成是异步任务，可并发；完成顺序不保证，按“点击序号”决定谁是最新一张；
 * - 只有成功的任务会替换预览/下载；失败保留此前可下载的图；
 * - 任一栏缺帧或缺框则不发起任务，明确指出缺什么。
 */
export class PuzzleController {
  private readonly root: HTMLElement;
  private readonly genBtn: HTMLButtonElement;
  private readonly statusEl: HTMLElement;
  private readonly chipA: HTMLElement;
  private readonly chipB: HTMLElement;
  private readonly previewWrap: HTMLElement;
  private readonly previewImg: HTMLImageElement;
  private readonly emptyEl: HTMLElement;
  private readonly downloadBtn: HTMLAnchorElement;
  private readonly metaEl: HTMLElement;
  private readonly historyEl: HTMLElement;

  private jobSeq = 0;
  private activeJobs = 0;
  /** 已完成任务中的最大点击序号（失败任务不参与）。 */
  private latestSuccessSeq = 0;
  private currentObjectUrl: string | null = null;
  private history: PuzzleHistoryItem[] = [];
  private testSeam: PuzzleTestSeam = {};

  constructor(
    private readonly columnA: ColumnController,
    private readonly columnB: ColumnController,
    root: HTMLElement,
  ) {
    this.root = root;
    const q = <T extends HTMLElement>(testid: string): T => {
      const node = root.querySelector<T>(`[data-testid="${testid}"]`);
      if (!node) throw new Error(`拼图面板缺少元素 [data-testid="${testid}"]`);
      return node;
    };
    this.genBtn = q<HTMLButtonElement>('puzzle-generate');
    this.statusEl = q('puzzle-status');
    this.chipA = q('puzzle-ready-a');
    this.chipB = q('puzzle-ready-b');
    this.previewWrap = q('puzzle-preview-wrap');
    this.previewImg = q<HTMLImageElement>('puzzle-preview');
    this.emptyEl = q('puzzle-empty');
    this.downloadBtn = q<HTMLAnchorElement>('puzzle-download');
    this.metaEl = q('puzzle-meta');
    this.historyEl = q('puzzle-history');

    this.genBtn.addEventListener('click', () => {
      void this.generate();
    });

    // 禁用态守卫：CSS 已用 pointer-events 挡住鼠标，这里再挡键盘 Enter 触发。
    this.downloadBtn.addEventListener('click', (ev) => {
      if (this.currentObjectUrl === null || this.downloadBtn.getAttribute('aria-disabled') === 'true') {
        ev.preventDefault();
      }
    });

    const refresh = (): void => this.refreshReadiness();
    this.columnA.setExportStateListener(refresh);
    this.columnB.setExportStateListener(refresh);
    this.refreshReadiness();

    // 暴露给自动化验证的测试开关（页面正常使用时永远为空对象，零副作用）。
    (window as unknown as { __puzzleTest?: PuzzleTestSeam }).__puzzleTest = this.testSeam;
  }

  /** 供 main 在时间轴变化后刷新两栏就绪状态（帧可能从“有”变“无”或反之）。 */
  refreshReadiness(): void {
    const a = this.columnA.getExportState();
    const b = this.columnB.getExportState();
    this.renderChip(this.chipA, 'A', a);
    this.renderChip(this.chipB, 'B', b);
    this.root.dataset.readyA = a.hasFrame && a.hasCrop ? 'true' : 'false';
    this.root.dataset.readyB = b.hasFrame && b.hasCrop ? 'true' : 'false';
  }

  private renderChip(el: HTMLElement, tag: string, info: ColumnExportInfo): void {
    const parts: string[] = [];
    if (!info.hasFrame) parts.push('缺帧（时间轴所选时刻无画面）');
    if (info.hasFrame && !info.hasCrop) parts.push('未选框');
    const ok = info.hasFrame && info.hasCrop;
    el.classList.toggle('is-ok', ok);
    el.classList.toggle('is-missing', !ok);
    el.dataset.ready = ok ? 'true' : 'false';
    el.dataset.hasFrame = String(info.hasFrame);
    el.dataset.hasCrop = String(info.hasCrop);
    el.textContent = ok
      ? `${tag} 就绪 · 帧 ${info.frameNo !== null ? `#${String(info.frameNo).padStart(6, '0')}` : '—'} · 框 ${info.crop!.w}×${info.crop!.h}`
      : `${tag} ${parts.join('，')}`;
  }

  private missingReasons(): string[] {
    const reasons: string[] = [];
    for (const [tag, info] of [
      ['A 栏', this.columnA.getExportState()],
      ['B 栏', this.columnB.getExportState()],
    ] as const) {
      if (!info.hasFrame) reasons.push(`${tag}缺帧：时间轴所选时刻没有画面（先留片并把时间轴拖到出帧位置）`);
      else if (!info.hasCrop) reasons.push(`${tag}未选框：在该栏对照画面上拖拽框出可公开部位`);
    }
    return reasons;
  }

  private setStatus(text: string, kind: 'idle' | 'working' | 'ok' | 'error'): void {
    this.statusEl.textContent = text;
    this.statusEl.dataset.kind = kind;
  }

  async generate(): Promise<void> {
    const reasons = this.missingReasons();
    if (reasons.length > 0) {
      this.setStatus(`无法生成：${reasons.join('；')}`, 'error');
      return;
    }

    // 点击瞬间同步截取两栏框内像素，后续界面操作不再影响本任务。
    const snapA = this.columnA.captureCropSnapshot();
    const snapB = this.columnB.captureCropSnapshot();
    const infoA = this.columnA.getExportState();
    const infoB = this.columnB.getExportState();
    if (!snapA || !snapB) {
      // 理论上与上面的就绪检查互斥，双保险。
      this.setStatus('无法生成：截取框内像素失败，请重试。', 'error');
      return;
    }

    const seq = ++this.jobSeq;
    this.activeJobs += 1;
    this.genBtn.dataset.activeJobs = String(this.activeJobs);
    this.root.dataset.working = 'true';
    this.setStatus(`生成中…（任务 #${seq}，可继续拖时间轴、改框、换片或再次点生成）`, 'working');

    let blob: Blob | null = null;
    let dims = { width: 0, height: 0 };
    let failure: Error | null = null;
    try {
      const seam = (window as unknown as { __puzzleTest?: PuzzleTestSeam }).__puzzleTest;
      if (seam?.delayMs) await sleep(seam.delayMs);
      if (seam?.forceFail) throw new Error('测试开关强制失败（forceFail）');
      const result = await composePng(snapA, snapB);
      blob = result.blob;
      dims = { width: result.width, height: result.height };
    } catch (err) {
      failure = err instanceof Error ? err : new Error(String(err));
    }

    this.activeJobs -= 1;
    this.genBtn.dataset.activeJobs = String(this.activeJobs);
    if (this.activeJobs === 0) delete this.root.dataset.working;

    if (failure || !blob) {
      // 契约：失败保留已可下载的图。
      const kept = this.currentObjectUrl !== null;
      this.setStatus(
        `任务 #${seq} 生成失败：${failure?.message ?? '未知错误'}。` +
          (kept ? '此前成功生成的图片仍可预览与下载。' : '暂无已成功生成的图片。'),
        'error',
      );
      return;
    }

    // 并发任务可能乱序完成：只有点击序号更新的成功任务才能成为“最新一张”。
    if (seq <= this.latestSuccessSeq) {
      // 未成为最新图的成功任务，直接回收其内存（Blob.close 为可选 API，做特性检测）。
      const closable = blob as Blob & { close?: () => void };
      closable.close?.();
      this.setStatus(`任务 #${seq} 已完成，但已有点击更晚的图片，预览保持最新一张。`, 'ok');
      return;
    }
    this.latestSuccessSeq = seq;

    if (this.currentObjectUrl) URL.revokeObjectURL(this.currentObjectUrl);
    const url = URL.createObjectURL(blob);
    this.currentObjectUrl = url;
    this.previewImg.src = url;
    this.previewImg.hidden = false;
    this.previewImg.dataset.seq = String(seq);
    this.emptyEl.hidden = true;
    this.previewWrap.classList.add('has-image');
    this.downloadBtn.href = url;
    const stamp = new Date();
    const pad = (n: number): string => String(n).padStart(2, '0');
    const fname =
      `拼图_${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}` +
      `_${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}_${stamp.getMilliseconds()}.png`;
    this.downloadBtn.setAttribute('download', fname);
    this.downloadBtn.classList.remove('is-disabled');
    this.downloadBtn.removeAttribute('aria-disabled');

    const item: PuzzleHistoryItem = {
      seq,
      createdAt: stamp.getTime(),
      width: dims.width,
      height: dims.height,
      frameA: infoA.frameNo,
      frameB: infoB.frameNo,
    };
    this.history.push(item);
    this.root.dataset.latestSeq = String(seq);
    this.root.dataset.successCount = String(this.history.length);
    this.metaEl.textContent =
      `最新 #${seq} · ${dims.width}×${dims.height} px · ` +
      `点击时帧 A ${item.frameA !== null ? `#${String(item.frameA).padStart(6, '0')}` : '—'} / ` +
      `B ${item.frameB !== null ? `#${String(item.frameB).padStart(6, '0')}` : '—'}`;
    this.renderHistory();
    this.setStatus(`任务 #${seq} 生成成功：预览与下载均已更新为本次（当前最新）图片。`, 'ok');
  }

  private renderHistory(): void {
    this.historyEl.textContent = '';
    for (const item of [...this.history].reverse()) {
      const li = document.createElement('li');
      li.dataset.testid = `puzzle-history-item-${item.seq}`;
      li.dataset.seq = String(item.seq);
      const fa = item.frameA !== null ? `#${String(item.frameA).padStart(6, '0')}` : '—';
      const fb = item.frameB !== null ? `#${String(item.frameB).padStart(6, '0')}` : '—';
      li.textContent = `#${item.seq} · ${item.width}×${item.height}px · 帧 A ${fa} / B ${fb} · ${new Date(item.createdAt).toLocaleTimeString()}`;
      if (item.seq === this.latestSuccessSeq) li.classList.add('is-latest');
      this.historyEl.appendChild(li);
    }
  }
}

/**
 * 把两张框内截图左右拼成一张 PNG：
 * 等高对齐到两者最大高度，较矮的一张垂直居中，缝隙与上下补边用不透明深色填充，
 * 保证输出 PNG 任何位置都是确定的真实像素（无透明歧义）。
 */
export function composePng(
  canvasA: HTMLCanvasElement,
  canvasB: HTMLCanvasElement,
): Promise<{ blob: Blob; width: number; height: number }> {
  const gap = 4;
  const height = Math.max(canvasA.height, canvasB.height);
  const width = canvasA.width + gap + canvasB.width;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) return Promise.reject(new Error('不支持 Canvas 2D，无法拼图'));
  ctx.fillStyle = '#0b0e13';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(canvasA, 0, Math.round((height - canvasA.height) / 2));
  ctx.drawImage(canvasB, canvasA.width + gap, Math.round((height - canvasB.height) / 2));

  return new Promise((resolve, reject) => {
    out.toBlob((blob) => {
      if (!blob) {
        reject(new Error('PNG 编码失败（toBlob 返回空）'));
        return;
      }
      resolve({ blob, width, height });
    }, 'image/png');
  });
}
