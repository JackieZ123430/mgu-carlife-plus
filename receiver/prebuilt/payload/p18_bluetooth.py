"""Inspect P18's factory Bluetooth and optionally request its CarLife+ connection."""

import argparse
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import select
import shlex
import stat
import subprocess
import sys
import time
from uuid import uuid4


BUS = 'unix:path=/var/run/dbus/connectivity_socket'
PROFILE_SERVICE = 'org.bluez.bluez.ProfileManager1.v3_0_org.bluez.hci0'
PROFILE_INTERFACE = 'org.bluez.bluez.ProfileManager1.v3_0'
DEVICE_INTERFACE = 'org.bluez.bluez.Device.v3_0'
DEVICE_PREFIX = DEVICE_INTERFACE + '_org.bluez.hci0.'
ADAPTER = ('org.bluez.hci0', '/org/bluez/hci0', 'org.bluez.bluez.Adapter')
SERVICE_INTERFACE = 'org.bluez.bluez.Service.v3_0'
SERVICE_PREFIX = SERVICE_INTERFACE + '_org.bluez.hci0.'
CARLIFE_PLUS = 'a45bc7e5-bb50-4949-9de1-f78299cf6d78'
SERIAL_PORT = '00001101-0000-1000-8000-00805f9b34fb'
SPP_DIRECTORY = Path('/tmp/spp')
ADDRESS = r'(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}'
DEVICE_NODE = re.compile(r'dev_((?:[0-9a-fA-F]{2}_){5}[0-9a-fA-F]{2})')


