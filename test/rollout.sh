#!/usr/bin/env bash
set -euo pipefail
mock=$(mktemp -d)
trap 'rm -rf "$mock"' EXIT
export PATH="$mock:$PATH" LOG="$mock/log" REPO=123456789012.dkr.ecr.ap-south-1.amazonaws.com/budget-api
cat > "$mock/terraform" <<'MOCK'
#!/bin/bash
echo "$REPO"
MOCK
cat > "$mock/kubectl" <<'MOCK'
#!/bin/bash
echo "$*" >> "$LOG"
case "$*" in
  *"get deployment"*) echo "$OLD" ;;
  *"rollout status"*) [[ "$FAIL" != rollout ]] || grep -q 'rollout undo' "$LOG" ;;
  *"port-forward"*) echo 'Forwarding from 127.0.0.1'; exec sleep 10 ;;
esac
MOCK
cat > "$mock/curl" <<'MOCK'
#!/bin/bash
[[ "$FAIL" != smoke ]] || exit 22
echo '{"remaining":3}'
MOCK
printf '#!/bin/bash\nexit 0\n' > "$mock/aws"
chmod +x "$mock"/*
image="$REPO@sha256:$(printf '%064d' 1)"
if scripts/deploy.sh "$REPO:latest"; then exit 1; fi
for scenario in success rollout smoke initial; do
  : > "$LOG"
  export FAIL=$scenario OLD=previous
  if [[ $scenario == initial ]]; then export OLD='' FAIL=rollout; fi
  status=0
  scripts/deploy.sh "$image" || status=$?
  case $scenario in
    success) [[ $status == 0 ]] ;;
    initial) [[ $status != 0 ]] ;;
    *) [[ $status != 0 ]]; grep -q 'rollout undo' "$LOG"; continue ;;
  esac
  if grep -q 'rollout undo' "$LOG"; then exit 1; fi
done
echo 'Deployment simulations passed'
