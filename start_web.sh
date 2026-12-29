#!/bin/sh
# 由同一个启动器核对实例身份、复用端口或关闭当前目录的服务。
set -eu
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
exec "${PYTHON:-python3}" -B -X utf8 "$here/scripts-win/manage_web.py" "$@"
