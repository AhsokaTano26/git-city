#!/bin/zsh
set -e
cd -P "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v npm >/dev/null || ! node -e 'let [m,n]=process.versions.node.split(".").map(Number); process.exit(+(m<22 || (m===22 && n<18)))'; then
  echo "需要安装 Node.js 22.18 或更高版本，建议使用 24 LTS。"
  read -r "?按回车退出"
  exit 1
fi
# A previous release can have node_modules but lack one of this version's parsers.
if ! node -e '
  const fs = require("node:fs")
  const lock = require("./package-lock.json").packages
  const root = lock[""]
  const packages = Object.keys({...root.dependencies, ...root.devDependencies})
  const ok = packages.every(name => {
    const dir = "node_modules/" + name
    const file = dir + "/package.json"
    return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).version === lock[dir].version
  })
  process.exitCode = ok ? 0 : 1
'; then
  echo "正在安装本版依赖…"
  npm ci --no-audit --no-fund
fi
echo "请保留这个终端窗口。按 Ctrl+C 停止本地服务。"
exec npm start -- --open
