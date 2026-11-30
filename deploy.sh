#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$root"
umask 077

mode=${1:-deploy}
if [[ $# -gt 1 || ( "$mode" != deploy && "$mode" != --rollback && "$mode" != --prepare && "$mode" != --activate ) ]]; then
  echo "Usage: $0 [--prepare | --activate | --rollback]" >&2
  exit 2
fi

state=${SBML4HUMANS_DEPLOY_STATE_DIR:-"$root/.deployment"}
mkdir -p -- "$state"
exec 9>"$state/deploy.lock"
if ! flock -n 9; then
  echo "Another deployment is in progress." >&2
  exit 1
fi

current="$state/current.json"
previous="$state/previous.json"
prepared="$state/prepared.json"
candidate=$(mktemp "$state/release.XXXXXX.json")
trap 'rm -f -- "$candidate"' EXIT

compose() {
  docker compose --project-directory "$root" -f "$1" "${@:2}"
}

start() {
  compose "$1" up --detach --wait --wait-timeout 120 --no-build --pull never
}

require_rollback_snapshot() {
  if [[ -f "$current" ]]; then return; fi
  local running
  running=$(compose "$candidate" ps -q --status running web backend)
  if [[ -n "$running" ]]; then
    echo "Running services have no recorded rollback snapshot. Follow the initial migration in deploy.md." >&2
    exit 1
  fi
}

prepare() {
  local configuration="$root/docker-compose-production.yml"
  if [[ -n "$(git status --porcelain --untracked-files=normal)" ]]; then
    echo "Deploy from a clean, committed checkout so the image revision identifies its source." >&2
    exit 1
  fi
  # Build from the current checkout and leave Git state untouched.
  export VITE_COMMIT
  VITE_COMMIT=$(git rev-parse --verify HEAD)
  export SBML4HUMANS_IMAGE_TAG
  SBML4HUMANS_IMAGE_TAG="${VITE_COMMIT:0:12}-$(date -u +%Y%m%dT%H%M%SZ)-$$"
  export SBML4HUMANS_SECURITY_REFRESH
  SBML4HUMANS_SECURITY_REFRESH="$SBML4HUMANS_IMAGE_TAG"
  compose "$configuration" config --format json > "$candidate"
  python3 "$root/scripts/check-deploy-config.py" "$candidate"
  if [[ "$mode" == deploy ]]; then require_rollback_snapshot; fi
  compose "$candidate" build --pull
}

case "$mode" in
  --rollback)
    if [[ ! -f "$current" || ! -f "$previous" ]]; then
      echo "No health-checked previous release is recorded." >&2
      exit 1
    fi
    cp -- "$previous" "$candidate"
    ;;
  --prepare)
    prepare
    mv -f -- "$candidate" "$prepared"
    echo "Candidate built. Run $0 --activate to start it."
    exit
    ;;
  --activate)
    if [[ ! -f "$prepared" ]]; then
      echo "Run $0 --prepare before activating a candidate." >&2
      exit 1
    fi
    cp -- "$prepared" "$candidate"
    python3 "$root/scripts/check-deploy-config.py" "$candidate"
    require_rollback_snapshot
    ;;
  deploy) prepare ;;
esac

if start "$candidate"; then
  if [[ -f "$current" ]]; then
    cp -- "$current" "$previous.tmp"
    mv -f -- "$previous.tmp" "$previous"
  fi
  mv -f -- "$candidate" "$current"
  if [[ "$mode" == --activate ]]; then rm -f -- "$prepared"; fi
  echo "Deployment is healthy."
else
  echo "Candidate did not pass health checks." >&2
  if [[ -f "$current" ]]; then
    if start "$current"; then
      echo "Restored the last healthy release." >&2
    else
      echo "Rollback also failed. Inspect Compose health and logs." >&2
    fi
  else
    # Failed first install: release listeners without deleting volumes or images.
    compose "$candidate" stop web backend || true
  fi
  exit 1
fi
