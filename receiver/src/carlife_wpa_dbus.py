"""Wi-Fi Direct control through the wpa_supplicant system bus on P18."""

import ipaddress
from pathlib import Path
import re
import shlex
import socket
import subprocess
import sys
import time


SERVICE = 'fi.w1.wpa_supplicant1'
ROOT = '/fi/w1/wpa_supplicant1'
INTERFACE = SERVICE + '.Interface'
P2P = INTERFACE + '.P2PDevice'
GROUP = SERVICE + '.Group'
GROUP_NAME = re.compile(r'p2p[-a-z0-9]{1,12}')
FACTORY_BRIDGE = 'wlan_bridge'
CONNMAN_WIFI = ('net.connman', '/net/connman/technology/wifi', 'net.connman.Technology')
CONNMAN_P2P = ('net.connman', '/net/connman/technology/p2p', 'net.connman.Technology')


class DhcpSetupError(RuntimeError):
    pass


class WiFiDirect:
    def __init__(self, command, control, group, name, peer=None, require_factory_bridge=False):
        self.command = command
        self.control = control
        self.requested_group = group
        self.group = None
        self.name = name
        self.peer = peer
        self.require_factory_bridge = require_factory_bridge
        self.control_path = None
        self.dhcp = None
        self.owned_address = None
        self.owned_group = None
        self.group_address = None
        self.factory_address = None

    def get(self, path, interface, prop):
        return shlex.split(self.command('busctl', '--timeout=2', 'get-property', SERVICE, path, interface, prop))

    def interfaces(self):
        items = self.get(ROOT, SERVICE, 'Interfaces')
        for path in items[2:]:
            name = self.get(path, INTERFACE, 'Ifname')
            if len(name) == 2 and name[0] == 's':
                yield name[1], path

    def groups(self, interfaces):
        for name, interface in interfaces:
            if GROUP_NAME.fullmatch(name):
                group = self.get(interface, P2P, 'Group')
                if len(group) == 2 and group[0] == 'o' and group[1] != '/':
                    yield name, interface, group[1]

    def call(self, member, *args):
        self.command('busctl', '--timeout=2', 'call', SERVICE, self.control_path, P2P, member, *args)

    def prepare(self):
        self.control_path = dict(self.interfaces()).get(self.control)
        if not self.control_path:
            raise RuntimeError('CARLIFE_P2P_CONTROL_INTERFACE_UNAVAILABLE')
        config = self.get(self.control_path, P2P, 'P2PDeviceConfig')
        actual_name = next((config[i + 2] for i in range(len(config) - 2)
                            if config[i:i + 2] == ['DeviceName', 's']), '')
        if not 1 <= len(actual_name.encode('utf-8')) <= 32:
            raise RuntimeError('CARLIFE_P2P_DEVICE_NAME_UNAVAILABLE')
        if self.name and actual_name != self.name:
            raise RuntimeError('CARLIFE_P2P_DEVICE_NAME_MISMATCH')
        return actual_name

    def power_if_needed(self, technology=CONNMAN_WIFI):
        try:
            properties = shlex.split(self.command('busctl', '--timeout=2', 'call',
                                                  *technology, 'GetProperties'))
        except RuntimeError:
            return False  # wpa_supplicant may already own an active radio.
        powered_off = any(properties[i:i + 3] == ['Powered', 'b', 'false']
                          for i in range(len(properties) - 2))
        if powered_off:
            self.command('busctl', '--timeout=2', 'call', *technology,
                         'SetProperty', 'sv', 'Powered', 'b', 'true')
        return powered_off

    def start(self):
        wifi_started = self.power_if_needed()
        p2p_started = self.require_factory_bridge and self.power_if_needed(CONNMAN_P2P)
        if wifi_started or p2p_started:
            deadline = time.monotonic() + 4
            while self.control not in dict(self.interfaces()) and time.monotonic() < deadline:
                time.sleep(.25)
        actual_name = self.prepare()
        active_groups = list(self.groups(self.interfaces()))
        self.reserved_groups = {name for name, _, _ in active_groups}
        if self.requested_group in self.reserved_groups:
            raise RuntimeError('CARLIFE_P2P_INTERFACE_ALREADY_IN_USE')
        if self.peer:
            self.find()
            return actual_name, ''
        if not self.requested_group:
            self.factory_address = self.factory_bridge_address(active_groups)
            if self.factory_address is not None:
                return actual_name, ''
        if self.require_factory_bridge:
            raise RuntimeError('CARLIFE_P2P_FACTORY_BRIDGE_NOT_READY')
        self.call('GroupAdd', 'a{sv}', '1', 'persistent', 'b', 'false')
        return actual_name, self.group_credentials()

    def find(self):
        self.call('Find', 'a{sv}', '1', 'Timeout', 'i', '12')

    def factory_bridge_address(self, groups):
        ports = Path('/sys/class/net') / FACTORY_BRIDGE / 'brif'
        expected = {f'p2p-{self.control}-{index}' for index in (0, 1)}
        for name, interface, _ in groups:
            if name in expected and (ports / name).exists() and self.get(interface, P2P, 'Role') == ['s', 'GO']:
                return self.local_address(FACTORY_BRIDGE)
        return None

    def new_groups(self):
        return [(name, interface, group) for name, interface, group in self.groups(self.interfaces())
                if name not in self.reserved_groups and (not self.requested_group or name == self.requested_group)]

    def group_credentials(self):
        deadline = time.monotonic() + 7
        while time.monotonic() < deadline:
            try:
                groups = self.new_groups()
            except RuntimeError:
                time.sleep(.25)
                continue
            if len(groups) > 1:
                raise RuntimeError('CARLIFE_P2P_MULTIPLE_NEW_GROUPS')
            if groups:
                name, interface, group = groups[0]
                if self.get(interface, P2P, 'Role') != ['s', 'GO']:
                    raise RuntimeError('CARLIFE_P2P_OWN_GROUP_ROLE_UNAVAILABLE')
                self.owned_group = (name, interface, group)
                ssid = self.get(group, GROUP, 'SSID')
                secret = self.get(group, GROUP, 'Passphrase')
                if (len(ssid) < 3 or ssid[:2] != ['ay', str(len(ssid) - 2)] or
                        len(secret) != 2 or secret[0] != 's'):
                    raise RuntimeError('CARLIFE_P2P_OWN_GROUP_CREDENTIALS_UNAVAILABLE')
                try:
                    network = bytes(int(value, 16 if value.startswith('0x') else 10) for value in ssid[2:]).decode('ascii')
                except (ValueError, UnicodeError):
                    raise RuntimeError('CARLIFE_P2P_OWN_GROUP_SSID_INVALID') from None
                if (not re.fullmatch(r'DIRECT-[A-Za-z0-9]{2}[ -~]{0,23}', network) or ',' in network or
                        not re.fullmatch(r'[!-~]{8,63}', secret[1]) or ',' in secret[1]):
                    raise RuntimeError('CARLIFE_P2P_OWN_GROUP_CREDENTIALS_INVALID')
                try:
                    frequency = self.get(group, GROUP, 'Frequency')
                except RuntimeError:
                    frequency = []
                print('CarLife Wi-Fi Direct temporary group created', file=sys.stderr)
                self.group_address = self.local_address(name)
                if self.group_address is None:
                    self.group_address = self.start_dhcp(name)
                    print('CarLife Wi-Fi Direct DHCP ready', file=sys.stderr)
                if (len(frequency) == 2 and frequency[0] in ('q', 'u', 'i') and frequency[1].isdecimal()
                        and 2300 <= int(frequency[1]) <= 7125):
                    return ','.join((network[7:], secret[1], frequency[1]))
                return ','.join((network, secret[1]))
            time.sleep(.25)
        raise RuntimeError('CARLIFE_P2P_OWN_GROUP_START_TIMEOUT')

    def wait_for_group(self, poll_phone=None):
        if self.factory_address is not None:
            if self.local_address(FACTORY_BRIDGE) != self.factory_address:
                raise RuntimeError('CARLIFE_P2P_FACTORY_BRIDGE_ADDRESS_CHANGED')
            self.group = FACTORY_BRIDGE
            print('CarLife Wi-Fi Direct factory bridge ready', file=sys.stderr)
            return self.factory_address
        deadline = time.monotonic() + (32 if self.owned_group else 14)
        authorized = False
        while time.monotonic() < deadline:
            if poll_phone:
                poll_phone()
            try:
                if self.peer and not authorized:
                    peer_id = self.peer.replace(':', '').lower()
                    peers = self.get(self.control_path, P2P, 'Peers')
                    target = next((path for path in peers[2:] if path.rsplit('/', 1)[-1].lower() == peer_id), None)
                    if target:
                        self.call('Connect', 'a{sv}', '3', 'peer', 'o', target,
                                  'wps_method', 's', 'pbc', 'authorize_only', 'b', 'true')
                        authorized = True

                groups = self.new_groups()
                if self.owned_group:
                    groups = [group for group in groups if group == self.owned_group]
                if len(groups) == 1:
                    name, interface, group = groups[0]
                    local = self.ready_address(name, interface, group)
                    if local:
                        self.group = name
                        return local
            except DhcpSetupError:
                raise
            except RuntimeError:
                pass  # The group interface can appear before its D-Bus object or IPv4 address.
            time.sleep(0.4)
        raise RuntimeError('CARLIFE_P2P_GROUP_OR_IPV4_UNAVAILABLE')

    def ready_address(self, name, interface, group):
        role = self.get(interface, P2P, 'Role')
        if role == ['s', 'GO']:
            members = self.get(group, GROUP, 'Members')
            if len(members) != 3 or members[:2] != ['ao', '1']:
                if members != ['ao', '0'] or not self.owned_address or not self.has_leased_neighbor(name):
                    return None
        elif role != ['s', 'client']:
            return None
        local = self.local_address(name)
        if self.owned_group:
            return local if local == self.group_address else None
        if local is not None:
            return local
        if role == ['s', 'GO']:
            return self.start_dhcp(name)
        return None

    def local_address(self, name):
        output = self.command('ip', '-4', 'addr', 'show', 'dev', name)
        line = re.search(r'^\s*inet\s+([0-9./]+)', output, re.M)
        if line:
            local = ipaddress.IPv4Interface(line.group(1))
            if local.network.prefixlen <= 30 and not local.ip.is_link_local:
                return local
        return None

    def has_leased_neighbor(self, name):
        expected = str(self.owned_address[2].network.network_address + 2)
        output = self.command('ip', '-4', 'neigh', 'show', 'to', expected, 'dev', name)
        return any(fields[0] == expected and 'lladdr' in fields and
                   fields[-1] in ('REACHABLE', 'STALE', 'DELAY', 'PROBE')
                   for fields in (line.split() for line in output.splitlines()) if fields)

    def accepts_peer(self, address):
        # The DHCP server on our own group offers exactly one address.
        if self.owned_address is not None:
            return address == self.owned_address[2].network.network_address + 2
        if self.factory_address is not None:
            route = self.command('ip', '-4', 'route', 'get', str(address), 'from', str(self.factory_address.ip))
            return re.search(r'\bdev\s+wlan_bridge\b', route.partition('\n')[0]) is not None
        return True

    def factory_peer_reachable(self, address):
        try:
            self.command('ping', '-I', FACTORY_BRIDGE, '-c', '1', '-W', '1', str(address))
            return True
        except RuntimeError:
            return False

    def start_dhcp(self, name):
        try:
            routes = self.command('ip', '-o', '-4', 'route', 'show', 'table', 'all')
            used = []
            for line in routes.splitlines():
                for word in line.split()[:2]:
                    if re.fullmatch(r'[0-9.]+(?:/[0-9]+)?', word):
                        used.append(ipaddress.IPv4Network(word, strict=False))
            pools = (ipaddress.IPv4Network(f'192.168.{octet}.0/24') for octet in range(49, 60))
            pool = next((candidate for candidate in pools if not any(candidate.overlaps(route) for route in used)),
                        None)
            if pool is None:
                raise DhcpSetupError('CARLIFE_P2P_NO_FREE_IPV4_SUBNET')
            local = ipaddress.IPv4Interface(f'{pool[1]}/{pool.prefixlen}')
            index = socket.if_nametoindex(name)
            self.command('ip', '-4', 'addr', 'add', str(local), 'dev', name)
            self.owned_address = (name, index, local)
            self.dhcp = subprocess.Popen([
                '/usr/bin/dnsmasq', '--conf-file=/dev/null', '--port=0', '--keep-in-foreground',
                '--interface=' + name, '--except-interface=lo', '--bind-interfaces',
                '--pid-file=', '--leasefile-ro', '--dhcp-lease-max=1', '--dhcp-broadcast',
                f'--dhcp-range={pool[2]},{pool[2]},{pool.netmask},10m',
                '--dhcp-option=3', '--dhcp-option=6'
            ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            time.sleep(.25)
            if self.dhcp.poll() is not None:
                raise DhcpSetupError('CARLIFE_P2P_DHCP_START_FAILED')
        except (RuntimeError, OSError) as error:
            self.close()
            raise DhcpSetupError(str(error)) from None
        return local

    def close(self):
        self.group_address = None
        if self.dhcp is not None:
            process = self.dhcp
            self.dhcp = None
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=2)
        if self.owned_address is not None:
            name, index, local = self.owned_address
            self.owned_address = None
            try:
                if socket.if_nametoindex(name) == index:
                    self.command('ip', '-4', 'addr', 'del', str(local), 'dev', name)
            except (OSError, RuntimeError):
                pass  # The group may already have disappeared.
        if self.owned_group is not None:
            _, interface, group = self.owned_group
            self.owned_group = None
            try:
                if self.get(interface, P2P, 'Group') == ['o', group]:
                    self.command('busctl', '--timeout=2', 'call', SERVICE, interface, P2P, 'Disconnect')
            except RuntimeError:
                print('CARLIFE_P2P_OWN_GROUP_CLEANUP_UNCONFIRMED', file=sys.stderr)
