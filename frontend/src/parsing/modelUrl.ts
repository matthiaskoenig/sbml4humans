/** Public model links cannot target literal IPs, local names, or authenticated endpoints. */
export function publicModelUrl(value: string): URL {
  const url = new URL(value);
  const hostname = url.hostname.replace(/\.$/, "").toLowerCase();
  const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
  const local =
    /(?:^|\.)(?:localhost|local|internal|lan|invalid|test|example|onion)$|(?:^|\.)home\.arpa$/;
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !dns.test(hostname) ||
    local.test(hostname)
  )
    throw new Error(
      "Use a public HTTPS model URL without credentials. For local models, open a file.",
    );
  return url;
}
