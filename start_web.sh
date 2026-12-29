#!/bin/sh
# Finder 启动时工作目录及 PATH 可能与终端不同。仅影响此进程，不写用户配置。
set -eu
base=$(CDPATH='' cd -P "$(dirname "$0")" && pwd)
cd "$base"
unset PYTHONHOME PYTHONPATH
export PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1
py=''
try_python() {
    [ -x "$1" ] && [ ! -d "$1" ] || return 1
    if "$1" -B -X utf8 -c 'import sys; sys.exit(sys.version_info < (3,10))' </dev/null >/dev/null 2>&1; then
        py=$1
        return 0
    fi
    return 1
}
if [ -n "${PYTHON:-}" ]; then
    if ! try_python "$(command -v "$PYTHON" 2>/dev/null || printf '%s' "$PYTHON")"; then
        printf '%s\n' '指定的 PYTHON 不可用。请选择 Python 3.10 或更新版本。' >&2
        exit 2
    fi
else
    for candidate in "$base/.venv/bin/python3" "$base/../.venv/bin/python3" \
        "${VIRTUAL_ENV:-/nonexistent}/bin/python3" "${CONDA_PREFIX:-/nonexistent}/bin/python3" \
        "${HOME:-/nonexistent}/miniconda3/bin/python3" "${HOME:-/nonexistent}/miniforge3/bin/python3" \
        "${HOME:-/nonexistent}/anaconda3/bin/python3" "/opt/miniconda3/bin/python3" \
        "/opt/homebrew/bin/python3" "/usr/local/bin/python3" \
        "/Library/Frameworks/Python.framework/Versions/Current/bin/python3" \
        "$(command -v python3 2>/dev/null || :)" "$(command -v python 2>/dev/null || :)"; do
        if try_python "$candidate"; then break; fi
    done
fi
if [ -z "$py" ]; then
    printf '%s\n' '完整客户端需要 Python 3.10 或更新版本。可以先双击“离线演示.html”。' \
        '可在终端设置 PYTHON 指向已有的 Python，或从 https://www.python.org/downloads/macos/ 获取。' >&2
    exit 2
fi
# 整包可直接从纯 Python wheel 导入，不运行 pip，不修改系统或用户环境。
wheel="$base/scripts-win/wheels/pyserial-3.5-py2.py3-none-any.whl"
if [ -f "$wheel" ]; then
    if ! "$py" -B -c 'import hashlib,sys; sys.exit(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest() != "c4451db6ba391ca6ca299fb3ec7bae67a5c55dde170964c7a14ceefec02f2cf0")' "$wheel"; then
        printf '%s\n' '内附串口库校验失败，请重新解压完整包。' >&2
        exit 2
    fi
    export PYTHONPATH="$wheel"
fi
if [ "${1:-}" = "--check" ]; then
    exec "$py" -B -X utf8 "$base/scripts-mac/check_mac.py"
fi
exec "$py" -B -X utf8 "$base/scripts-win/manage_web.py" "$@"
