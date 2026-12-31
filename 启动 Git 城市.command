#!/bin/zsh
set -e
cd -P "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v npm >/dev/null || ! node -e 'let [m,n]=process.versions.node.split(".").map(Number); process.exit(+(m<22 || (m===22 && n<18)))'; then
  echo "需要安装 Node.js 22.18 或更高版本，建议使用 24 LTS。"
  read -r "?按回车退出"
  exit 1
fi
if [[ ! -d node_modules || ! -f node_modules/diff/package.json ]]; then
  echo "正在安装本版依赖…"
  npm ci --no-audit --no-fund
fi
echo "请保留这个终端窗口。按 Ctrl+C 停止本地服务。"
exec npm start -- --open
