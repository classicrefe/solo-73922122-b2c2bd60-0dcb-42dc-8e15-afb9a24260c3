import type { Frame, SourceKind } from './types';

export const DEMO_WIDTH = 640;
export const DEMO_HEIGHT = 360;
export const DEMO_FPS = 30;

export type DemoVariant = 'before' | 'after';

interface GearSpec {
  cx: number;
  cy: number;
  teeth: number;
  pitchR: number;
  outerR: number;
  rootR: number;
  /** 静态安装角（相对 x 轴，弧度），决定与谁啮合 */
  mount: number;
  /** 相对主驱动的传动比系数（含方向） */
  ratio: number;
  /** 啮合相位常数，让齿与槽大致对齐 */
  phase: number;
  fillInner: string;
  fillOuter: string;
  stroke: string;
  hub: string;
  spokes: number;
}

/** 齿轮组布局：一只大铜轮驱动两只钢轮，再带一只小铜轮，铺满画面。 */
function buildGears(): GearSpec[] {
  const m = 7.1; // 模数
  const g1: GearSpec = {
    cx: 222, cy: 198, teeth: 26,
    pitchR: (m * 26) / 2, outerR: (m * 26) / 2 + m, rootR: (m * 26) / 2 - 1.25 * m,
    mount: 0, ratio: 1, phase: 0,
    fillInner: '#7c4f1d', fillOuter: '#e7b567', stroke: '#4d300f', hub: '#3a260c', spokes: 5,
  };
  const g2 = meshPartner(g1, 17, -0.46, '#8d9cae', '#d7e0ea', '#33404f', '#2a3440', 5);
  const g3 = meshPartner(g2, 13, 0.98, '#5f6d7e', '#aebdcd', '#2c3744', '#232c37', 4);
  const g4 = meshPartner(g1, 12, 2.52, '#8a5a24', '#d9a45b', '#432a0d', '#33220a', 4);
  return [g4, g3, g2, g1]; // 小轮先画，大轮后画（重叠处层级自然）
}

function meshPartner(
  parent: GearSpec,
  teeth: number,
  mountAngle: number,
  inner: string,
  outer: string,
  stroke: string,
  hub: string,
  spokes: number,
): GearSpec {
  const m = (2 * parent.pitchR) / parent.teeth;
  const pitchR = (m * teeth) / 2;
  const dist = parent.pitchR + pitchR;
  // 外啮合：转向相反、转速比 = 齿数反比；相位补偿使接触点齿槽相对。
  const ratio = (-parent.ratio * parent.teeth) / teeth;
  const phase = mountAngle + Math.PI / teeth + (parent.phase + parent.mount) * (parent.teeth / teeth) * -1;
  return {
    cx: parent.cx + Math.cos(mountAngle) * dist,
    cy: parent.cy + Math.sin(mountAngle) * dist,
    teeth, pitchR,
    outerR: pitchR + m,
    rootR: pitchR - 1.25 * m,
    mount: mountAngle,
    ratio,
    phase,
    fillInner: inner, fillOuter: outer, stroke, hub, spokes,
  };
}

