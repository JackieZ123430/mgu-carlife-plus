"""Validate dynamic hotspot addressing before any firewall change."""
import contextlib
import importlib.util
import io
import ipaddress
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'src/carlife-hotspot-egress.py'
spec = importlib.util.spec_from_file_location('hotspot_test', source)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)


def exercise(local, peer, address, expected=True, route='dev wlan_bridge'):
    leases = []

    class Lease:
        def __init__(self, interface, remote):
            leases.append((str(interface), remote))
        def close(self):
            leases.append('closed')

    module = SimpleNamespace()
    loader = SimpleNamespace(exec_module=lambda value: setattr(value, 'FactoryEgress', Lease))
    loaded = SimpleNamespace(loader=loader)
    output = io.StringIO()
    with patch.object(helper.sys, 'argv', ['helper', local, peer]), \
         patch.object(helper.subprocess, 'check_output', side_effect=[f'3: wlan_bridge inet {address}', route]), \
         patch.object(helper.importlib.util, 'spec_from_file_location', return_value=loaded), \
         patch.object(helper.importlib.util, 'module_from_spec', return_value=module), \
         patch.object(helper.signal, 'signal'), \
         patch.object(helper.select, 'select', return_value=([], [], [])), \
         contextlib.redirect_stdout(output):
        try:
            helper.main()
            assert expected
        except RuntimeError:
            assert not expected
    if expected:
        assert leases == [(address, peer), 'closed']
        assert output.getvalue().strip() == '{"ready":true}'
    else:
        assert not leases and not output.getvalue()


exercise('172.16.222.1', '172.16.222.2', '172.16.222.1/27')
exercise('172.16.222.97', '172.16.222.100', '172.16.222.97/27')
exercise('10.42.5.1', '10.42.5.2', '10.42.5.1/24')
exercise('172.16.222.1', '172.16.222.100', '172.16.222.1/27', False)
exercise('172.16.222.1', '172.16.222.1', '172.16.222.1/27', False)
exercise('172.16.222.1', '172.16.222.2', '172.16.222.1/27', False, 'dev wlan0')
exercise('172.16.222.1', '172.16.222.2', '172.16.222.1/27', False, 'via 172.16.222.3 dev wlan_bridge')
print('PASS: dynamic subnets, lease cleanup, off-link/self-address rejection and route validation')


peer = ipaddress.IPv4Address('192.0.2.9')
observed = '02:00:00:00:00:11'
other = '02:00:00:00:00:22'
device = dict(address=str(peer), mac=observed, seenAt=99500)
snapshot = dict(version=2, interface='wlan_bridge', devices=[device])
assert helper.snapshot_identity(snapshot, peer, 100000) == observed
for data in [
    {}, dict(snapshot, version=1), dict(snapshot, interface='wlan0'), dict(snapshot, devices='bad'),
    dict(snapshot, devices=[device]*17), dict(snapshot, devices=[device, dict(device, mac=other)]),
    dict(snapshot, devices=[device, dict(device, address='192.0.2.5')]),
    dict(snapshot, devices=[dict(device, seenAt=80000)]), dict(snapshot, devices=[dict(device, seenAt=105000)]),
    dict(snapshot, devices=[dict(device, mac='00:00:00:00:00:00')]),
    dict(snapshot, devices=[dict(device, mac='ff:ff:ff:ff:ff:ff')]),
    dict(snapshot, devices=[dict(device, mac='01:02:03:04:05:06')]),
    dict(snapshot, devices=[dict(device, mac='invalid')]), dict(snapshot, devices=[None])
]:
    assert helper.snapshot_identity(data, peer, 100000) is None, json.dumps(data)
assert helper.snapshot_identity(dict(snapshot, devices=[device, dict(device, mac=other, address='192.0.2.6')]),
                                peer, 100000) == observed
for flags, mac, expected in [('0x0','00:00:00:00:00:00','incomplete'),('0x2',observed,'resolved'),
                             ('0x6',observed,'static'), ('0x2',other,'conflict'), ('0x0',other,'unknown')]:
    row = '{} 0x1 {} {} * wlan_bridge'.format(peer, flags, mac)
    assert helper.arp_state(row,peer,observed) == expected
    assert helper.arp_state(row.replace('wlan_bridge','wlan0'),peer,observed) == 'missing'
    assert helper.arp_state(row+'\n'+row,peer,observed) == 'unknown'
for state in ['missing','resolved','static','conflict','unknown','incomplete']:
    for current in [None,observed,other]:
        with patch.object(helper,'read_identity', return_value=current), \
             patch.object(helper,'neighbor_state', return_value=state), \
             patch.object(helper,'resolve_incomplete') as update:
            helper.repair_neighbor(peer,observed)
            assert update.call_count == int(current==observed and state=='incomplete')
with patch.object(helper,'read_identity',return_value=observed), \
     patch.object(helper,'neighbor_state',side_effect=['incomplete','resolved']), \
     patch.object(helper,'resolve_incomplete') as update:
    assert helper.repair_neighbor(peer,observed)=='recovered'
    update.assert_called_once_with(peer,observed)
with patch.object(helper,'read_identity',return_value=observed), \
     patch.object(helper,'neighbor_state',return_value='incomplete'), \
     patch.object(helper,'resolve_incomplete',side_effect=PermissionError):
    assert helper.repair_neighbor(peer,observed)=='unavailable'
print('PASS: fresh capture, unicast MAC, request binding, no override, dynamic recovery and unavailable kernel')
