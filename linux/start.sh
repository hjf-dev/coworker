#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ($# == 1 && $1 == --restart) ]] || fail '用法：./start.sh [--restart]'
restart_pid=''

command -v node >/dev/null && node -e '
  const [major, minor] = process.versions.node.split(".").map(Number);
  process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1);
' || fail '请先安装 Node.js 22.12 或更高版本。'

lock="${RELAY_DATA:-$HOME/.local/state/relay-workspace}/server.lock"
if [[ -f $lock ]]; then
  pid=$(<"$lock")
  if [[ $pid =~ ^[1-9][0-9]*$ ]] && kill -0 "$pid" 2>/dev/null; then
    command -v ss >/dev/null || fail '该数据目录已有服务。请查看原启动终端的网址，或安装 iproute2 后重试。'
    # The existing server may be on a different port than the one requested.
    address=$(ss -Hlntp | awk -v owner="pid=$pid," 'index($0, owner) && $4 ~ /^127\.0\.0\.1:[0-9]+$/ {print $4}' | head -n 1)
    if [[ -n $address ]] && grep -azEq '(^|/)server\.mjs$' "/proc/$pid/cmdline"; then
      if [[ ${1:-} != --restart ]]; then
        printf '工作台已在运行：http://%s\n' "$address"
        exit 0
      fi
      [[ $(readlink -f "/proc/$pid/cwd") == "$PWD" ]] || fail '已有服务来自其他安装目录，未重启。'
      restart_pid=$pid
      export PORT="${address##*:}"
    else
      fail '该数据目录正在使用，尚未确认工作台网址。请稍后重试。'
    fi
  fi
fi

command -v npm >/dev/null || fail '未找到 npm，请先安装 npm。'
if [[ ! -x node_modules/.bin/vite ]]; then
  printf '正在安装工作台依赖…\n'
  npm ci --include=dev --no-audit --no-fund
fi
npm run build

if [[ -n $restart_pid ]]; then
  node --input-type=module - "$address" <<'NODE'
const url = `http://${process.argv[2]}/api/state`;
async function state(query = '') {
  const r = await fetch(url + query, { headers: { 'X-Relay-Client': 'workspace' }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw Error('无法核对运行状态，未重启。');
  return r.json();
}
for (const {id} of (await state()).projects) {
  if ((await state('?project=' + encodeURIComponent(id))).project.runs.some(r => r.status === 'active')) {
    console.error('协作仍在进行，未重启。请先结束当前任务。'); process.exit(1);
  }
}
NODE
  [[ $(<"$lock") == "$restart_pid" ]] || fail '服务已经切换，未重启。'
  printf '重新启动本机服务；页面输入的 API Key 需重新填写。\n'
  kill -TERM "$restart_pid"
  for ((i=0; i<100; i++)); do [[ ! -f $lock ]] && break; sleep 0.05; done
  [[ ! -f $lock ]] || fail '旧服务尚未退出，未启动第二个服务。'
fi

if [[ -z ${PORT:-} ]] && command -v ss >/dev/null && [[ -n $(ss -Hlnt 'sport = :4180') ]]; then
  export PORT=0
  printf '默认端口 4180 已被占用，将使用空闲端口。\n'
fi
exec node server.mjs