def busctl(*arguments):
    try:
        result = subprocess.run(['busctl', '--address=' + BUS, '--timeout=3', '--no-pager', *arguments],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding='utf-8', timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode == 0 else None


def serial_endpoints(suffix, directory, profile=None):
    endpoints = {}
    names = (profile,) if profile else ('btspp0', 'btspp1')
    for name in names:
        try:
            mode = (directory / (name + '_' + suffix)).lstat().st_mode
        except FileNotFoundError:
            continue
        endpoints[name] = stat.filemode(mode)[0]
    return endpoints


def carlife_services(names, node, path, run):
    prefix = SERVICE_PREFIX + node + '.'
    services = {}
    for name in sorted(names):
        if not name.startswith(prefix):
            continue
        instance = name[len(prefix):]
        if not re.fullmatch(r'[a-zA-Z0-9_]+', instance):
            continue
        object_path = path + '/' + instance
        reply = run('call', name, object_path, SERVICE_INTERFACE, 'getRemoteUUIDAttribute')
        uuid = shlex.split(reply) if reply else []
        if len(uuid) != 2 or uuid[0] != 's' or uuid[1].lower() != CARLIFE_PLUS:
            continue
        reply = run('call', name, object_path, SERVICE_INTERFACE, 'getStatusAttribute')
        state = shlex.split(reply) if reply else []
        services[instance] = state[1] if len(state) == 2 and state[0] == 's' else None
    return services


def factory_names(run):
    listing = run('list')
    if listing is None:
        return None
    return {line.split()[0] for line in listing.splitlines() if line.strip()}


def device_attribute(run, node, field):
    reply = run('call', DEVICE_PREFIX + node, '/org/bluez/hci0/' + node,
                DEVICE_INTERFACE, 'get' + field + 'Attribute')
    return shlex.split(reply) if reply else []


def device_uuids(run, node):
    reply = device_attribute(run, node, 'UUIDs')
    if len(reply) >= 2 and reply[0] == 'as' and reply[1] == str(len(reply) - 2):
        return {uuid.lower() for uuid in reply[2:]}
    return None


def wake_adapter(run=busctl):
    powered = (run('call', *ADAPTER, 'getPoweredAttribute') or '').split()
    if powered == ['b', 'true']:
        return False
    if powered != ['b', 'false']:
        raise RuntimeError('CARLIFE_FACTORY_BLUETOOTH_POWER_UNKNOWN')
    if (run('call', *ADAPTER, 'setPoweredAttribute', 'b', 'true') or '').split() != ['b', 'true']:
        raise RuntimeError('CARLIFE_FACTORY_BLUETOOTH_WAKE_REJECTED')
    return True


def select_paired_phone(preferred=None, run=busctl):
    names = factory_names(run)
    if names is None:
        raise RuntimeError('CARLIFE_FACTORY_BLUETOOTH_UNAVAILABLE')
    supported = []
    connected = []
    for name in sorted(names):
        if not name.startswith(DEVICE_PREFIX):
            continue
        node = name[len(DEVICE_PREFIX):]
        match = DEVICE_NODE.fullmatch(node)
        if not match:
            continue
        phone = match.group(1).replace('_', ':').upper()
        if preferred and phone != preferred.upper():
            continue
        if device_attribute(run, node, 'Paired') != ['b', 'true']:
            continue
        if CARLIFE_PLUS not in (device_uuids(run, node) or ()):
            path = '/org/bluez/hci0/' + node
            if len(carlife_services(names, node, path, run)) != 1:
                continue
        supported.append(phone)
        if device_attribute(run, node, 'Connected') == ['b', 'true']:
            connected.append(phone)
    candidates = connected or supported
    if len(candidates) > 1:
        raise RuntimeError('CARLIFE_MULTIPLE_PAIRED_PHONES')
    return candidates[0] if candidates else None


def snapshot(phone, run=busctl, spp_directory=SPP_DIRECTORY):
    names = factory_names(run)
    if names is None:
        return {'connectivityBus': False}
    suffix = phone.upper().replace(':', '_')
    node = 'dev_' + suffix
    device = DEVICE_PREFIX + node
    path = '/org/bluez/hci0/' + node
    result = {'connectivityBus': True, 'profileManager': PROFILE_SERVICE in names, 'phoneObject': device in names}
    if not result['phoneObject']:
        return result
    result['factorySerialEndpoints'] = serial_endpoints(suffix, spp_directory)
    result['factoryCarLifeServices'] = carlife_services(names, node, path, run)

    for field, key in [('Paired', 'paired'), ('Connected', 'connected'), ('ServicesResolved', 'servicesResolved')]:
        reply = device_attribute(run, node, field)
        result[key] = reply[1] == 'true' if len(reply) == 2 and reply[0] == 'b' else None
    advertised = device_uuids(run, node)
    if advertised is not None:
        result['carlifePlusAdvertised'] = CARLIFE_PLUS in advertised
        result['serialPortAdvertised'] = SERIAL_PORT in advertised
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phone', nargs='?', help='the classic Bluetooth address of the test phone')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--connect-carlife', action='store_true',
                      help='request the exact CarLife+ service for this paired phone on an idle test bench')
    mode.add_argument('--select', action='store_true', help='select an eligible phone from the factory pairing list')
    mode.add_argument('--media-peer', action='store_true', help='read the paired media peer for this session')
    mode.add_argument('--is-paired', action='store_true', help='check one classic address in the factory pairing list')
    parser.add_argument('--wake-adapter', action='store_true', help='wake the factory adapter before the initial selection')
    args = parser.parse_args()
    if (args.phone is not None and not re.fullmatch(ADDRESS, args.phone)) or (not args.select and not args.phone):
        parser.error('expected a classic Bluetooth MAC address')
    if args.wake_adapter and not args.select:
        parser.error('--wake-adapter requires --select')
    if args.select:
        try:
            woke = args.wake_adapter and wake_adapter()
            print(json.dumps({'phone': select_paired_phone(args.phone), 'adapterWoke': woke}))
        except RuntimeError as error:
            parser.exit(1, str(error) + '\n')
        return
    if args.media_peer:
        node = 'dev_' + args.phone.upper().replace(':', '_')
        connected = all(device_attribute(busctl, node, key) == ['b', 'true'] for key in ('Paired', 'Connected'))
        names = []
        if connected:
            for attr in ('Name', 'Alias'):
                reply = device_attribute(busctl, node, attr)
                if len(reply) == 2 and reply[0] == 's':
                    names.append(reply[1])
        print(json.dumps({'connected': connected, 'names': names}))
        return
    if args.is_paired:
        node = 'dev_' + args.phone.upper().replace(':', '_')
        print(json.dumps({'paired': device_attribute(busctl, node, 'Paired') == ['b', 'true']}))
        return
    state = snapshot(args.phone)
    if args.connect_carlife:
        try:
            request_carlife_connection(args.phone, state)
        except RuntimeError as error:
            parser.exit(1, str(error) + '\n')
        state = snapshot(args.phone)
    print(json.dumps(state))


