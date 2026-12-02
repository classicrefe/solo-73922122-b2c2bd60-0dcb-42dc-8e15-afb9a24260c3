# 齿轮调校前后 · 并排对照页

修表师并排观察调校前后齿轮动作的对照工具。使用 **Vite + TypeScript** 实现，纯前端、无后端、无外部服务，数据只留在浏览器本机。

## 功能

- **两栏并排（A 调校前 / B 调校后）**：每栏独立的取景、缓存、留片片段与状态。
- **两种取景来源**（每栏可独立切换）：
  - **内置演示**：Canvas 绘制的多齿啮合齿轮组，按传动比联动；A 栏带齿隙/速度不规则（调校前），B 栏平稳啮合（调校后）。画面右上角标注状态，**左上角烧录递增帧号**（如 `演示帧号 000123`），留片后帧号随帧保留。
  - **摄像头**：`getUserMedia` 取流，视频按 cover 缩放绘制到 640×360 取景画布；无设备/权限被拒/被占用时显示中文错误，并可一键切回演示。
- **3 秒取景缓存**：每栏独立滚动环形缓存，只保留最近 3 秒（按帧时间戳淘汰，并关闭已淘汰位图）；实时显示缓存帧数、跨度与容量条。
- **留片 / 换片**：点任一栏的「留片」，把**当时缓存里的帧整体留住**（片段所有权转移，不复制位图），取景与缓存照常继续。已有片段后再点同一键即为**换片**，只替换本栏；旧片段位图立即释放。
- **共用时间轴**：一个滑块（−3.000 s → 0，步进 1 ms）同时驱动两栏；**两栏各自以本栏留片按键时刻为零点**。每栏用二分查找取 `t ≤ 零点+所选相对时刻` 的最后一帧（不晚于所选时刻的最近帧），绘制到对照画布，并徽章标出**该帧实际相对时间**、帧号与墙钟拍摄时刻。
- **首帧之前留空**：所选时刻早于本片段首帧时，对照区显示留空占位与原因（所选相对时间 ＜ 首帧相对时间）。
- **重叠可独立换片**：提示条实时计算两段保留区间（墙钟）的重叠毫秒数；即使两段时间区间重叠，两栏片段状态完全独立，可只换其中一栏（另一栏的帧、徽章、像素保持不变）。
- **重开取景**：每栏「重开取景」只停止/重建本栏取流并**清空缓存**（已留片段原样保留，时间轴对照不受影响）；缓存为空时「留片/换片」禁用，**有新帧到达后才恢复可点**。
- 附加：时间轴播放扫帧、回到零点、键盘可操作的原生 range、响应式单列布局、`prefers-reduced-motion` 支持。

## 本地开发

```bash
npm install
npm run dev        # http://localhost:5173 （--host 0.0.0.0）
npm run typecheck  # tsc --noEmit
npm run build      # 类型检查 + 产出 dist/
npm run preview    # 本地预览 dist（http://localhost:4173）
```

摄像头要求安全上下文：`localhost` / `127.0.0.1` 或 HTTPS。自动化/无头环境可用 Chromium 的 `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` 验证摄像头链路。

## Docker Compose 启动

```bash
docker compose up --build
```

启动后访问：

- **http://localhost:5173**（compose 把宿主 5173 映射到容器内 Vite preview 的 4173）
- 或 http://localhost:4173（同时映射）

镜像为多阶段构建：`node:22-alpine` 内 `npm ci` → `npm run build` → 用 `vite preview --host 0.0.0.0 --port 4173` 提供 `dist/`，并带 `fetch /` 健康检查。

停止：`docker compose down`。

> 若宿主机 5173/4173 被占用，可改 `docker-compose.yml` 的端口映射，例如 `"8080:4173"` 后访问 http://localhost:8080。

## 目录结构

