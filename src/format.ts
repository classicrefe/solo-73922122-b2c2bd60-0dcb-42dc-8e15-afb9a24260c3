import type { Frame } from './types';

/** 格式化为带正负号的秒数，保留 3 位小数，使用排版减号 U+2212。 */
export function formatRelMs(ms: number): string {
  const sign = ms < 0 ? '−' : ms > 0 ? '+' : '';
  const abs = Math.abs(ms) / 1000;
  return `${sign}${abs.toFixed(3)} s`;
}

/** 紧凑格式，用于时间轴刻度等。 */
export function formatSecShort(ms: number): string {
  const sign = ms < 0 ? '−' : '';
  return `${sign}${(Math.abs(ms) / 1000).toFixed(0)} s`;
}

/** 墙钟格式 HH:MM:SS.mmm */
export function formatWall(epochMs: number): string {
  const d = new Date(epochMs);
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** 帧号补零，演示烧录与 UI 徽章共用同一格式。 */
export function formatFrameNo(frameNo: number): string {
  return `#${String(frameNo).padStart(6, '0')}`;
}

let clipSeq = 0;
export function nextClipId(columnId: string): string {
  clipSeq += 1;
  return `clip-${columnId}-${Date.now().toString(36)}-${clipSeq}`;
}

/**
 * 在按 t 升序的帧数组中，找 t <= targetT 的最后一帧（即“不晚于所选时刻的最近一帧”）。
 * 若 targetT 早于首帧，返回 null（调用方据此显示“首帧之前留空”）。
 */
export function latestFrameAtOrBefore(frames: readonly Frame[], targetT: number): Frame | null {
  let lo = 0;
  let hi = frames.length - 1;
  let answer: Frame | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = frames[mid];
    if (f.t <= targetT) {
      answer = f;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return answer;
}
