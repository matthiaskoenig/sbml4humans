#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: %s check CANDIDATE | reload CANDIDATE HEALTH_HOST | certificate HOST [DAYS]\n' "$0" >&2
  exit 2
}
[[ $# -ge 2 ]] || usage

mode=$1
if [[ "$mode" == certificate ]]; then
  [[ $# -le 3 && "$2" =~ ^[A-Za-z0-9.-]+$ && "${3:-21}" =~ ^[0-9]{1,3}$ ]] || usage
  openssl s_client -connect "$2:443" -servername "$2" -verify_hostname "$2" \
    -verify_return_error </dev/null |
    openssl x509 -noout -checkend "$((10#${3:-21} * 86400))"
  exit
fi

[[ "$mode" == check || "$mode" == reload ]] || usage
candidate=$(realpath -e -- "$2")
[[ -f "$candidate" ]] || usage
caddy validate --adapter caddyfile --config "$candidate"
if [[ "$mode" == check ]]; then
  [[ $# == 2 ]] || usage
  exit
fi

[[ $# == 3 && "$3" =~ ^[A-Za-z0-9.-]+$ ]] || usage
active=${SBML4HUMANS_CADDY_ACTIVE:-/etc/caddy/current}
if [[ ! -L "$active" || "${candidate##*/}" != edge.Caddyfile ]]; then
  echo "Use a staged edge.Caddyfile and an existing active release-directory symlink." >&2
  exit 1
fi

exec 9>"${active}.reload.lock"
flock -n 9
previous=$(realpath -e -- "$active")
release=$(dirname -- "$candidate")
if [[ ! -f "$previous/edge.Caddyfile" || "$previous" == "$release" ]]; then
  echo "Stage the candidate in a separate immutable release directory." >&2
  exit 1
fi

# Preflight the candidate under the service identity, using the settings of the staged Caddyfile.
runuser -u caddy -- caddy validate --adapter caddyfile --config "$candidate"

stage=$(mktemp -d "${active}.stage.XXXXXX")
trap 'rm -f -- "$stage/release"; rmdir -- "$stage"' EXIT
activate() {
  ln -s -- "$1" "$stage/release" &&
    mv -Tf -- "$stage/release" "$active" &&
    systemctl reload caddy
}
health_host=$3
healthy() {
  local attempt
  for ((attempt=0; attempt<15; attempt++)); do
    curl --fail --silent --max-time 5 \
      --resolve "$health_host:443:${SBML4HUMANS_CADDY_PROBE_IP:-127.0.0.1}" \
      "https://$health_host/api/health" >/dev/null && return 0
    sleep 2
  done
  return 1
}
if activate "$release" && healthy; then
  echo "Caddy reloaded and the public health endpoint is responding."
else
  echo "The candidate failed. Restoring the previous Caddyfile." >&2
  if ! activate "$previous"; then
    echo "Caddy rollback failed. Inspect the service journal." >&2
  fi
  exit 1
fi
