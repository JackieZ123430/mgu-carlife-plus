"""Bounded CarLife TCP egress for one user-selected phone on the factory hotspot."""
import importlib.util
import ipaddress
from pathlib import Path
import re
import select
import signal
import subprocess
import sys


def main():
    if len(sys.argv) != 3:
        raise RuntimeError('HOTSPOT_ROUTE_INVALID_REQUEST')
    expected = ipaddress.IPv4Address(sys.argv[1])
    peer = ipaddress.IPv4Address(sys.argv[2])
    output = subprocess.check_output(['ip', '-4', '-o', 'addr', 'show', 'wlan_bridge'],
                                     encoding='utf-8', timeout=3)
    addresses = [ipaddress.IPv4Interface(value) for value in re.findall(r'inet ([0-9./]+)', output)]
    matching = [value for value in addresses if value.ip == expected and peer in value.network]
    if len(matching) != 1:
        raise RuntimeError('HOTSPOT_NETWORK_CHANGED')
    local = matching[0]
    if peer in (local.ip, local.network.network_address, local.network.broadcast_address):
        raise RuntimeError('HOTSPOT_ROUTE_INVALID_PEER')
    route = subprocess.check_output(['ip', '-4', 'route', 'get', str(peer), 'from', str(local.ip)],
                                    encoding='utf-8', timeout=3)
    if not re.search(r'\bdev\s+wlan_bridge\b', route.partition('\n')[0]):
        raise RuntimeError('HOTSPOT_NETWORK_CHANGED')
    spec = importlib.util.spec_from_file_location('carlife_hotspot_handoff', Path(__file__).with_name('carlife-p2p.py'))
    handoff = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(handoff)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    lease = handoff.FactoryEgress(local, str(peer))
    try:
        print('{"ready":true}', flush=True)
        # The kernel permits new connections for 45 seconds. Established flows
        # continue under the factory rule; no new-connection grant survives expiry.
        if select.select([sys.stdin], [], [], 50)[0]:
            sys.stdin.buffer.read(1)
    finally:
        lease.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