class FactoryConnectionRejected(RuntimeError):
    def __init__(self, reply):
        match = re.fullmatch(r'i (-?\d+)\s*', reply or '')
        self.code = int(match.group(1)) if match else None
        detail = f' (code {self.code})' if self.code is not None else ''
        super().__init__('The BMW CarLife+ service did not accept the connection request' + detail)


def factory_carlife_target(phone, instance):
    node = 'dev_' + phone.upper().replace(':', '_')
    return ('call', SERVICE_PREFIX + node + '.' + instance, '/org/bluez/hci0/' + node + '/' + instance,
            SERVICE_INTERFACE)


def factory_name_owner(name, run):
    reply = run('call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetNameOwner', 's', name)
    owner = shlex.split(reply) if reply else []
    return owner[1] if len(owner) == 2 and owner[0] == 's' and re.fullmatch(r':\d+\.\d+', owner[1]) else None


def request_carlife_connection(phone, state, run=busctl):
    if not state.get('paired'):
        raise RuntimeError('The selected phone must be normally paired')
    services = state['factoryCarLifeServices']
    if len(services) != 1:
        raise RuntimeError('Expected exactly one factory service with the CarLife+ remote UUID')
    instance, status = next(iter(services.items()))
    if status == 'connected':
        return None
    retryable_error = status == 'error' and not state.get('factorySerialEndpoints')
    if status != 'disconnected' and not retryable_error:
        raise RuntimeError('The CarLife+ service is already changing state or its status is unavailable')
    discovering = run('call', *ADAPTER, 'getDiscoveringAttribute')
    if discovering and discovering.split() == ['b', 'true']:
        raise RuntimeError('CARLIFE_FACTORY_BLUETOOTH_DISCOVERY_ACTIVE')
    target = factory_carlife_target(phone, instance)
    reply = run(*target, 'Connect')
    if not reply or reply.split() != ['i', '0']:
        raise FactoryConnectionRejected(reply)
    return target


@contextmanager
def register_carlife_client(phone, state, run):
    if not state.get('profileManager'):
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_MANAGER_UNAVAILABLE')
    if not state.get('paired'):
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_PAIRING_UNAVAILABLE')
    if state.get('factorySerialEndpoints'):
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_ENDPOINT_ALREADY_IN_USE')
    if len(state.get('factoryCarLifeServices', {})) != 1:
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_SERVICE_UNAVAILABLE')
    instance, = state['factoryCarLifeServices']
    if state['factoryCarLifeServices'][instance] not in ('disconnected', 'error'):
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_SERVICE_BUSY')
    discovery = run('call', *ADAPTER, 'getDiscoveringAttribute')
    if (discovery or '').split() != ['b', 'false']:
        raise RuntimeError('CARLIFE_FACTORY_BLUETOOTH_DISCOVERY_UNCONFIRMED')
    reply = run(*factory_carlife_target(phone, instance), 'getRemoteUUIDAttribute')
    uuid = shlex.split(reply) if reply else []
    if len(uuid) != 2 or uuid[0] != 's' or uuid[1].lower() != CARLIFE_PLUS:
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_REMOTE_UUID_CHANGED')
    manager = ('call', factory_name_owner(PROFILE_SERVICE, run) or PROFILE_SERVICE, '/org/bluez/hci0', PROFILE_INTERFACE)
    # The OEM instance adds an underscore and the 17-character device address.
    profile = 'CL' + uuid4().hex[:10]
    reply = None
    try:
        # The OEM lookup compares the remote string case-sensitively.
        reply = run(*manager, 'RegisterProfile', 'ssss', profile, '', uuid[1], 'client')
        if (reply or '').split() != ['i', '0']:
            raise RuntimeError('CARLIFE_FACTORY_CLIENT_REGISTRATION_REJECTED')
        yield profile
    finally:
        # On a timeout the unique name can still have been registered by the daemon.
        # A rejected registration never applies to an existing profile.
        if reply is None or reply.split() == ['i', '0']:
            removed = run(*manager, 'UnregisterProfile', 's', profile)
            if (removed or '').split() != ['i', '0']:
                print('CARLIFE_FACTORY_CLIENT_CLEANUP_UNCONFIRMED', file=sys.stderr, flush=True)


