import { CameraSource } from './camera-source';
import { DemoSource } from './demo-source';
import { BUFFER_WINDOW_MS, FrameBuffer, disposeClipFrames } from './frame-buffer';
import {
  formatFrameNo,
  formatRelMs,
  formatWall,
  latestFrameAtOrBefore,
  nextClipId,
} from './format';
import type { Clip, Frame, SourceKind } from './types';

export interface ColumnConfig {
  id: 'a' | 'b';
  variant: 'before' | 'after';
  title: string;
  tag: string;
  defaultSource: SourceKind;
}

function columnTemplate(cfg: ColumnConfig): string {
  const id = cfg.id;
  return `
    <div class="col-head">
      <div class="col-title">
        <span class="col-tag" aria-hidden="true">${cfg.tag}</span>
        <h2>${cfg.title}</h2>
        <span class="col-source-name" data-testid="source-name-${id}">内置演示 · 齿轮组（带帧号）</span>
      </div>
      <div class="source-switch" role="group" aria-label="${cfg.title}输入来源">
        <label>
          <input type="radio" name="source-${id}" value="demo" data-testid="source-demo-${id}" ${cfg.defaultSource === 'demo' ? 'checked' : ''} />
          内置演示
        </label>
        <label>
          <input type="radio" name="source-${id}" value="camera" data-testid="source-camera-${id}" ${cfg.defaultSource === 'camera' ? 'checked' : ''} />
          摄像头
        </label>
      </div>
    </div>

    <div class="live-wrap" data-testid="live-wrap-${id}">
      <canvas class="live-canvas" width="640" height="360" data-testid="live-canvas-${id}" aria-label="${cfg.title}实时取景画面"></canvas>
      <div class="live-overlay live-state-pill">
        <span class="live-dot" data-testid="live-dot-${id}"></span>
        <span data-testid="live-state-${id}">取景启动中…</span>
      </div>
      <div class="live-overlay live-frame-pill" data-testid="live-frame-${id}">帧 #000000</div>
      <div class="live-overlay live-cache-pill" data-testid="cache-count-${id}" data-cache-frames="0" data-cache-span-ms="0">缓存 0 帧 · 0.00 s</div>
      <div class="cache-bar-track" aria-hidden="true">
        <div class="cache-bar-fill" data-testid="cache-bar-${id}"></div>
      </div>
      <div class="source-error" data-testid="source-error-${id}" hidden>
        <span class="err-title">来源不可用</span>
        <span data-testid="source-error-text-${id}"></span>
        <button type="button" class="btn btn-ghost" data-testid="source-error-demo-${id}">改用内置演示</button>
      </div>
    </div>

    <div class="col-actions">
      <button type="button" class="btn btn-primary" data-testid="save-btn-${id}" disabled
        title="留住点击瞬间缓存里的最近 3 秒帧；已有片段时再次点击即为换片（只替换本栏）">
        留片
      </button>
      <button type="button" class="btn" data-testid="restart-btn-${id}"
        title="重开取景：仅清空本栏 3 秒缓存并重新取流；已留片段保留，有新帧后才能再次留片/换片">
        重开取景
      </button>
      <span class="save-hint">留住最近 ${BUFFER_WINDOW_MS / 1000} 秒缓存帧</span>
      <span class="clip-status" data-testid="clip-status-${id}">尚未留片</span>
    </div>

    <div class="compare-wrap" data-testid="compare-wrap-${id}">
      <canvas class="compare-canvas" width="640" height="360" data-testid="compare-canvas-${id}"
        aria-label="${cfg.title}留片片段在共用时间轴所选时刻的帧"></canvas>
      <div class="blank-state" data-testid="blank-${id}">
        <div class="blank-icon" aria-hidden="true">⚙</div>
        <p data-testid="blank-text-${id}">本栏尚未留片：对准齿轮后点「留片」，留住当时缓存里的最近 3 秒</p>
        <span class="blank-reason" data-testid="blank-reason-${id}" hidden></span>
      </div>
      <div class="compare-badges">
        <span class="badge rel is-empty" data-testid="rel-time-${id}" data-rel-ms="">相对 —</span>
        <span class="badge frame" data-testid="frame-no-${id}" data-frame-no="">帧号 —</span>
        <span class="badge wall" data-testid="frame-wall-${id}">拍摄时刻 —</span>
      </div>
    </div>

    <div class="clip-meta" data-testid="clip-meta-${id}">
      <span class="meta-empty">还没有保留片段；留片后这里显示零点、帧号范围与重叠判断所需的时间区间。</span>
    </div>
  `;
}

