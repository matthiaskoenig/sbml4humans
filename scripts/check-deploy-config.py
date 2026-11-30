"""Validate the resolved application listener and the two trusted proxy hops."""

import ipaddress
import json
import sys
from pathlib import Path


def private_peer(value: str) -> ipaddress.IPv4Address:
    """Accept one literal private or loopback IPv4 address."""
    ip = ipaddress.IPv4Address(value)
    networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    if not ip.is_loopback and not any(
        ip in ipaddress.ip_network(net) for net in networks
    ):
        raise ValueError(f"Expected a private or loopback IPv4 address, got {ip}.")
    return ip


def validate(configuration: dict) -> None:
    """Keep active production settings aligned with the Compose trust boundary."""
    services = configuration["services"]
    web, backend = services["web"], services["backend"]
    if len(web["ports"]) != 1 or backend.get("ports"):
        raise ValueError("Publish only the application web port.")
    bind = private_peer(web["ports"][0]["host_ip"])
    proxy = web["networks"]["application"]["ipv4_address"]
    subnet = configuration["networks"]["application"]["ipam"]["config"][0]
    if (
        private_peer(proxy) not in ipaddress.IPv4Network(subnet["subnet"])
        or proxy == subnet["gateway"]
    ):
        raise ValueError(
            "The app Caddy IP must be on the application subnet and distinct from its gateway."
        )
    if backend["environment"]["FORWARDED_ALLOW_IPS"] != proxy:
        raise ValueError(
            "Only the app Caddy address may forward client headers to the API."
        )
    api = backend["networks"]["application"]["ipv4_address"]
    if private_peer(api) not in ipaddress.IPv4Network(subnet["subnet"]) or api in {
        subnet["gateway"],
        proxy,
    }:
        raise ValueError(
            "The API IP must be a distinct address on the application subnet."
        )
    peer = private_peer(web["environment"]["SBML4HUMANS_APP_PEER"])
    trusted = web["environment"]["SBML4HUMANS_TRUSTED_EDGE"]
    if trusted != "192.0.2.255" and private_peer(trusted) != peer:
        raise ValueError("The allowed and trusted edge peers must be the same address.")
    if not bind.is_loopback and (trusted == "192.0.2.255" or peer.is_loopback):
        raise ValueError(
            "A private app listener requires the exact edge proxy address."
        )


if __name__ == "__main__":
    try:
        validate(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    except (KeyError, ValueError, OSError) as error:
        sys.exit(f"Invalid deployment configuration: {error}")
