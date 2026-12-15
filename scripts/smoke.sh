#!/usr/bin/env bash
set -euo pipefail
base=${1:-http://127.0.0.1:8080}
curl -fsS --max-time 3 --retry 8 --retry-connrefused --retry-delay 1 "$base/readyz"
curl -fsS --max-time 4 "$base/v1/budget" -H 'Content-Type: application/json' \
  -d '{"total":10000,"failed":7,"targetBps":9990}' | grep -F '"remaining":3'
