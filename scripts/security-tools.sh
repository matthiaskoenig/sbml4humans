#!/usr/bin/env bash
# Install a checksum-pinned Linux amd64 audit tool from its upstream release.
set -euo pipefail

tool=${1:?audit tool name required}
destination=${2:?destination directory required}
case "$tool" in
    cargo-audit)
        version=0.23.0
        filename="cargo-audit-x86_64-unknown-linux-gnu-v$version"
        asset="https://github.com/rustsec/rustsec/releases/download/cargo-audit%2Fv$version/$filename.tgz"
        member="$filename/cargo-audit"
        sha256=b77993532b253fcbf550996d7716465ec3d734d4e74e7f87bfb65a19add0fb59
        ;;
    trivy)
        version=0.76.2
        asset="https://github.com/aquasecurity/trivy/releases/download/v$version/trivy_${version}_Linux-64bit.tar.gz"
        member=trivy
        sha256=bc0fc726e017b8927a62b2d3531d7a84ee01769daf5c99ed866dced54089fdbf
        ;;
    *)
        printf 'Unknown audit tool: %s\n' "$tool" >&2
        exit 2
        ;;
esac

archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
curl --fail --silent --show-error --location --retry 3 --retry-all-errors \
    --connect-timeout 15 --max-time 180 --proto '=https' --proto-redir '=https' \
    --output "$archive" "$asset"
printf '%s  %s\n' "$sha256" "$archive" | sha256sum --check --status
mkdir -p "$destination"
tar -xOzf "$archive" "$member" > "$destination/$tool"
chmod 0755 "$destination/$tool"
"$destination/$tool" --version
