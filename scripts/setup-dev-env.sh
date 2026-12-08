#!/usr/bin/env bash
# MCPilot 本地开发 / 打包环境一键初始化（幂等，可重复执行）。
#
# 已装好的工具直接跳过，缺什么装什么：
#   1. Xcode 命令行工具（clang 链接器等，Rust 编译依赖）
#   2. nvm + Node.js（>= 20，Vite 8 要求）
#   3. pnpm 10（项目锁文件是 lockfileVersion 9.0；pnpm 11+ 会改写锁文件，刻意不装最新大版本）
#   4. rustup + Rust stable（Tauri 后端；Cargo.toml edition 2024 需要 >= 1.85）
#   5. 项目依赖（pnpm install，@tauri-apps/cli 随 devDependencies 装入）
#
# 另有两项「不是软件、装不了只能自己提供」的东西会做检查并给出指引：
#   - 代码签名证书 MCPilot：tauri.conf.json 的 bundle.macOS.signingIdentity 指定，
#     本地打包对 .app 签名用（自签证书即可）；缺失时打包会在签名步骤失败
#   - 更新签名私钥 ~/.tauri/mcpilot.key：createUpdaterArtifacts 开启时打包需签名更新产物；
#     私钥必须与 tauri.conf.json 内置的 updater 公钥配对（即 GitHub Secrets 里那把），
#     本地随便新生成的一对无法通过已发布版本的更新校验
#
# 用法：
#   ./scripts/setup-dev-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."

ok() { echo "✅ $*"; }
warn() { echo "⚠️  $*"; }
do_install() { echo "📦 $*"; }
MISSING=0

echo "==> 1/6 Xcode 命令行工具"
if xcode-select -p >/dev/null 2>&1; then
  ok "已安装：$(xcode-select -p)"
else
  MISSING=1
  do_install "触发安装弹窗（GUI 确认后重跑本脚本继续）"
  xcode-select --install || true
  warn "请在弹窗中点击「安装」，完成后重新执行本脚本"
fi

echo "==> 2/6 nvm + Node.js"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  MISSING=1
  do_install "安装 nvm（v0.40.3）"
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
fi
# nvm 是 shell 函数，每个子 shell 都要重新 source 才能用
. "$NVM_DIR/nvm.sh"

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
fi
if [ "$NODE_MAJOR" -ge 20 ] 2>/dev/null; then
  ok "Node $(node --version)"
else
  MISSING=1
  do_install "通过 nvm 安装 LTS 版 Node（当前：${NODE_MAJOR}，需要 >= 20）"
  nvm install --lts
  ok "Node $(node --version)"
fi

echo "==> 3/6 pnpm"
if command -v pnpm >/dev/null 2>&1; then
  PNPM_MAJOR=$(pnpm --version | cut -d. -f1)
  if [ "$PNPM_MAJOR" = "10" ]; then
    ok "pnpm $(pnpm --version)（与项目锁文件 lockfileVersion 9.0 匹配）"
  else
    # 不动用户的全局环境：pnpm 11/12 也许别处用得着，这里只提示不匹配
    warn "pnpm $PNPM_MAJOR 与项目锁文件（9.0，pnpm 9/10 格式）可能不匹配；"
    warn "如安装报锁文件版本差异，可执行：npm i -g pnpm@10"
  fi
else
  MISSING=1
  do_install "全局安装 pnpm 10（npm i -g pnpm@10）"
  npm install -g pnpm@10
  ok "pnpm $(pnpm --version)"
fi

echo "==> 4/6 rustup + Rust stable"
# cargo 通常只在交互 shell 的 PATH（~/.zshrc）；非交互也要能找到
[ -d "$HOME/.cargo/bin" ] && export PATH="$HOME/.cargo/bin:$PATH"
if command -v cargo >/dev/null 2>&1; then
  ok "$(cargo --version)"
  # edition 2024 需要 rust >= 1.85，老版本提示升级（不自动动工具链版本）
  RUST_VER=$(rustc --version | sed -E 's/rustc ([0-9]+)\.([0-9]+).*/\1.\2/')
  if [ "$(( ${RUST_VER%%.*} * 100 + ${RUST_VER##*.} ))" -lt 185 ]; then
    warn "Rust 版本过低（edition 2024 需要 >= 1.85），请执行：rustup update stable"
    MISSING=1
  fi
else
  MISSING=1
  do_install "安装 rustup + stable（minimal profile，约 1 分钟）"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable
  . "$HOME/.cargo/env"
  ok "$(cargo --version)"
fi

echo "==> 5/6 项目依赖（含 @tauri-apps/cli）"
do_install "pnpm install"
pnpm install
# --silent 去掉 pnpm 回显的命令行杂音，输出本身即 "tauri-cli x.y.z"
ok "$(pnpm --silent tauri --version | tail -1)"

echo "==> 6/6 签名材料检查（缺失不阻塞开发构建，仅影响本地完整打包）"
# 代码签名证书：钥匙串里是否有 signingIdentity 指定的 "MCPilot"
if security find-identity -p codesigning 2>/dev/null | grep -q '"MCPilot"'; then
  ok '代码签名证书 MCPilot 已存在'
else
  warn '钥匙串里没有代码签名证书 MCPilot（tauri.conf.json signingIdentity 指定）'
  warn '自签一个：钥匙串访问 → 证书助理 → 创建证书 → 名称 MCPilot、'
  warn '身份类型：自签名根证书、证书类型：代码签名 → 创建'
  MISSING=1
fi
# 更新签名私钥：必须与 tauri.conf.json 的 updater 公钥配对（CI secrets 里那把）
if [ -f "$HOME/.tauri/mcpilot.key" ]; then
  ok '更新签名私钥 ~/.tauri/mcpilot.key 已就位（run.sh 会自动读取）'
else
  warn '缺更新签名私钥 ~/.tauri/mcpilot.key（createUpdaterArtifacts 需要）'
  warn '私钥必须与 tauri.conf.json 内置公钥配对（即 GitHub Secrets 的 TAURI_SIGNING_PRIVATE_KEY），'
  warn '自行新生成会导致更新包无法通过校验；放到 ~/.tauri/mcpilot.key 即可'
  MISSING=1
fi

echo
if [ "$MISSING" = "0" ]; then
  echo "🎉 环境齐备，可以直接打包：./scripts/run.sh（或 --dev / --demo 等模式）"
else
  echo "👋 初始化完成（⚠️ 项需要你手动处理后重跑本脚本复查）"
fi
