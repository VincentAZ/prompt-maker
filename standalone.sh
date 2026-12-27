#!/usr/bin/env bash
set -eu
cd "$(dirname "$(readlink -f "$0")")"
node=node
if [[ -x ../node/bin/node ]]; then node=../node/bin/node; fi
exec "$node" standalone.js --open
