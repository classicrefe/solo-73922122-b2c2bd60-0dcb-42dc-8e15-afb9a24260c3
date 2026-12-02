#!/usr/bin/env bash
# 无 root 环境下为 Playwright 自带 Chromium 准备共享库与中文字体：
# 用本地 apt 状态下载依赖 deb，dpkg-deb 解压到 $HOME/pw-root，运行时用
# LD_LIBRARY_PATH / HOME 字体目录加载。仅用于本机实测，不进入 Docker 镜像。
set -euo pipefail

APT_STATE=/tmp/pw-apt
DEB_DIR=/tmp/pw-debs
ROOT="$HOME/pw-root"
mkdir -p "$APT_STATE/lists/partial" "$APT_STATE/cache/archives/partial" "$DEB_DIR" "$ROOT"

APT_OPTS=(
  -o "Dir::State::Lists=$APT_STATE/lists"
  -o "Dir::Cache=$APT_STATE/cache"
  -o "Dir::Cache::archives=$APT_STATE/cache/archives"
  -o "Debug::NoLocking=true"
  -o "APT::Get::List-Cleanup=0"
)

echo "== apt-get update (local lists) =="
apt-get update "${APT_OPTS[@]}"

PKGS=(
  libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0
  libcups2 libdbus-1-3 libgbm1 libdrm2 libxcomposite1 libxdamage1
  libxfixes3 libxrandr2 libxkbcommon0 libasound2 libpango-1.0-0
  libcairo2 libgtk-3-0 libvulkan1 libxshmfence1 libxslt1.1
  libfontconfig1 libfreetype6 libxcb1 libx11-6 libx11-xcb1 libxext6
  libglib2.0-0 libsystemd0 libudev1 libexpat1 libgcc-s1 libstdc++6
  libcurl4 libevent-2.1-7 libjsoncpp25 libgnome-keyring0
  fonts-liberation fonts-wqy-microhei fonts-wqy-zenhei
  ca-certificates
)

echo "== download dependency closure (download-only) =="
cd "$DEB_DIR"
# --download-only 会解析已装包之外的完整依赖闭包并把 deb 放到 archives；
# 再用 apt-get download 把目标包本身也拉到 $DEB_DIR（双保险）。
apt-get install -y --download-only "${APT_OPTS[@]}" "${PKGS[@]}" || true
cp -f "$APT_STATE/cache/archives/"*.deb "$DEB_DIR"/ 2>/dev/null || true
for p in "${PKGS[@]}"; do
  apt-get download "${APT_OPTS[@]}" "$p" 2>/dev/null || true
done

echo "== extract debs into $ROOT =="
for deb in "$DEB_DIR"/*.deb; do
  dpkg-deb -x "$deb" "$ROOT"
done

# 中文字体放到用户字体目录，fontconfig 启动时自动扫描
mkdir -p "$HOME/.local/share/fonts"
cp -f "$ROOT"/usr/share/fonts/truetype/wqy/*.ttc "$HOME/.local/share/fonts/" 2>/dev/null || true
cp -f "$ROOT"/usr/share/fonts/truetype/liberation/*.ttf "$HOME/.local/share/fonts/" 2>/dev/null || true

echo "== missing libs after extraction =="
export LD_LIBRARY_PATH="$ROOT/usr/lib/x86_64-linux-gnu:$ROOT/lib/x86_64-linux-gnu:${LD_LIBRARY_PATH:-}"
MISS=$(ldd "$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome" 2>/dev/null | grep "not found" || true)
echo "${MISS:-none}"
echo "SETUP_DONE"