export class ColumnController {
  readonly el: HTMLElement;
  private readonly cfg: ColumnConfig;
  private readonly buffer = new FrameBuffer();
  private clip: Clip | null = null;
  private source: DemoSource | CameraSource | null = null;
  private sourceKind: SourceKind;
  private scrubRel = 0;
  private takeCount = 0;
  private fpsEma = 0;
  private lastFrameT: number | null = null;
  private busy = false;
  /** 来源启动代次：切换/重开后使旧的异步启动回调失效。 */
  private sourceSeq = 0;
  private onClipChange: (() => void) | null = null;

  // DOM 引用
  private readonly liveCanvas: HTMLCanvasElement;
  private readonly liveDot: HTMLElement;
  private readonly liveState: HTMLElement;
  private readonly liveFrame: HTMLElement;
  private readonly cacheCount: HTMLElement;
  private readonly cacheBar: HTMLElement;
  private readonly errorBox: HTMLElement;
  private readonly errorText: HTMLElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly clipStatus: HTMLElement;
  private readonly compareWrap: HTMLElement;
  private readonly compareCanvas: HTMLCanvasElement;
  private readonly compareCtx: CanvasRenderingContext2D;
  private readonly blankBox: HTMLElement;
  private readonly blankText: HTMLElement;
  private readonly blankReason: HTMLElement;
  private readonly relBadge: HTMLElement;
  private readonly frameBadge: HTMLElement;
  private readonly wallBadge: HTMLElement;
  private readonly clipMeta: HTMLElement;
  private readonly sourceName: HTMLElement;

