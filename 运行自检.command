#!/bin/sh
set -eu
here=$(CDPATH='' cd -P "$(dirname "$0")" && pwd)
exec /bin/sh "$here/start_web.sh" --check "$@"