def connect_registered_client(phone, state, run, cleanup):
    services = state.get('factoryCarLifeServices', {})
    if not state.get('paired') or len(services) != 1:
        raise RuntimeError('CARLIFE_FACTORY_CLIENT_SERVICE_CHANGED')
    instance, = services
    target = factory_carlife_target(phone, instance)
    owner = factory_name_owner(target[1], run)
    owned_target = (target[0], owner, *target[2:]) if owner else target
    dispatched = accepted = False

    def release():
        if not dispatched:
            return
        if owner and owner != factory_name_owner(target[1], run):
            return
        if not accepted and not owner:
            return
        beginning = time.monotonic()
        while True:
            raw = run(*owned_target, 'getStatusAttribute')
            current = shlex.split(raw) if raw else []
            elapsed = time.monotonic() - beginning
            if current == ['s', 'connected']:
                result = run(*owned_target, 'Disconnect')
                if (result or '').split() != ['i', '0']:
                    print('CARLIFE_FACTORY_CLIENT_DISCONNECT_UNCONFIRMED', file=sys.stderr, flush=True)
                return
            if current in (['s', 'disconnected'], ['s', 'error']) and (accepted or elapsed >= 1):
                return
            # BMW has no cancel operation and rejects Disconnect until Connect completes.
            if elapsed >= 4:
                print('CARLIFE_FACTORY_CLIENT_DISCONNECT_UNCONFIRMED', file=sys.stderr, flush=True)
                return
            time.sleep(.2)

    def track_request(*args):
        nonlocal dispatched, accepted
        if args != (*target, 'Connect'):
            return run(*args)
        dispatched = True
        reply = run(*owned_target, 'Connect')
        accepted = bool(reply and reply.split() == ['i', '0'])
        if reply and re.fullmatch(r'i (-?\d+)\s*', reply) and not accepted:
            dispatched = False
        return reply

    cleanup.callback(release)
    return owned_target if request_carlife_connection(phone, state, track_request) else None


class FactorySerialStream:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.timeout = 4

    def settimeout(self, seconds):
        self.timeout = seconds

    def recv(self, count):
        ready, _, _ = select.select([self.reader], [], [], self.timeout)
        if not ready:
            raise TimeoutError('CARLIFE_FACTORY_SPP_READ_TIMEOUT')
        return os.read(self.reader, count)

    def sendall(self, data):
        deadline = time.monotonic() + self.timeout
        data = memoryview(data)
        while data:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([], [self.writer], [], remaining)[1]:
                raise TimeoutError('CARLIFE_FACTORY_SPP_WRITE_TIMEOUT')
            written = os.write(self.writer, data)
            if not written:
                raise RuntimeError('CARLIFE_FACTORY_SPP_WRITE_CLOSED')
            data = data[written:]


