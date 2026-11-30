# Move sbml4humans.de to GitHub Pages

The application already runs at <https://matthiaskoenig.github.io/sbml4humans/>. Documentation lives under `/docs/`. The same application build supports a custom-domain root. GitHub handles HTTPS certificates; no Python API, reverse proxy, Docker deployment or certificate renewal job is needed.

These instructions prepare a manual cutover. No domain, DNS or production server changes were made during the cleanup.

## 1. Verify ownership

Open your **personal GitHub Settings > Pages > Add a domain**, enter `sbml4humans.de` and copy the exact TXT record GitHub issues. Create that TXT record at your DNS provider, then complete verification. Keep the TXT record afterward. Domain verification protects the apex and immediate subdomains against another GitHub account claiming them. See [GitHub's verification instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages).

## 2. Register the domain before changing DNS

Open [repository Settings > Pages](https://github.com/matthiaskoenig/sbml4humans/settings/pages). Keep **Source: GitHub Actions**. Set **Custom domain** to `sbml4humans.de` and save **before** pointing DNS to GitHub. Workflow deployments do not require a repository `CNAME` file. See [GitHub's custom-domain instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).

## 3. Replace the web DNS records

The pre-cutover lookup on 2026-11-30 returned apex A `134.176.27.178` and `www` CNAME `sbml4humans.de.`. Check your current zone before editing. Replace the apex web A record with all four GitHub Pages addresses:

| Name | Type | Value |
| --- | --- | --- |
| `@` | A | `185.199.108.153` |
| `@` | A | `185.199.109.153` |
| `@` | A | `185.199.110.153` |
| `@` | A | `185.199.111.153` |
| `www` | CNAME | `matthiaskoenig.github.io.` |

Optional IPv6 records for `@` are `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153` and `2606:50c0:8003::153`. Replace obsolete web AAAA records if any exist. Do not mix the old server IP with GitHub's addresses. The `www` CNAME points to the account hostname, without a repository path.

Preserve mail, MX, SPF, DKIM, verification TXT records and unrelated subdomains. Do not add a wildcard. If your zone has CAA restrictions, permit `letsencrypt.org` as described in [GitHub's troubleshooting guide](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/troubleshooting-custom-domains-and-github-pages). DNS propagation can take up to 24 hours.

## 4. Enable HTTPS and rebuild

Wait for the Pages DNS check and certificate provisioning to finish, then enable **Enforce HTTPS**. GitHub requests and installs the Let's Encrypt certificate automatically. See [GitHub's HTTPS instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https).

Run the **CI/CD** workflow on `develop`, or let the next normal deployment run. The Pages action supplies the new site URL for documentation canonical links. App assets and navigation already follow the current document URL.

## 5. Verify the public site

```bash
dig +short A sbml4humans.de
dig +short AAAA sbml4humans.de
dig +short CNAME www.sbml4humans.de
curl -I https://sbml4humans.de/
curl -I https://sbml4humans.de/docs/
curl -I https://www.sbml4humans.de/
curl -I http://sbml4humans.de/
```

Open the root application, start the Repressilator, select a node and verify linked tables and equations. Open a local SBML or OMEX file, run validation and export Antimony. Verify documentation links, HTTPS enforcement, the `www` redirect and an offline Python-generated HTML report.

Only after propagation and these checks, retire the old **SBML4Humans-specific** container and proxy route manually. Keep the shared edge and other hosted sites intact. If rollback is needed, restore the previous web DNS records while leaving domain verification in place. Do not leave DNS pointing at an unclaimed Pages domain.