const GEARS = buildGears();

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawGear(ctx: CanvasRenderingContext2D, g: GearSpec, rotation: number): void {
  const step = (Math.PI * 2) / g.teeth;
  ctx.save();
  ctx.translate(g.cx, g.cy);
  ctx.rotate(rotation);

  // 齿廓（梯形齿 + 齿根圆）
  const grad = ctx.createRadialGradient(-g.outerR * 0.3, -g.outerR * 0.35, g.rootR * 0.2, 0, 0, g.outerR * 1.05);
  grad.addColorStop(0, g.fillOuter);
  grad.addColorStop(0.55, g.fillInner);
  grad.addColorStop(1, g.stroke);

  ctx.beginPath();
  for (let i = 0; i < g.teeth; i++) {
    const a = i * step;
    const pts: Array<[number, number]> = [
      [g.rootR, a + 0.10 * step],
      [g.outerR, a + 0.30 * step],
      [g.outerR, a + 0.70 * step],
      [g.rootR, a + 0.90 * step],
    ];
    pts.forEach(([r, ang], idx) => {
      const x = Math.cos(ang) * r;
      const y = Math.sin(ang) * r;
      if (i === 0 && idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  }
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = g.stroke;
  ctx.stroke();

  // 齿根环
  ctx.beginPath();
  ctx.arc(0, 0, g.rootR * 0.985, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke();

  // 辐条
  for (let i = 0; i < g.spokes; i++) {
    ctx.save();
    ctx.rotate((i / g.spokes) * Math.PI * 2);
    const sg = ctx.createLinearGradient(0, -g.rootR * 0.16, 0, g.rootR * 0.16);
    sg.addColorStop(0, g.fillOuter);
    sg.addColorStop(0.5, g.fillInner);
    sg.addColorStop(1, g.stroke);
    roundedRect(ctx, g.rootR * 0.18, -g.rootR * 0.13, g.rootR * 0.72, g.rootR * 0.26, g.rootR * 0.1);
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = g.stroke;
    ctx.stroke();
    ctx.restore();
  }

  // 轮毂 + 轴孔 + 螺栓
  const hubR = g.pitchR * 0.26;
  const hg = ctx.createRadialGradient(-hubR * 0.4, -hubR * 0.4, hubR * 0.1, 0, 0, hubR);
  hg.addColorStop(0, g.fillOuter);
  hg.addColorStop(1, g.hub);
  ctx.beginPath();
  ctx.arc(0, 0, hubR, 0, Math.PI * 2);
  ctx.fillStyle = hg;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = g.stroke;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, hubR * 0.42, 0, Math.PI * 2);
  ctx.fillStyle = '#0a0d12';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.stroke();

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * hubR * 0.72, Math.sin(a) * hubR * 0.72, Math.max(1.6, hubR * 0.09), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fill();
  }
  ctx.restore();
}

function drawBackdrop(ctx: CanvasRenderingContext2D, variant: DemoVariant, timeSec: number): void {
  const bg = ctx.createLinearGradient(0, 0, 0, DEMO_HEIGHT);
  bg.addColorStop(0, '#202733');
  bg.addColorStop(0.55, '#141a23');
  bg.addColorStop(1, '#0c1017');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);

  // 工作台网格
  ctx.strokeStyle = 'rgba(148, 170, 200, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= DEMO_WIDTH; x += 32) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, DEMO_HEIGHT);
  }
  for (let y = 0; y <= DEMO_HEIGHT; y += 32) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(DEMO_WIDTH, y + 0.5);
  }
  ctx.stroke();

  // 聚光
  const spot = ctx.createRadialGradient(260, 150, 30, 260, 170, 380);
  const tint = variant === 'before' ? '240, 163, 94' : '94, 200, 240';
  spot.addColorStop(0, `rgba(${tint}, 0.16)`);
  spot.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);

  // 底部台面阴影线
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(0, DEMO_HEIGHT - 26, DEMO_WIDTH, 26);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.moveTo(0, DEMO_HEIGHT - 26.5);
  ctx.lineTo(DEMO_WIDTH, DEMO_HEIGHT - 26.5);
  ctx.stroke();

  // 轻微扫光，暗示时间流动
  const sweepX = ((timeSec * 60) % (DEMO_WIDTH + 260)) - 130;
  const sweep = ctx.createLinearGradient(sweepX - 90, 0, sweepX + 90, 0);
  sweep.addColorStop(0, 'rgba(255,255,255,0)');
  sweep.addColorStop(0.5, 'rgba(255,255,255,0.035)');
  sweep.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT - 26);
}

