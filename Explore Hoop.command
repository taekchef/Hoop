#!/bin/bash
set -e
cd "$(dirname "$0")"
exec node ./bin/hoop.mjs demo
