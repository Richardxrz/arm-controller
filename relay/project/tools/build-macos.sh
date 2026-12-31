#!/bin/sh
# 在已有离线页面的工程或解压后的 Mac 包中使用。无需 Node 或网络。
# sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos" [--arch arm64|x86_64] [--dmg]
# 也可设置 QTDIR 后直接运行。--help 查看选项，--inspect 仅检查源输入。
set -eu
umask 077
here=$(CDPATH= cd -P "$(dirname -- "$0")" && pwd)
if ! command -v python3 >/dev/null 2>&1; then
    echo '构建需要 Python 3.9 或以上版本。离线预览可直接打开解压目录中的 Relay.html。' >&2
    exit 2
fi
if [ ! -r "$here/macos_bundle.py" ]; then
    echo '缺少 tools/macos_bundle.py，请完整解压 Mac 包并保留项目结构。' >&2
    exit 2
fi
exec python3 -I -B -X utf8 "$here/macos_bundle.py" "$@"
