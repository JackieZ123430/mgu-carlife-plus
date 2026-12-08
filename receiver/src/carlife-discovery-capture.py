"""CarLife discovery for P18 Wi-Fi uplink, scoped to the verified broadcast."""
import argparse
import ctypes as C
import ipaddress
import json
import os
from pathlib import Path
import socket
import struct
import time

ANNOUNCEMENT = b'CarlifeHost'
PORT = 7999
TTL = 8.5

class Instruction(C.Structure):
    _fields_ = [('code', C.c_ushort), ('true', C.c_ubyte), ('false', C.c_ubyte), ('value', C.c_uint)]

class Program(C.Structure):
    _fields_ = [('size', C.c_ushort), ('instructions', C.POINTER(Instruction))]

def receiver(interface):
    # Ethernet IPv4, UDP, no IP options or fragments, exact discovery datagram.
    values = [
        (0x28, 0, 0, 12), (0x15, 0, 16, 0x0800),
        (0x30, 0, 0, 14), (0x15, 0, 14, 0x45),
        (0x30, 0, 0, 23), (0x15, 0, 12, 17),
        (0x28, 0, 0, 20), (0x45, 10, 0, 0x3fff),
        (0x28, 0, 0, 36), (0x15, 0, 8, PORT),
        (0x28, 0, 0, 38), (0x15, 0, 6, 19),
        (0x20, 0, 0, 42), (0x15, 0, 4, 0x4361726c),
        (0x20, 0, 0, 46), (0x15, 0, 2, 0x69666548),
        (0x20, 0, 0, 49), (0x15, 1, 0, 0x486f7374),
        (6, 0, 0, 0), (6, 0, 0, 53),
    ]
    # Every failed check must jump to the reject instruction at index 18.
    for index in (1, 3, 5, 9, 11, 13, 15):
        code, yes, _, value = values[index]
        values[index] = (code, yes, 18 - index - 1, value)
    instructions = (Instruction * len(values))(*(Instruction(*v) for v in values))
    program = Program(len(instructions), instructions)
    sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(0x0800))
    try:
        sock.bind((interface, 0))
        attach = C.CDLL(None, use_errno=True).setsockopt
        if attach(sock.fileno(), socket.SOL_SOCKET, 26, C.byref(program), C.sizeof(program)) != 0:
            raise OSError(C.get_errno(), 'attach discovery filter')
        sock.setsockopt(socket.SOL_SOCKET, 44, 1)  # SO_LOCK_FILTER
        sock.settimeout(0.5)
        return sock
    except Exception:
        sock.close()
        raise

def publish(path, seen, interface):
    temporary = path.with_name(path.name + '.new')
    fd = os.open(str(temporary), os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            legacy = path.name == 'phones.json'
            data = {'version': 1 if legacy else 2, 'devices': []}
            if not legacy:
                data['interface'] = interface
            for address, (seen_at, mac) in seen.items():
                device = {'address': address, 'seenAt': round(seen_at * 1000)}
                if not legacy:
                    device['mac'] = mac
                data['devices'].append(device)
            json.dump(data, stream)
        os.replace(temporary, path)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('interface', choices=('wlan0', 'wlan_bridge'))
    parser.add_argument('subnet', type=ipaddress.IPv4Network)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('--seconds', type=int, default=15)
    parser.add_argument('--uid', type=int, default=13005)
    args = parser.parse_args()
    assert 1 <= args.seconds <= 120 and args.uid in (13005, 65534)
    seen = {}
    end = time.monotonic() + args.seconds
    with receiver(args.interface) as sock:
        os.setgroups([])
        os.setgid(args.uid)
        os.setuid(args.uid)
        while time.monotonic() < end:
            now = time.time()
            try:
                frame, sender = sock.recvfrom(64)
            except socket.timeout:
                continue
            if sender[2] == socket.PACKET_OUTGOING or frame[42:53] != ANNOUNCEMENT:
                continue
            address = ipaddress.IPv4Address(frame[26:30])
            destination = ipaddress.IPv4Address(frame[30:34])
            if address not in args.subnet or address in (args.subnet.network_address, args.subnet.broadcast_address):
                continue
            if destination != args.subnet.broadcast_address:
                continue
            source_mac = frame[6:12]
            if not any(source_mac) or source_mac[0] & 1:
                continue
            seen = {a: entry for a, entry in seen.items() if now - entry[0] <= TTL}
            if len(seen) < 16 or str(address) in seen:
                mac = ':'.join('{:02x}'.format(octet) for octet in source_mac)
                seen[str(address)] = now, mac
                publish(args.snapshot, seen, args.interface)

if __name__ == '__main__':
    main()