def wait_for_serial_endpoint(phone, previous, target, run, directory, profile=None):
    suffix = phone.upper().replace(':', '_')
    deadline = time.monotonic() + (8 if profile else 5)
    started = False
    last_status = 'unavailable'
    while time.monotonic() < deadline:
        endpoints = serial_endpoints(suffix, directory, profile)
        added = endpoints.keys() - previous.keys()
        if len(added) > 1:
            raise RuntimeError('CARLIFE_FACTORY_SPP_AMBIGUOUS_ENDPOINT')
        reply = run(*target, 'getStatusAttribute')
        state = shlex.split(reply) if reply else []
        if len(state) == 2 and state[0] == 's' and state[1] in ('connecting', 'connected', 'disconnected', 'error'):
            last_status = state[1]
            if started and last_status in ('disconnected', 'error'):
                raise RuntimeError('CARLIFE_FACTORY_SPP_CONNECT_ENDED_' + last_status.upper())
            started = started or last_status in ('connecting', 'connected')
        if added and state == ['s', 'connected']:
            name, = added
            if endpoints[name] not in ('c', 'l'):
                raise RuntimeError('CARLIFE_FACTORY_SPP_UNEXPECTED_ENDPOINT_TYPE')
            return directory / (name + '_' + suffix)
        time.sleep(.15)
    raise RuntimeError('CARLIFE_FACTORY_SPP_ENDPOINT_UNAVAILABLE_' + last_status.upper())


def resolve_serial_endpoint(endpoint):
    entry = endpoint.lstat()
    if stat.S_ISCHR(entry.st_mode):
        return endpoint, entry
    if not stat.S_ISLNK(entry.st_mode) or entry.st_uid != endpoint.parent.lstat().st_uid:
        raise RuntimeError('CARLIFE_FACTORY_SPP_UNTRUSTED_ENDPOINT')
    target = endpoint.readlink()
    if not re.fullmatch(r'/dev/pts/[0-9]+', target.as_posix()):
        raise RuntimeError('CARLIFE_FACTORY_SPP_UNTRUSTED_ENDPOINT')
    device = target.lstat()
    if not stat.S_ISCHR(device.st_mode) or (device.st_uid, device.st_gid) != (entry.st_uid, entry.st_gid):
        raise RuntimeError('CARLIFE_FACTORY_SPP_UNTRUSTED_ENDPOINT')
    return target, device


@contextmanager
def factory_serial(phone, run=busctl, directory=SPP_DIRECTORY):
    with ExitStack() as cleanup:
        state = snapshot(phone, run, directory)
        profile = None
        previous = state.get('factorySerialEndpoints', {})
        try:
            target = request_carlife_connection(phone, state, run)
        except FactoryConnectionRejected as error:
            if error.code != 13:
                raise
            state = snapshot(phone, run, directory)
            profile = cleanup.enter_context(register_carlife_client(phone, state, run))
            previous = serial_endpoints(phone.upper().replace(':', '_'), directory, profile)
            if previous:
                raise RuntimeError('CARLIFE_FACTORY_CLIENT_ENDPOINT_ALREADY_IN_USE')
            target = connect_registered_client(phone, snapshot(phone, run, directory), run, cleanup)
        if target is None:
            raise RuntimeError('CARLIFE_FACTORY_SPP_ALREADY_IN_USE')
        if profile is None:
            cleanup.callback(run, *target, 'Disconnect')
        endpoint = wait_for_serial_endpoint(phone, previous, target, run, directory, profile)
        device, expected = resolve_serial_endpoint(endpoint)
        flags = os.O_NONBLOCK | os.O_NOCTTY | os.O_NOFOLLOW
        reader = os.open(device, os.O_RDONLY | flags)
        cleanup.callback(os.close, reader)
        writer = os.open(device, os.O_WRONLY | flags)
        cleanup.callback(os.close, writer)
        src, dst = os.fstat(reader), os.fstat(writer)
        selected, current = resolve_serial_endpoint(endpoint)
        if (selected != device or not os.path.samestat(expected, current) or
                not os.path.samestat(expected, src) or not os.path.samestat(expected, dst)):
            raise RuntimeError('CARLIFE_FACTORY_SPP_ENDPOINT_CHANGED')
        yield FactorySerialStream(reader, writer)


if __name__ == '__main__':
    main()