```
index.html               页面骨架（两栏容器、共用时间轴、重叠提示）
src/
  main.ts                启动、共用时间轴、播放扫帧、重叠提示条
  column.ts              单栏控制器：模板、来源切换、留片/换片、重开、选帧渲染
  demo-source.ts         内置齿轮演示渲染 + 带帧号 30fps 帧源
  camera-source.ts       摄像头帧源（cover 绘制 + 错误处理）
  frame-buffer.ts        3 秒滚动缓存 / 片段帧释放
  format.ts              相对时间、墙钟、帧号格式与“不晚于”二分查找
  types.ts               Frame / Clip / SourceKind
  styles.css             深色工作台主题与响应式布局
Dockerfile / docker-compose.yml / .dockerignore
verify/                  交付前页上实测脚本（Playwright，不进镜像）
```

## 行为契约（与需求逐条对应）

1. 缓存窗口恒为最近 3000 ms；每栏独立。
2. 「留片」瞬间以 `performance.now()` 按键时刻为零点，留住当前缓存全部帧；之后取景不中断。
3. 共用滑块值 `r`（ms，≤0）对每栏分别映射到 `anchor_i + r`，取不晚于该时刻的最近帧；徽章显示帧真实相对时间 `frame.t - anchor_i`。
4. `r < 首帧相对时间` → 该栏对照区留空并说明。
5. A/B 片段是各自 `Clip` 对象；换片只替换本栏并释放本栏旧位图。
6. 「重开取景」只清本栏缓存并重建取流；`saveBtn.disabled = 缓存帧数 === 0`，新帧到达前不可留片/换片；已留片段与时间轴显示保留。

## 交付前实测

`verify/check.mjs` 用 Playwright + Chromium 在真实浏览器里跑完整流程，共 **34 项断言全部通过**（`verify/results.json`）；另有 `verify/unit-format.ts` 对“不晚于所选时刻的最近帧”二分查找做 **10 项单测全部通过**。覆盖：

- 内置演示帧号持续递增、画布确有齿轮画面；
- 任栏「留片」生成独立片段；时间轴 −3000 处早于首帧 → 留空并显示「所选 ＜ 首帧相对」；零点显示最近帧且相对时间接近 0；
- 紧凑时序下两段保留区间检出重叠（实测 overlap≈2.0 s）；
- 拖轴选帧满足 `显示帧相对时间 ≤ 所选值`，且拖动后对照像素确实变化；
- 重叠后只换 A 栏：B 的 clipId、帧号、相对时间、`toDataURL` 像素哈希完全不变；
- 「重开取景」后同一同步读回点即见 `缓存 0 帧` 且留片键 `disabled`；已留片段与对照像素不变；新帧到达后帧号从 `#000001` 重新计数、按钮解禁，B 可第 2 次换片；
- 播放扫帧/暂停/归零；主页面无 console error；
- 摄像头用 Chromium `--use-fake-device-for-media-stream` 假设备出帧、留片、零点出帧；
- 摄像头被拒/无设备时显示中文错误，「改用内置演示」一键恢复。

实测分别在 `npm run dev`（5199）与生产构建 `vite preview`（4173，即 Dockerfile 的启动命令）上执行，均为 34/34。截图证据在 `verify/shots/`（`01` 首帧前留空、`02` 双栏重叠对照、`03` 只换 A、`04/04b` 重开 B 后新片段首帧前留空与吸底时间轴、`05` 假摄像头、`06` 权限失败回退）。

复现方式：

```bash
npm install                       # 应用依赖
npm run build                     # 类型检查 + 构建（Docker 构建阶段同款）
npm run preview -- --port 4173    # 生产产物服务（Docker 运行阶段同款）

npm install --prefix verify      # 仅验证脚本依赖 playwright-core
npx --prefix verify playwright-core install chromium
LD_LIBRARY_PATH=<含系统库的目录> \
BASE_URL=http://127.0.0.1:4173 node verify/check.mjs
node --experimental-strip-types verify/unit-format.ts
```

> 备注：本交付的制作沙箱内没有 Docker 守护进程/CLI（无法在此实际执行 `docker compose up`），因此 Docker 路径以“同一 Dockerfile 构建命令 `npm run build` 通过 + 同一运行命令 `vite preview` 经 34 项 E2E”等价验证；`docker-compose.yml` 已通过 YAML 解析校验。在装有 Docker 的环境执行 `docker compose up --build` 即可，入口 http://localhost:5173 （亦映射 4173）。
