"""Negotiate CarLife Wi-Fi Direct with one paired phone on the P18."""

import argparse
import ipaddress
import json
import re
import select
import signal
import struct
import subprocess
import sys
import time
import uuid

from carlife_wpa_dbus import FACTORY_BRIDGE, WiFiDirect
from p18_bluetooth import factory_serial


INFO_REQUEST, INFO_RESPONSE = 0x100001, 0x108002
TARGET_REQUEST, TARGET_RESPONSE = 0x100004, 0x108005
IP_REQUEST, IP_RESPONSE, PHONE_STATUS = 0x108006, 0x100007, 0x100008
HEADER = struct.Struct('!H2xI')
PHONE_IP_TIMEOUT = 12
FACTORY_PHONE_IP_TIMEOUT = 35
FACTORY_EXISTING_IP_TIMEOUT = 1.5
PHONE_IP_RETRY = 2
FACTORY_WORKER_UID = 65534  # The transport UID in wireless-worker.js.
CARLIFE_PORTS = '7240, 8240, 9240, 9241, 9242, 9340, 9440'


def command(*args):
    try:
        return subprocess.check_output(args, encoding='utf-8', timeout=5, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError('CARLIFE_P2P_COMMAND_FAILED_' + args[0]) from None


class FactoryEgress:
    """Authorize new transport sockets for one authenticated factory-bridge peer."""

    def __init__(self, local, remote):
        self.name = 'owner_carlife_' + uuid.uuid4().hex[:12]
        peer = ipaddress.IPv4Address(remote)
        if peer in (local.ip, local.network.network_address, local.network.broadcast_address) or peer not in local.network:
            raise RuntimeError('CARLIFE_FACTORY_EGRESS_INVALID_PEER')
        # The set expires in the kernel. Established replies and data use the stock state rule.
        self.change(
            f'add set ip filter {self.name} {{ type ipv4_addr; flags timeout; }}\n'
            f'add element ip filter {self.name} {{ {peer} timeout 45s }}\n'
            f'insert rule ip filter output oifname "{FACTORY_BRIDGE}" meta skuid {FACTORY_WORKER_UID} '
            f'ip saddr {local.ip} ip daddr @{self.name} tcp dport {{ {CARLIFE_PORTS} }} '
            f'ct state new accept comment "{self.name}"\n'
        )

    @staticmethod
    def change(transaction):
        try:
            subprocess.run(['nft', '-f', '-'], input=transaction, encoding='utf-8',
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5, check=True)
        except (OSError, subprocess.SubprocessError):
            raise RuntimeError('CARLIFE_FACTORY_EGRESS_TRANSACTION_FAILED') from None

    def close(self):
        try:
            rules = command('nft', '-a', 'list', 'chain', 'ip', 'filter', 'output')
            handle = re.search(r'comment "' + self.name + r'"\s+# handle (\d+)$', rules, re.M)
            if handle:
                self.change(f'delete rule ip filter output handle {handle[1]}\n')
                self.change(f'delete set ip filter {self.name}\n')
        except RuntimeError:
            print('CARLIFE_FACTORY_EGRESS_CLEANUP_UNCONFIRMED', file=sys.stderr)


def read_exact(stream, size, deadline):
    data = bytearray()
    while len(data) < size:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('CARLIFE_BLUETOOTH_RESPONSE_TIMEOUT')
        stream.settimeout(remaining)
        chunk = stream.recv(size - len(data))
        if not chunk:
            raise RuntimeError('CARLIFE_BLUETOOTH_CLOSED')
        data.extend(chunk)
    return bytes(data)


def receive(stream, expected, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        size, kind = HEADER.unpack(read_exact(stream, HEADER.size, deadline))
        if size > 1024:
            raise RuntimeError('CARLIFE_BLUETOOTH_FRAME_TOO_LARGE')
        data = read_exact(stream, size, deadline)
        if kind == expected:
            return data
        if kind != PHONE_STATUS:
            raise RuntimeError('CARLIFE_BLUETOOTH_UNEXPECTED_MESSAGE')
    raise TimeoutError('CARLIFE_BLUETOOTH_RESPONSE_TIMEOUT')


def send(stream, kind, data=b''):
    stream.sendall(HEADER.pack(len(data), kind) + data)


def string_field(tag, value):
    data = value.encode('utf-8')
    size = len(data)
    header = bytearray([tag])
    while size >= 128:
        header.append((size & 127) | 128)
        size >>= 7
    return bytes(header) + bytes([size]) + data


class TargetExchange:
    def __init__(self, stream, response):
        self.stream = stream
        self.response = response
        self.pending = bytearray()
        self.address = None
        self.send_after = 0
        self.target_sent = False

    def send_target(self):
        self.stream.settimeout(4)
        send(self.stream, TARGET_RESPONSE, self.response)
        self.target_sent = True

    def poll(self, timeout):
        self.stream.settimeout(timeout)
        try:
            chunk = self.stream.recv(2048)
        except TimeoutError:
            return
        if not chunk:
            raise RuntimeError('CARLIFE_BLUETOOTH_CLOSED')
        self.pending.extend(chunk)
        while len(self.pending) >= HEADER.size:
            size, kind = HEADER.unpack_from(self.pending)
            if size > 1024:
                raise RuntimeError('CARLIFE_BLUETOOTH_FRAME_TOO_LARGE')
            end = HEADER.size + size
            if len(self.pending) < end:
                return
            data = bytes(self.pending[HEADER.size:end])
            del self.pending[:end]
            if kind == IP_RESPONSE:
                if data not in (b'', b'\x0a\x00'):
                    self.address = data
            elif kind == TARGET_REQUEST:
                if self.target_sent:
                    self.send_target()
            elif kind != PHONE_STATUS:
                raise RuntimeError('CARLIFE_BLUETOOTH_UNEXPECTED_MESSAGE')

    def wait_for_address(self, deadline):
        while self.address is None:
            now = time.monotonic()
            if now >= deadline:
                raise TimeoutError('CARLIFE_P2P_PHONE_IP_NOT_REPORTED')
            if now >= self.send_after:
                self.stream.settimeout(min(4, deadline - now))
                send(self.stream, IP_REQUEST)
                self.send_after = now + PHONE_IP_RETRY
            self.poll(max(.01, min(self.send_after, deadline) - time.monotonic()))
        data, self.address = self.address, None
        return data


def phone_address(data, local):
    if len(data) < 3 or data[0] != 10 or len(data) != data[1] + 2:
        raise RuntimeError('CARLIFE_P2P_INVALID_PHONE_IP')
    address = ipaddress.IPv4Address(data[2:].decode('ascii'))
    if address in local.network and address not in (local.ip, local.network.network_address, local.network.broadcast_address):
        return address
    return None


def negotiate(stream, frequency, start_discovery, wait_for_group, accepts_peer=None, wifi=None):
    receive(stream, INFO_REQUEST, 5)
    print('CarLife Bluetooth handshake started', file=sys.stderr)
    send(stream, INFO_RESPONSE, bytes((8, 2, 16, frequency)))
    receive(stream, TARGET_REQUEST, 5)
    name, join_info = start_discovery()
    response = string_field(0x0a, name) + string_field(0x12, '')
    if join_info:
        response += string_field(0x22, join_info)
    exchange = TargetExchange(stream, response)
    factory = wifi is not None and wifi.factory_address is not None
    if factory:
        local = wait_for_group()
        # A named target makes Android remove its current group before discovery.
        try:
            data = exchange.wait_for_address(time.monotonic() + FACTORY_EXISTING_IP_TIMEOUT)
        except TimeoutError:
            pass
        else:
            address = phone_address(data, local)
            if address and accepts_peer(address) and wifi.factory_peer_reachable(address):
                print('CarLife Wi-Fi Direct reusing the paired phone connection', file=sys.stderr)
                return str(address)
        wifi.find()
        exchange.send_target()
        exchange.send_after = time.monotonic() + PHONE_IP_RETRY
        print('CarLife Wi-Fi Direct factory peer discovery requested', file=sys.stderr)
    else:
        exchange.send_target()
        local = wait_for_group(lambda: exchange.poll(.03))
        print('CarLife Wi-Fi Direct group ready', file=sys.stderr)
    deadline = time.monotonic() + (FACTORY_PHONE_IP_TIMEOUT if factory else PHONE_IP_TIMEOUT)
    while True:
        address = phone_address(exchange.wait_for_address(deadline), local)
        if address is None:
            if factory:
                continue  # Android can still report its previous address while joining the group.
            raise RuntimeError('CARLIFE_P2P_PHONE_NOT_ON_GROUP')
        if accepts_peer and not accepts_peer(address):
            raise RuntimeError('CARLIFE_P2P_PHONE_IP_ROUTE_MISMATCH' if factory else 'CARLIFE_P2P_PHONE_IP_OUTSIDE_LEASE')
        if factory and not wifi.factory_peer_reachable(address):
            continue
        return str(address)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('phone')
    parser.add_argument('control')
    parser.add_argument('group')
    parser.add_argument('name')
    parser.add_argument('frequency', type=int, choices=(0, 1))
    parser.add_argument('--peer', help='known Wi-Fi Direct device address for targeted WPS authorization')
    parser.add_argument('--require-factory-bridge', action='store_true',
                        help='wait for the P18 factory Wi-Fi Direct bridge across automatic retries')
    parser.add_argument('--hold-for-session', action='store_true')
    args = parser.parse_args()
    if not re.fullmatch(r'(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}', args.phone):
        parser.error('expected a paired Bluetooth address')
    if args.peer and not re.fullmatch(r'(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}', args.peer):
        parser.error('expected a Wi-Fi Direct peer device address')
    if not re.fullmatch(r'[a-zA-Z0-9_.-]{1,15}', args.control) or (args.group and
            not re.fullmatch(r'p2p[-a-z0-9]{1,12}', args.group)):
        parser.error('expected a WLAN control interface and a distinct P2P group interface')
    if len(args.name.encode('utf-8')) > 32:
        parser.error('expected the configured Wi-Fi Direct device name')
    if args.require_factory_bridge and (args.group or args.peer):
        parser.error('the factory bridge cannot be combined with an explicit group or peer')
    wifi = WiFiDirect(command, args.control, args.group, args.name, args.peer, args.require_factory_bridge)

    egress = None
    try:
        with factory_serial(args.phone) as stream:
            address = negotiate(stream, args.frequency, wifi.start, wifi.wait_for_group, wifi.accepts_peer, wifi)
            peer = {'address': address, 'interface': wifi.group}
            if wifi.factory_address is not None:
                peer['transport'] = 'factory-p2p-bridge'
                if args.hold_for_session:
                    egress = FactoryEgress(wifi.factory_address, address)
            print(json.dumps(peer), flush=True)
            if args.hold_for_session:
                # The parent holds the pipe open while the projection uses this group.
                select.select([sys.stdin], [], [])
    finally:
        if egress is not None:
            egress.close()
        wifi.close()


def terminate(_signal, _frame):
    raise InterruptedError('CARLIFE_P2P_CANCELLED')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, terminate)
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        raise SystemExit(str(error))
