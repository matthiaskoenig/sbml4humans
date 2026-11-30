# Standard Caddy build

The web image builds the standard Caddy module set from the v2.11.9 release with Go 1.27.4. Module versions and hashes are recorded in `go.mod` and `go.sum`. The build verifies these hashes and uses Go's read-only module mode.

The Smallstep certificates pin is the same one Caddy selected in its [dependency security update](https://github.com/caddyserver/caddy/pull/8368). It removes the legacy go-jose v3 dependency while keeping the standard PKI modules. The module also pins the updated Go network and OpenTelemetry components. Revisit these pins when updating to a Caddy release that incorporates the fixes.

Run `go mod tidy` and `go mod verify` after updating modules. Validate both Caddyfiles and run `scripts/test-deployment.py` against the new binary before accepting the image scan.
