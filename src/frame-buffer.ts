import type { Frame } from './types';

/** 取景缓存窗口：只留最近 3 秒。 */
export const BUFFER_WINDOW_MS = 3000;
/** 安全上限：防止异常高帧率下内存膨胀（30fps×3s≈90，60fps×3s=180）。 */
export const BUFFER_MAX_FRAMES = 240;

/**
 * 每栏独立的滚动帧缓存。
 * - push 时按时间窗口淘汰旧帧并 close 其 ImageBitmap；
 * - takeAll 把当前帧所有权整体移交给「留片」片段，缓存清空但不销毁位图
 *   （这正是“留住当时缓存里的帧，取景照常”）。
 */
export class FrameBuffer {
  private frames: Frame[] = [];

  get size(): number {
    return this.frames.length;
  }

  get all(): readonly Frame[] {
    return this.frames;
  }

  get oldestT(): number | null {
    return this.frames.length ? this.frames[0].t : null;
  }

  get newestT(): number | null {
    return this.frames.length ? this.frames[this.frames.length - 1].t : null;
  }

  /** 缓存时间跨度（ms）。 */
  get spanMs(): number {
    if (this.frames.length < 2) return 0;
    return this.frames[this.frames.length - 1].t - this.frames[0].t;
  }

  push(frame: Frame): void {
    this.frames.push(frame);
    const cutoff = frame.t - BUFFER_WINDOW_MS;
    while (this.frames.length > 0 && this.frames[0].t < cutoff) {
      const old = this.frames.shift()!;
      old.bitmap.close();
    }
    while (this.frames.length > BUFFER_MAX_FRAMES) {
      const old = this.frames.shift()!;
      old.bitmap.close();
    }
  }

  /** 清空缓存并释放所有位图（重开取景 / 切换来源时使用；不动已留片段）。 */
  clear(): void {
    for (const f of this.frames) f.bitmap.close();
    this.frames = [];
  }

  /** 取走全部帧（所有权转移给 Clip），缓存重置为空。 */
  takeAll(): Frame[] {
    const taken = this.frames;
    this.frames = [];
    return taken;
  }
}

/** 释放一个已被替换的旧片段持有的位图。 */
export function disposeClipFrames(frames: readonly Frame[]): void {
  for (const f of frames) {
    try {
      f.bitmap.close();
    } catch {
      /* 重复 close 无害 */
    }
  }
}
