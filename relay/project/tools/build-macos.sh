#!/bin/sh
set -eu
# Build from the included static application. No Node or network needed.
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
prefix=${1:-${QTDIR:-}}
if [ -z "$prefix" ]; then
    for query in qtpaths6 qtpaths; do
        if command -v "$query" >/dev/null 2>&1; then
            prefix=$("$query" --query QT_INSTALL_PREFIX)
            break
        fi
    done
fi
if [ -z "$prefix" ] || [ ! -x "$prefix/bin/macdeployqt" ]; then
    printf '%s\n' '请传入 Qt 6 macOS 套件目录，例如 sh tools/build-macos.sh "$HOME/Qt/6.10.3/macos"' >&2
    exit 2
fi
if [ ! -f "$root/app/dist/index.html" ] || [ ! -f "$root/app/dist/Relay-CAD.js" ]; then
    printf '%s\n' '请在 app 下运行 npm ci 和 npm run build 生成前端。' >&2
    exit 3
fi
build="$root/build-macos"
cmake -S "$root" -B "$build" -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH="$prefix"
cmake --build "$build" --config Release --parallel 4
ctest --test-dir "$build" -C Release --output-on-failure
bundle="$build/Relay.app"
if [ ! -d "$bundle" ]; then bundle="$build/Release/Relay.app"; fi
test -d "$bundle"
"$prefix/bin/macdeployqt" "$bundle" -always-overwrite -codesign=-
test -x "$bundle/Contents/MacOS/Relay"
printf '%s\n' "本机版本已生成于 $bundle"