  constructor(cfg: ColumnConfig, el: HTMLElement) {
    this.cfg = cfg;
    this.el = el;
    this.sourceKind = cfg.defaultSource;
    el.innerHTML = columnTemplate(cfg);
    el.dataset.columnId = cfg.id;

    const q = <T extends HTMLElement>(testid: string): T => {
      const node = el.querySelector<T>(`[data-testid="${testid}"]`);
      if (!node) throw new Error(`缺少元素 [data-testid="${testid}"]`);
      return node;
    };

    this.liveCanvas = q<HTMLCanvasElement>(`live-canvas-${cfg.id}`);
    this.liveDot = q(`live-dot-${cfg.id}`);
    this.liveState = q(`live-state-${cfg.id}`);
    this.liveFrame = q(`live-frame-${cfg.id}`);
    this.cacheCount = q(`cache-count-${cfg.id}`);
    this.cacheBar = q(`cache-bar-${cfg.id}`);
    this.errorBox = q(`source-error-${cfg.id}`);
    this.errorText = q(`source-error-text-${cfg.id}`);
    this.saveBtn = q<HTMLButtonElement>(`save-btn-${cfg.id}`);
    this.restartBtn = q<HTMLButtonElement>(`restart-btn-${cfg.id}`);
    this.clipStatus = q(`clip-status-${cfg.id}`);
    this.compareWrap = q(`compare-wrap-${cfg.id}`);
    this.compareCanvas = q<HTMLCanvasElement>(`compare-canvas-${cfg.id}`);
    const cctx = this.compareCanvas.getContext('2d');
    if (!cctx) throw new Error('对照画布不支持 Canvas 2D');
    this.compareCtx = cctx;
    this.blankBox = q(`blank-${cfg.id}`);
    this.blankText = q(`blank-text-${cfg.id}`);
    this.blankReason = q(`blank-reason-${cfg.id}`);
    this.relBadge = q(`rel-time-${cfg.id}`);
    this.frameBadge = q(`frame-no-${cfg.id}`);
    this.wallBadge = q(`frame-wall-${cfg.id}`);
    this.clipMeta = q(`clip-meta-${cfg.id}`);
    this.sourceName = q(`source-name-${cfg.id}`);

    this.saveBtn.addEventListener('click', () => this.saveClip());
    this.restartBtn.addEventListener('click', () => {
      void this.restartCapture();
    });
    const errorDemoBtn = q<HTMLButtonElement>(`source-error-demo-${cfg.id}`);
    errorDemoBtn.addEventListener('click', () => {
      const radio = el.querySelector<HTMLInputElement>(`input[name="source-${cfg.id}"][value="demo"]`);
      if (radio) radio.checked = true;
      void this.switchSource('demo');
    });
    el.querySelectorAll<HTMLInputElement>(`input[name="source-${cfg.id}"]`).forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) void this.switchSource(radio.value as SourceKind);
      });
    });
  }

  /** 由 main 注入：任一栏留片/换片后刷新全局重叠提示。 */
  setClipChangeListener(fn: () => void): void {
    this.onClipChange = fn;
  }

  getClip(): Clip | null {
    return this.clip;
  }

  getSourceKind(): SourceKind {
    return this.sourceKind;
  }

  /** 页面启动：按默认来源开始取景。 */
  async start(): Promise<void> {
    await this.launchSource(this.sourceKind);
  }

  // ---------------- 来源管理 ----------------

  private async switchSource(kind: SourceKind): Promise<void> {
    if (this.busy) return;
    this.sourceKind = kind;
    this.sourceName.textContent = kind === 'demo' ? '内置演示 · 齿轮组（带帧号）' : '摄像头 · 实时取景';
    this.teardownSource();
    this.buffer.clear(); // 不同来源的帧不混在同一缓存
    this.fpsEma = 0;
    this.lastFrameT = null;
    this.updateCacheUi();
    this.updateSaveEnabled();
    await this.launchSource(kind);
  }

  /** 重开取景：只清空本栏缓存并重新取流；已留片段原样保留。 */
  async restartCapture(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.restartBtn.disabled = true;
    this.liveState.textContent = '正在重开取景…';
    this.teardownSource();
    this.buffer.clear(); // 关键契约：重开只清空缓存
    this.fpsEma = 0;
    this.lastFrameT = null;
    this.updateCacheUi();
    this.updateSaveEnabled(); // 缓存为空 → 留片/换片键禁用，直到新帧到达
    this.el.dataset.restartedAt = String(Date.now());
    await this.launchSource(this.sourceKind);
    this.restartBtn.disabled = false;
    this.busy = false;
  }

  private teardownSource(): void {
    this.source?.stop();
    this.source = null;
  }

  private async launchSource(kind: SourceKind): Promise<void> {
    const seq = ++this.sourceSeq;
    this.hideError();
    if (kind === 'demo') {
      const src = new DemoSource(this.cfg.variant);
      this.source = src;
      src.start(this.liveCanvas, (f) => this.handleFrame(f));
      this.setLiveRunning(true, '取景中 · 内置演示');
      return;
    }
    const src = new CameraSource();
    this.source = src;
    this.setLiveRunning(false, '正在打开摄像头…');
    const err = await src.start(this.liveCanvas, (f) => this.handleFrame(f));
    if (seq !== this.sourceSeq) return; // 启动期间已切换来源或重开
    if (err) {
      this.showError(err);
      this.setLiveRunning(false, '摄像头不可用');
      return;
    }
    this.setLiveRunning(true, '取景中 · 摄像头');
  }

  private setLiveRunning(running: boolean, stateText: string): void {
    this.liveDot.classList.toggle('is-idle', !running);
    this.liveState.textContent = stateText;
  }

  private showError(message: string): void {
    this.errorText.textContent = message;
    this.errorBox.hidden = false;
  }

  private hideError(): void {
    this.errorBox.hidden = true;
    this.errorText.textContent = '';
  }

  // ---------------- 帧进入缓存 ----------------

  private handleFrame(frame: Frame): void {
    if (this.lastFrameT !== null) {
      const dt = frame.t - this.lastFrameT;
      if (dt > 0 && dt < 1000) {
        const inst = 1000 / dt;
        this.fpsEma = this.fpsEma === 0 ? inst : this.fpsEma * 0.85 + inst * 0.15;
      }
    }
    this.lastFrameT = frame.t;

    this.buffer.push(frame);
    this.liveFrame.textContent = `帧 ${formatFrameNo(frame.frameNo)} · ${Math.round(this.fpsEma) || 0} fps`;
    this.updateCacheUi();
    this.updateSaveEnabled();
  }

  private updateCacheUi(): void {
    const size = this.buffer.size;
    const span = this.buffer.spanMs;
    this.cacheCount.textContent = `缓存 ${size} 帧 · ${(span / 1000).toFixed(2)} s`;
    this.cacheCount.dataset.cacheFrames = String(size);
    this.cacheCount.dataset.cacheSpanMs = String(Math.round(span));
    this.cacheBar.style.width = `${Math.min(100, (span / BUFFER_WINDOW_MS) * 100).toFixed(1)}%`;
  }

  private updateSaveEnabled(): void {
    // 统一规则：缓存里没有帧就不能留片/换片（重开后需等新帧）。
    this.saveBtn.disabled = this.buffer.size === 0 || this.busy;
  }

  // ---------------- 留片 / 换片 ----------------

  saveClip(): void {
    if (this.buffer.size === 0) return; // 按钮禁用时的双保险
    const anchorT = performance.now(); // 按键时刻 = 本栏零点
    const anchorWall = Date.now();
    const frames = this.buffer.takeAll(); // 留住当时缓存里的帧，取景缓存即刻开始累积新帧

    if (this.clip) disposeClipFrames(this.clip.frames); // 换片：释放旧片段位图
    this.takeCount += 1;
    this.clip = {
      id: nextClipId(this.cfg.id),
      anchorT,
      anchorWall,
      frames,
      source: this.sourceKind,
      take: this.takeCount,
    };

    this.el.dataset.clipId = this.clip.id;
    this.el.dataset.clipTake = String(this.takeCount);
    this.el.dataset.clipAnchorWall = String(anchorWall);
    this.clipStatus.textContent = `已留片 · 第 ${this.takeCount} 次（再点即换片，仅本栏）`;
    this.clipStatus.classList.add('is-saved');
    this.renderClipMeta();
    this.updateSaveEnabled(); // 刚把缓存移交，需等新帧才能再次留片
    this.renderScrub();
    this.onClipChange?.();
  }

  private renderClipMeta(): void {
    const clip = this.clip;
    if (!clip) return;
    const first = clip.frames[0];
    const last = clip.frames[clip.frames.length - 1];
    this.clipMeta.textContent = '';
    const items: Array<[string, string]> = [
      ['片段', `第 ${clip.take} 次 · ${clip.id}`],
      ['零点(按键)', formatWall(clip.anchorWall)],
      ['帧号范围', `${formatFrameNo(first.frameNo)}–${formatFrameNo(last.frameNo)}`],
      ['帧数', String(clip.frames.length)],
      ['跨度', `${((last.t - first.t) / 1000).toFixed(2)} s`],
      ['来源', clip.source === 'demo' ? '内置演示' : '摄像头'],
    ];
    for (const [k, v] of items) {
      const span = document.createElement('span');
      span.className = 'meta-item';
      const key = document.createElement('span');
      key.textContent = `${k} `;
      const val = document.createElement('code');
      val.textContent = v;
      span.append(key, val);
      this.clipMeta.appendChild(span);
    }
    this.clipMeta.dataset.clipId = clip.id;
  }

  // ---------------- 共用时间轴驱动的选帧渲染 ----------------

  setScrubRel(relMs: number): void {
    this.scrubRel = relMs;
    this.renderScrub();
  }

  renderScrub(): void {
    const clip = this.clip;
    if (!clip) {
      this.showBlank('本栏尚未留片：对准齿轮后点「留片」，留住当时缓存里的最近 3 秒', null);
      this.setBadgesEmpty();
      this.compareCtx.clearRect(0, 0, this.compareCanvas.width, this.compareCanvas.height);
      this.el.dataset.scrubBlank = 'true';
      return;
    }

    const targetT = clip.anchorT + this.scrubRel;
    const frame = latestFrameAtOrBefore(clip.frames, targetT);

    if (!frame) {
      const firstRel = frame === null ? clip.frames[0].t - clip.anchorT : 0;
      this.showBlank('时间轴所选时刻早于本片段首帧，按约定留空', {
        reason: `所选 ${formatRelMs(this.scrubRel)} ＜ 首帧相对 ${formatRelMs(firstRel)}`,
      });
      this.setBadgesEmpty();
      this.compareCtx.clearRect(0, 0, this.compareCanvas.width, this.compareCanvas.height);
      this.el.dataset.scrubBlank = 'true';
      return;
    }

    this.hideBlank();
    this.compareWrap.classList.remove('is-blank');
    this.compareCtx.imageSmoothingEnabled = true;
    this.compareCtx.drawImage(frame.bitmap, 0, 0, this.compareCanvas.width, this.compareCanvas.height);

    const rel = frame.t - clip.anchorT;
    this.relBadge.textContent = `相对 ${formatRelMs(rel)}`;
    this.relBadge.classList.remove('is-empty');
    this.relBadge.dataset.relMs = String(Math.round(rel));
    this.frameBadge.textContent = `帧号 ${formatFrameNo(frame.frameNo)}`;
    this.frameBadge.dataset.frameNo = String(frame.frameNo);
    this.wallBadge.textContent = `拍摄 ${formatWall(frame.wall)}`;

    this.el.dataset.scrubBlank = 'false';
    this.el.dataset.shownFrameNo = String(frame.frameNo);
    this.el.dataset.shownRelMs = String(Math.round(rel));
    this.el.dataset.shownWall = String(frame.wall);
  }

  private showBlank(text: string, detail: { reason: string } | null): void {
    this.blankBox.hidden = false;
    this.compareWrap.classList.add('is-blank');
    this.blankText.textContent = text;
    if (detail) {
      this.blankReason.textContent = detail.reason;
      this.blankReason.hidden = false;
    } else {
      this.blankReason.textContent = '';
      this.blankReason.hidden = true;
    }
  }

  private hideBlank(): void {
    this.blankBox.hidden = true;
    this.blankReason.hidden = true;
    this.compareWrap.classList.remove('is-blank');
  }

  private setBadgesEmpty(): void {
    this.relBadge.textContent = '相对 —';
    this.relBadge.classList.add('is-empty');
    this.relBadge.dataset.relMs = '';
    this.frameBadge.textContent = '帧号 —';
    this.frameBadge.dataset.frameNo = '';
    this.wallBadge.textContent = '拍摄时刻 —';
    delete this.el.dataset.shownFrameNo;
    delete this.el.dataset.shownRelMs;
  }
}
