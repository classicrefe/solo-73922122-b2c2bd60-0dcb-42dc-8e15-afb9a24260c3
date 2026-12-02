import type { SourceKind } from './types';
import { DEMO_HEIGHT, DEMO_WIDTH } from './demo-source';
import type { FrameHandler } from './demo-source';

const CAM_FPS = 30;

/** 摄像头来源：取流后把视频按 cover 方式绘制到 640×360 取景画布，再快照入缓存。 */
export class CameraSource {
  readonly kind: SourceKind = 'camera';
  private rafId = 0;
  private running = false;
  private ctx: CanvasRenderingContext2D | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private handler: FrameHandler | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private lastCaptureAt = 0;
  private captureCount = 0;
  private deliveryChain: Promise<void> = Promise.resolve();
  private startError: string | null = null;

  /** 启动成功返回 null；失败返回可展示的中文错误信息；被 stop() 取消也返回 null（由列控制器按代次忽略）。 */
  async start(canvas: HTMLCanvasElement, onFrame: FrameHandler): Promise<string | null> {
    this.canvas = canvas;
    canvas.width = DEMO_WIDTH;
    canvas.height = DEMO_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return '当前浏览器不支持 Canvas 2D';
    this.ctx = ctx;
    this.handler = onFrame;
    this.running = true;

    if (!navigator.mediaDevices?.getUserMedia) {
      this.running = false;
      return '当前环境不支持摄像头（需 HTTPS 或 localhost，且浏览器允许媒体设备）。可切换到「内置演示」。';
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 960 },
          height: { ideal: 540 },
          facingMode: 'environment',
        },
        audio: false,
      });
    } catch (err) {
      const e = err as DOMException;
      const reason =
        e?.name === 'NotAllowedError'
          ? '摄像头权限被拒绝'
          : e?.name === 'NotFoundError'
            ? '未检测到摄像头设备'
            : e?.name === 'NotReadableError'
              ? '摄像头被其他应用占用'
              : `摄像头打开失败（${e?.name ?? 'UnknownError'}）`;
      this.startError = `${reason}。可切换到「内置演示」继续对照。`;
      this.running = false;
      return this.startError;
    }

    // 等待授权期间可能已被切换来源 / 重开取消：释放刚拿到的流并静默退出。
    if (!this.running) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }

    this.stream = stream;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;
    this.video = video;
    try {
      await video.play();
    } catch {
      // 某些浏览器需要再次触发；不致命，rAF 里会等 readyState。
    }

    if (!this.running) {
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      return null;
    }

    this.captureCount = 0;
    this.lastCaptureAt = 0;
    this.deliveryChain = Promise.resolve();

    const loop = (now: number) => {
      if (!this.running) return;
      this.drawVideoFrame();
      if (now - this.lastCaptureAt >= 1000 / CAM_FPS - 0.5 && video.readyState >= 2 && video.videoWidth > 0) {
        this.lastCaptureAt = now;
        this.scheduleCapture(now);
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
    return null;
  }

  /** cover 适配：居中裁剪视频源，铺满 640×360。 */
  private drawVideoFrame(): void {
    const ctx = this.ctx;
    const video = this.video;
    if (!ctx || !video || video.readyState < 2 || video.videoWidth === 0) {
      if (ctx) {
        ctx.fillStyle = '#05070a';
        ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);
      }
      return;
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const targetRatio = DEMO_WIDTH / DEMO_HEIGHT;
    const srcRatio = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;
    if (srcRatio > targetRatio) {
      sw = vh * targetRatio;
      sx = (vw - sw) / 2;
    } else {
      sh = vw / targetRatio;
      sy = (vh - sh) / 2;
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, DEMO_WIDTH, DEMO_HEIGHT);
  }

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
          source: 'camera',
        });
      })
      .catch(() => undefined);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.handler = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.ctx = null;
    this.canvas = null;
  }
}
