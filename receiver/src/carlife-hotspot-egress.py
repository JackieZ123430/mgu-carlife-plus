"""Bounded CarLife TCP egress for one user-selected phone on the factory hotspot."""
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import stat
import struct
import subprocess
import sys
import time


SNAPSHOT = '/run/owner-carlife-wireless/discovery/phones-wlan_bridge.json'


def valid_mac(value):
    return (isinstance(value, str) and re.fullmatch(r'(?:[0-9a-f]{2}:){5}[0-9a-f]{2}', value)
            and value != '00:00:00:00:00:00' and not int(value[:2], 16) & 1)


def snapshot_identity(data, peer, now):
    """Only use the Ethernet source of a recent, unambiguous CarlifeHost frame."""
    if not isinstance(data, dict) or data.get('version') != 2 or data.get('interface') != 'wlan_bridge':
        return None
    devices = data.get('devices')
    if not isinstance(devices, list) or len(devices) > 16:
        return None
    live = [d for d in devices if isinstance(d, dict) and type(d.get('seenAt')) is int and
            -1000 <= now - d['seenAt'] <= 8500]
    rows = [d for d in live if d.get('address') == str(peer)]
    if len(rows) != 1:
        return None
    mac = rows[0].get('mac')
    if valid_mac(mac) and sum(d.get('mac') == mac for d in live) == 1:
        return mac
    return None


def read_identity(peer):
    try:
        fd = os.open(SNAPSHOT, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as stream:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid not in (0, 13005) or
                    info.st_mode & 0o022 or not 0 < info.st_size <= 4096):
                return None
            raw = stream.read(4097)
            if len(raw) != info.st_size:
                return None
            return snapshot_identity(json.loads(raw), peer, round(time.time() * 1000))
    except (OSError, ValueError, RecursionError):
        return None


def arp_state(text, peer, mac):
    rows = [row for row in map(str.split, text.splitlines())
            if len(row) == 6 and row[0] == str(peer) and row[5] == 'wlan_bridge']
    if not rows:
        return 'missing'
    if len(rows) != 1 or rows[0][1] != '0x1':
        return 'unknown'
    flags, address = rows[0][2], rows[0][3].lower()
    if flags == '0x0' and address == '00:00:00:00:00:00':
        return 'incomplete'
    if flags not in ('0x2', '0x6') or not valid_mac(address):
        return 'unknown'
    if mac and address != mac:
        return 'conflict'
    return 'static' if flags == '0x6' else 'resolved'


def neighbor_state(peer, mac):
    try:
        return arp_state(Path('/proc/net/arp').read_text(encoding='ascii'), peer, mac)
    except (OSError, ValueError):
        return 'unknown'


def resolve_incomplete(peer, mac):
    """Complete one pending kernel lookup. BusyBox on P18 has no ip neigh."""
    # RTM_NEWNEIGH with REQUEST|ACK only: neither CREATE nor REPLACE.
    # An expired entry cannot be recreated and a resolved MAC cannot be
    # overwritten. NUD_REACHABLE ages normally even after an abrupt shutdown.
    iface = socket.if_nametoindex('wlan_bridge')
    message = (struct.pack('=BBHiHBB', socket.AF_INET, 0, 0, iface, 2, 0, 0) +
               struct.pack('=HH4s', 8, 1, peer.packed) +
               struct.pack('=HH6s2x', 10, 2, bytes.fromhex(mac.replace(':', ''))))
    request = struct.pack('=IHHII', 16 + len(message), 28, 5, 1, 0) + message
    with socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, socket.NETLINK_ROUTE) as sock:
        sock.settimeout(0.6)
        sock.sendto(request, (0, 0))
        answer, sender = sock.recvfrom(1024)
        if sender[0] or len(answer) < 20:
            raise OSError('Unexpected neighbor response')
        _, kind, _, seq, _, error = struct.unpack_from('=IHHIIi', answer)
        if kind != 2 or seq != 1 or error:
            raise OSError('Neighbor update unavailable')


def repair_neighbor(peer, mac):
    state = neighbor_state(peer, mac)
    if state != 'incomplete' or not valid_mac(mac):
        return state
    current = read_identity(peer)
    if current != mac:
        return 'conflict' if current else 'unverified'
    try:
        resolve_incomplete(peer, mac)
    except (OSError, AttributeError):
        return 'unavailable'
    result = neighbor_state(peer, mac)
    return 'recovered' if result == 'resolved' else result


def diagnostic(state):
    print('HOTSPOT_ARP_' + state.upper(), file=sys.stderr, flush=True)


def main():
    if len(sys.argv) not in (3, 4):
        raise RuntimeError('HOTSPOT_ROUTE_INVALID_REQUEST')
    expected = ipaddress.IPv4Address(sys.argv[1])
    peer = ipaddress.IPv4Address(sys.argv[2])
    mac = sys.argv[3] if len(sys.argv) == 4 else None
    if mac is not None and not valid_mac(mac):
        raise RuntimeError('HOTSPOT_ROUTE_INVALID_REQUEST')
    output = subprocess.check_output(['ip', '-4', '-o', 'addr', 'show', 'wlan_bridge'],
                                     encoding='utf-8', timeout=3)
    addresses = [ipaddress.IPv4Interface(value) for value in re.findall(r'inet ([0-9./]+)', output)]
    matching = [value for value in addresses if value.ip == expected and peer in value.network]
    if len(matching) != 1:
        raise RuntimeError('HOTSPOT_NETWORK_CHANGED')
    local = matching[0]
    if (peer in (local.network.network_address, local.network.broadcast_address) or
            any(peer == item.ip for item in addresses) or peer.is_loopback or peer.is_multicast):
        raise RuntimeError('HOTSPOT_ROUTE_INVALID_PEER')
    route = subprocess.check_output(['ip', '-4', 'route', 'get', str(peer), 'from', str(local.ip)],
                                    encoding='utf-8', timeout=3)
    first = route.partition('\n')[0]
    if not re.search(r'\bdev\s+wlan_bridge\b', first) or re.search(r'\bvia\s', first):
        raise RuntimeError('HOTSPOT_NETWORK_CHANGED')
    observed = read_identity(peer) if mac else None
    if observed and observed != mac:
        raise RuntimeError('HOTSPOT_ARP_CONFLICT')
    spec = importlib.util.spec_from_file_location('carlife_hotspot_handoff', Path(__file__).with_name('carlife-p2p.py'))
    handoff = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(handoff)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    lease = handoff.FactoryEgress(local, str(peer))
    try:
        state = repair_neighbor(peer, mac)
        if state == 'conflict':
            raise RuntimeError('HOTSPOT_ARP_CONFLICT')
        diagnostic(state)
        print('{"ready":true}', flush=True)
        # Normally TCP resolves a missing neighbor itself. Only help if
        # its lookup stays incomplete after the first SYN. Pipe EOF cancels.
        if mac and state == 'missing':
            for _ in range(8):
                if select.select([sys.stdin], [], [], 0.25)[0]:
                    return
                state = repair_neighbor(peer, mac)
                if state != 'missing':
                    diagnostic(state)
                    if state == 'conflict':
                        raise RuntimeError('HOTSPOT_ARP_CONFLICT')
                    break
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