function drawFrameHud(ctx: CanvasRenderingContext2D, frameNo: number, variant: DemoVariant): void {
  const accent = variant === 'before' ? '#f0a35e' : '#5ec8f0';
  const label = variant === 'before' ? '调校前 · 齿隙抖动' : '调校后 · 平稳啮合';

  // 左上：烧录帧号（需求重点，保存进片段后依然可见）
  const hudText = `演示帧号 ${String(frameNo).padStart(6, '0')}`;
  ctx.font = '700 21px "SFMono-Regular", Consolas, Menlo, monospace';
  const tw = ctx.measureText(hudText).width;
  roundedRect(ctx, 12, 10, tw + 34, 38, 9);
  ctx.fillStyle = 'rgba(5, 8, 12, 0.72)';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(27, 29, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2f6fb';
  ctx.textBaseline = 'middle';
  ctx.fillText(hudText, 40, 30);

  // 右上：状态与时间
  ctx.font = '600 13px "PingFang SC", "Microsoft YaHei", sans-serif';
  const rw = ctx.measureText(label).width;
  roundedRect(ctx, DEMO_WIDTH - 12 - rw - 22, 12, rw + 22, 26, 8);
  ctx.fillStyle = 'rgba(5, 8, 12, 0.66)';
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.textAlign = 'right';
  ctx.fillText(label, DEMO_WIDTH - 23, 26);
  ctx.textAlign = 'left';
}

/** 渲染一帧演示画面到 ctx（timeSec 为来源启动后的秒数）。 */
export function renderDemoFrame(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  frameNo: number,
  variant: DemoVariant,
): void {
  ctx.clearRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);
  drawBackdrop(ctx, variant, timeSec);

  // 主驱动角：调校后恒定角速度；调校前叠加低频不规则（未调好的齿隙/游丝抖动）。
  const omega1 = 0.85; // rad/s
  let drive = omega1 * timeSec;
  let vibX = 0;
  let vibY = 0;
  if (variant === 'before') {
    drive += 0.055 * Math.sin(timeSec * 7.1) + 0.018 * Math.sin(timeSec * 16.7 + 1.3);
    vibX = 0.9 * Math.sin(timeSec * 31.0);
    vibY = 0.7 * Math.sin(timeSec * 27.0 + 0.6);
  }

  ctx.save();
  ctx.translate(vibX, vibY);
  for (const g of GEARS) {
    let rot = g.phase + g.ratio * drive;
    if (variant === 'before' && g.teeth !== 26) {
      // 从动轮因齿隙产生微小滞后/回摆
      rot += 0.05 * Math.sin(timeSec * 5.3 + g.cx * 0.05) * (g.teeth / 26);
    }
    drawGear(ctx, g, rot);
  }
  ctx.restore();

  drawFrameHud(ctx, frameNo, variant);
}

export type FrameHandler = (frame: Frame) => void;

/** 带帧号的内置演示来源：rAF 渲染、约 30fps 快照为 ImageBitmap 输出。 */
export class DemoSource {
  readonly kind: SourceKind = 'demo';
  private rafId = 0;
  private running = false;
  private ctx: CanvasRenderingContext2D | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private handler: FrameHandler | null = null;
  private startPerf = 0;
  private lastCaptureAt = 0;
  private captureCount = 0;
  /** 只串行化“帧回调投递”顺序；位图快照在渲染当帧同步发起，保证烧录帧号与画面一致。 */
  private deliveryChain: Promise<void> = Promise.resolve();

  constructor(private readonly variant: DemoVariant) {}

  start(canvas: HTMLCanvasElement, onFrame: FrameHandler): void {
    this.canvas = canvas;
    canvas.width = DEMO_WIDTH;
    canvas.height = DEMO_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D');
    this.ctx = ctx;
    this.handler = onFrame;
    this.running = true;
    this.captureCount = 0;
    this.lastCaptureAt = 0;
    this.startPerf = performance.now();
    this.deliveryChain = Promise.resolve();

    const loop = (now: number) => {
      if (!this.running || !this.ctx) return;
      const timeSec = (now - this.startPerf) / 1000;
      // 画面按 rAF 流畅重绘；帧号在捕获时递增，烧录的是该捕获帧序号。
      const nextFrameNo = this.captureCount + 1;
      renderDemoFrame(this.ctx, timeSec, nextFrameNo, this.variant);
      if (now - this.lastCaptureAt >= 1000 / DEMO_FPS - 0.5) {
        this.lastCaptureAt = now;
        this.scheduleCapture(now);
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  /**
   * 在渲染当帧的 rAF 任务里同步调用 createImageBitmap 完成快照（内容与烧录帧号一致），
   * 再用 Promise 链保证帧回调按序号顺序投递。
   */
  private scheduleCapture(rafNow: number): void {
    const count = ++this.captureCount;
    const t = rafNow;
    const wall = Date.now();
    const snapshot = createImageBitmap(this.canvas!);
    this.deliveryChain = this.deliveryChain
      .then(async () => {
        let bitmap: ImageBitmap;
        try {
          bitmap = await snapshot;
        } catch {
          return;
        }
        if (!this.running || !this.handler) {
          bitmap.close();
          return;
        }
        this.handler({
          seq: count - 1,
          frameNo: count,
          t,
          wall,
          width: DEMO_WIDTH,
          height: DEMO_HEIGHT,
          bitmap,
          source: 'demo',
        });
      })
      .catch(() => { /* 单帧失败不影响循环 */ });
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.handler = null;
    this.ctx = null;
    this.canvas = null;
  }
}
