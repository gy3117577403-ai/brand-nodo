#!/bin/sh
cd "$(dirname "$0")" || exit 1
exec python3 local-tools/start.py "$@"
