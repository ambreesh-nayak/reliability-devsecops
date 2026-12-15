#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image=${1:?supply ECR image with digest}
[[ "$image" =~ ^[0-9]{12}\.dkr\.ecr\.ap-south-1\.amazonaws\.com/budget-api@sha256:[a-f0-9]{64}$ ]] || exit 2
[[ "$image" == "$(terraform -chdir=infra output -raw repository)"@* ]] || exit 2
export KUBECONFIG
work=$(mktemp -d)
KUBECONFIG="$work/config"
trap 'if [[ -n ${pf:-} ]]; then kill "$pf" 2>/dev/null || true; fi; rm -rf "$work"' EXIT
aws eks update-kubeconfig --region ap-south-1 --name budget
kubectl apply -f k8s/platform.yaml
k=(kubectl -n budget)
previous=$("${k[@]}" get deployment budget --ignore-not-found -o jsonpath='{.spec.template.spec.containers[0].image}')
sed "s|IMAGE_REFERENCE|$image|" k8s/deployment.yaml > "$work/rendered.yaml"
"${k[@]}" apply -f "$work/rendered.yaml"
verify() {
  "${k[@]}" rollout status deployment/budget --timeout=180s || return 1
  "${k[@]}" port-forward service/budget 18080:8080 > "$work/forward" 2>&1 &
  pf=$!
  for attempt in {1..20}; do
    kill -0 "$pf" 2>/dev/null || return 1
    if grep -q 'Forwarding from 127.0.0.1' "$work/forward"; then
      scripts/smoke.sh http://127.0.0.1:18080
      return $?
    fi
    sleep 1
  done
  return 1
}
if ! verify; then
  "${k[@]}" get pods || true
  if [[ -n "$previous" && "$previous" != "$image" ]]; then
    "${k[@]}" rollout undo deployment/budget
    "${k[@]}" rollout status deployment/budget --timeout=180s
  fi
  exit 1
fi
