"""Validate dynamic hotspot addressing before any firewall change."""
import contextlib
import importlib.util
import io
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
print('PASS: dynamic subnets, lease cleanup, off-link/self-address rejection and route validation')
