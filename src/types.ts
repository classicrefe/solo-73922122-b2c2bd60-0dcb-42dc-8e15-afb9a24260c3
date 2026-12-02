/** 一帧捕获画面。bitmap 归属于缓存或某个已留片段，淘汰/替换时由拥有者 close。 */
export interface Frame {
  /** 该来源内从 0 开始的捕获序号 */
  seq: number;
  /** 演示画面上烧录的帧号（从 1 开始）；摄像头来源为捕获序号 + 1 */
  frameNo: number;
  /** 捕获时刻，performance.now() 单调时钟（ms），用于相对时间计算 */
  t: number;
  /** 捕获时刻，Date.now() 墙钟（ms），用于判断两段保留区间是否重叠 */
  wall: number;
  width: number;
  height: number;
  bitmap: ImageBitmap;
  source: SourceKind;
}

export type SourceKind = 'demo' | 'camera';

/** 对照画面上的框选矩形，坐标为对照画布原生像素坐标系（640×360）。 */
export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 一次「留片」留住的片段：按键时刻为零点，frames 按 t 升序，全部不晚于 anchorT。 */
export interface Clip {
  id: string;
  /** 留片按键时刻（performance.now 时钟），即相对时间零点 */
  anchorT: number;
  /** 留片按键时刻（墙钟） */
  anchorWall: number;
  /** 留住的缓存帧（所有权已从缓存转移到片段） */
  frames: Frame[];
  /** 留片时使用的来源 */
  source: SourceKind;
  /** 留片序号（本栏第几次留片/换片，从 1 开始） */
  take: number;
}

export interface SourceStatus {
  kind: SourceKind;
  label: string;
  running: boolean;
  error: string | null;
  fps: number;
}
