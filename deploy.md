# Deployment

The deployment has two independent hosts. A public Caddy service on the edge terminates HTTPS and connects to the private application node. On that node, Docker Compose runs a read-only Caddy image containing the built frontend and a separate FastAPI image. Only the app Caddy port is published. The backend connects to configured public metadata and model services through its ordinary Docker egress. It has no published port, Docker socket or source bind mount.

## Local production-like smoke

From the repository root, build and start the two images. These commands serve HTTP on loopback and do not obtain public certificates.

```bash
docker compose -f docker-compose-production.yml build
docker compose -f docker-compose-production.yml up --detach --wait --no-build
curl --fail http://127.0.0.1:8084/api/health
```

Open `http://127.0.0.1:8084/`. If the machine already runs a stack on that port, set `SBML4HUMANS_WEB_PORT` before starting. Use a separate Compose project (`--project-name`) when checking development or an isolated release build. Use a separate `SBML4HUMANS_CONTAINER_SUBNET`, gateway, and app proxy IP if two production-shaped stacks run concurrently. The development stack binds Vite to localhost port 8083 and the API to localhost port 1444. Vite uses the API service through the Compose network. The development frontend runs `npm ci` at startup so an existing node_modules volume follows the current lockfile.

## Application node

Set these values in the environment or in a local Compose `.env` on the application machine. Use the addresses assigned by the hosting network. The values below are examples.

```dotenv
SBML4HUMANS_WEB_BIND=192.168.0.132
SBML4HUMANS_WEB_PORT=8084
SBML4HUMANS_EDGE_PROXY_IP=192.168.0.7
```

Restrict inbound TCP port 8084 on the private interface to the exact edge address in the cloud firewall or a Docker-aware host firewall. The app Caddy listener also rejects other peers. A host firewall rule must apply before Docker's forwarding rules accept the traffic. The edge-to-app connection is HTTP on the private network in this configuration. Use an authenticated tunnel or TLS with upstream certificate verification if the traffic crosses a network that other parties can observe or modify.

Native source requests have a default per-client burst of 20, refill 20 per minute, and at most one active source request per client. This leaves admission available to another client when the single native report worker is busy. Set `SBML4HUMANS_CLIENT_BURST`, `SBML4HUMANS_CLIENT_PER_MINUTE`, and `SBML4HUMANS_CLIENT_CONCURRENCY` for the deployment. Cached example responses use a separate budget of 120 burst, 240 per minute, eight active per client and 32 globally. Metadata has separate global admission and process budgets, so neither cached responses nor metadata use model-worker capacity. Use one Uvicorn worker; process limits are per service process and the container limit bounds the whole process tree.

The internal default is `172.30.144.0/29`, with gateway `172.30.144.1`, app Caddy `172.30.144.2`, and backend `172.30.144.3`. Both services have distinct fixed addresses so startup order cannot consume the proxy address. Override `SBML4HUMANS_CONTAINER_SUBNET`, `SBML4HUMANS_CONTAINER_GATEWAY`, `SBML4HUMANS_APP_PROXY_IP`, and `SBML4HUMANS_API_IP` together if the subnet overlaps another network on the node. The public edge replaces untrusted forwarded headers. App Caddy trusts one configured edge address and sends one canonical client IP to Uvicorn. Uvicorn trusts only the app Caddy address. With the default local loopback bind, app Caddy allows the Docker gateway without trusting its forwarded headers.

### Deploy and roll back

Check out the approved revision on the application node with a clean working tree. The script builds from that checkout and does not pull, reset, or switch branches.

```bash
./deploy.sh
./deploy.sh --rollback
```

The script validates the resolved Compose configuration, builds uniquely tagged images before starting either service, and waits for both health checks. Each prepared deployment changes `SBML4HUMANS_SECURITY_REFRESH`, which refreshes OS security packages without discarding the pinned native and Go compiler caches. For a direct Docker/Compose rebuild outside this script, set that build argument to a fresh value or use `--no-cache`. If replacement fails, it reuses the image tags and configuration of the last healthy release. Rollback snapshots live in `.deployment/`. Keep the directory and the image tags it references. Copy the deployment state alongside the persistent volume backup. A failed build leaves the running stack alone. A single-node replacement can briefly interrupt traffic.

Uploads and cache use `sbml4humans_uploads` and `sbml4humans_cache`, the same volume names used by the previous setup. The script never removes them. The web image serves static assets directly from the image. No frontend staging volume is needed. Preserve upload data according to its retention requirements when taking backups.

### First upgrade from the nginx Compose stack

1. Record the current images, configurations, and volume names. Preserve the previous checkout and its built images for rollback. Back up the upload and cache volumes before replacement.
2. Run `./deploy.sh --prepare` on the application node before the cutover. This builds and records the candidate while the legacy services keep running. Test the configuration using a separate project and loopback port if needed. Apply the private-source firewall restriction before exposing the new bind.
3. In the cutover window, stop the legacy project using its own Compose file with `docker compose stop`. Keep its images and volumes. The new deployment script refuses to replace a running app stack that has no recorded rollback snapshot.
4. Run `./deploy.sh --activate` from the new checkout and check the private node's health and the edge response. Activation uses the prepared images without rebuilding. If this first deployment fails, restart the saved legacy project without rebuilding or deleting volumes. After a successful migration, remove only the stopped legacy proxy and frontend containers.

### Resource sizing

Defaults are four backend CPUs, 12 GiB of container memory, 128 processes, one report worker, and two validation workers. The web container defaults to two CPUs, 512 MiB, and 96 processes. Set `SBML4HUMANS_BACKEND_CPUS`, `SBML4HUMANS_BACKEND_MEMORY`, `SBML4HUMANS_WEB_CPUS`, and `SBML4HUMANS_WEB_MEMORY` for the measured host. The backend caps each report child at 4 GiB of address space and each validation child at 2 GiB. Budget for the parent, caches, temporary files, and other services before raising `SBML4HUMANS_REPORTS` or `SBML4HUMANS_VALIDATIONS`. Keep the volume filesystem and its free space monitored separately from container memory.

The proxies cap request bodies at 100 MiB and stream them upstream with header and body deadlines. Report, validation, and export routes get longer response-header timeouts than metadata and static routes. The API limits concurrency and fairness using the verified client address. Cap the public edge's inbound access independently if it serves multiple applications.

Metadata lookups have three active children and three waiting lookups, with a 15-second deadline including the wait and a 512 MiB address-space limit per child. The current pymetadata release requires Rich and the pymetadata-core archive extension at installation. SBML4Humans uses the annotation and structure adapters. A future pymetadata release with separate extras can reduce those installed dependencies.

## Public edge

Use the patched Caddy 2.11.9 binary built by `frontend/Dockerfile-production`, or a reviewed later release that passes the same runtime scan. The locked `caddy/build` module preserves the official standard modules while updating vulnerable Go dependencies. Use the same reviewed binary for the app and edge; the version string alone does not identify those dependency patches. The files in `caddy/` include a complete dedicated `edge.Caddyfile` and an `edge-site.caddy` site fragment for an existing shared Caddy service. In a shared configuration, import `shared.caddy` once and `edge-site.caddy` once, and use the intended global settings or merge `server-options.caddy`. Configure `SBML4HUMANS_EDGE_UPSTREAM` with the app node's private host and port. The public hosts default to `sbml4humans.de` and `www.sbml4humans.de`. Set release-specific overrides in the service environment, or substitute their intended values into the staged files. The validation environment and service environment must match.

Extract the binary from the tested web image for a matching Linux architecture with `docker create`, `docker cp <container>:/usr/bin/caddy <destination>`, and `docker rm <container>`. Record its SHA-256 checksum, retain the previous binary, and configure the systemd service to use the versioned binary path. Validate configurations and probe TLS before replacing the public listener. This is a manual edge step; app deployment does not update the shared edge service.

The edge service holds ports 80 and 443, including UDP 443 if HTTP/3 is enabled. A shared nginx instance already holding those addresses cannot run alongside Caddy on the same addresses and ports. Inventory every existing virtual host and confirm its replacement and rollback before retiring nginx. Use a separate tested IP or controlled full cutover for the shared listeners. A production cutover is a separate manual operation from preparing and checking this configuration.

### Certificates and configuration changes

Caddy obtains and renews public certificates automatically when the public DNS and challenge traffic reach its listeners. Its data directory holds ACME account state and private keys and must persist across service and OS updates. The packaged systemd service normally keeps it below `/var/lib/caddy/.local/share/caddy`. If changing storage, move or back up the state as sensitive material with its original ownership and restrictive permissions. Keep the admin endpoint local. For smoke tests set both edge site addresses to HTTP loopback listeners to avoid ACME traffic.

Stage complete configurations in retained, service-readable release directories. For the update helper, make the service's main `/etc/caddy/Caddyfile` import `/etc/caddy/current/edge.Caddyfile` and make `current` a symlink to the current release directory. Keep that wrapper stable. Shared configurations can use the same release directory mechanism with all registered virtual hosts in its `edge.Caddyfile`. Ensure the `caddy` service account can read the files and traverse the directories.

```bash
./scripts/caddy-edge.sh check /etc/caddy/releases/candidate/edge.Caddyfile
sudo ./scripts/caddy-edge.sh reload /etc/caddy/releases/candidate/edge.Caddyfile sbml4humans.de
./scripts/caddy-edge.sh certificate sbml4humans.de 21
```

The reload helper validates the candidate, atomically switches the directory symlink, reloads the service, and checks the HTTPS API on the local listener. It restores the previous link and configuration when validation of the live candidate fails. Use `SBML4HUMANS_CADDY_PROBE_IP` if the service uses a specific address instead of loopback. The certificate check verifies the served hostname and chain and fails if the certificate expires within the given number of days. Schedule that check and alert on failures. Caddy handles renewal and replacing the served certificate without Certbot or a reload hook.

### Logs and browser policies

The proxy log format removes request targets and headers, including referer and forwarded headers, and masks client IPs. Uvicorn's default access logging is disabled. Docker rotates logs automatically. Set retention for the edge's service journal in accordance with the host's log policy. Keep the application CSP and the stricter API response CSPs intact when combining site configurations. Hash-named assets are immutable and HTML is revalidated, including SPA fallback routes.

## Configuration checks

```bash
docker compose -f docker-compose-production.yml config --format json >/tmp/sbml4humans-compose.json
python3 scripts/check-deploy-config.py /tmp/sbml4humans-compose.json
CADDY_BIN=/path/to/caddy python3 scripts/test-deployment.py
```

The test script renders the Compose model, mocks deployment actions and launches isolated HTTP-only Caddy proxies with synthetic data. It checks rollback, the trusted address, compressed assets, upload limits, CSP, and log redaction. It does not require a Docker daemon or contact the public site.
