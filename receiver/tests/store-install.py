"""Exercise real activation/deactivation code against an isolated target filesystem."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ap=argparse.ArgumentParser()
ap.add_argument('--stage',type=Path,required=True)
ap.add_argument('--node',default='node')
args=ap.parse_args()
with tempfile.TemporaryDirectory(prefix='carlife-install-') as tmp:
    base=Path(tmp); stage=base/'tool'; shutil.copytree(args.stage,stage)
    root=base/'target'; root.mkdir()
    mainapp=root/'usr/lib/oap-mainapp'; mainapp.mkdir(parents=True)
    inputs=stage/'payload/p18-build-inputs.json'; data=json.loads(inputs.read_text())
    for name in ['/usr/bin/carlife','/usr/lib/libCarLife.so','/usr/lib/libCarLifeMedia.so']:
        content=('TEST FACTORY '+name).encode(); p=root/name.lstrip('/'); p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(content)
        data['factoryBaselineFromOriginalPackage'][name]=hashlib.sha256(content).hexdigest()
    inputs.write_text(json.dumps(data))
    manifest=stage/'payload-manifest.json'; m=json.loads(manifest.read_text()); m['p18-build-inputs.json']=hashlib.sha256(inputs.read_bytes()).hexdigest(); manifest.write_text(json.dumps(m))
    py=root/'var/opt/mgu-python/current/bin/python3'; py.parent.mkdir(parents=True); py.write_bytes(b'test')
    env={**os.environ,'CARLIFE_TEST_ROOT':str(root)}
    def run(op,success=True):
        result=subprocess.run([args.node,str(stage/'install.js'),op],env=env,capture_output=True,text=True)
        assert (result.returncode==0)==success, result.stdout+result.stderr
        return result
    runtime=root/'var/opt/owner-carlife-native-menu'
    run('check'); run('activate')
    assert (runtime/'factory-bridge.so').is_file()
    assert (root/'etc/systemd/system/carlife.service.d/60-owner-carlife-native.conf').is_file()
    run('activate')
    (runtime/'auto-connect.json').write_text('{"enabled":true}')
    (runtime/'carlife-p2p.json').write_text('{"enabled":false,"control":"wlan0"}')
    run('deactivate'); run('deactivate')
    assert not (runtime/'factory-bridge.so').exists()
    assert (runtime/'auto-connect.json').exists() and (runtime/'carlife-p2p.json').exists()
    assert not (root/'etc/systemd/system/carlife.service.d/60-owner-carlife-native.conf').exists()
    # Upgrade a pre-existing receiver, then restore its exact files and drop-in.
    (runtime/'factory-bridge.so').write_bytes(b'PREVIOUS BRIDGE')
    drop=root/'etc/systemd/system/carlife.service.d/60-owner-carlife-native.conf'; drop.write_bytes(b'PREVIOUS DROPIN')
    run('activate'); run('deactivate')
    assert (runtime/'factory-bridge.so').read_bytes()==b'PREVIOUS BRIDGE'
    assert drop.read_bytes()==b'PREVIOUS DROPIN'
    # A changed managed file must stop removal before any other file is touched.
    run('activate'); bridge=runtime/'factory-bridge.so'; expected=bridge.read_bytes(); bridge.write_bytes(b'EXTERNAL CHANGE')
    before=drop.read_bytes(); result=run('deactivate',False)
    assert 'File changed after installation' in result.stderr and drop.read_bytes()==before
    bridge.write_bytes(expected); run('deactivate')
    platform=root/'var/opt/jackiez-carlife-receiver/sdk/platform.json'
    (root/'usr/lib/oap-mainapp21').mkdir()
    assert 'CL_HMI' in run('check',False).stderr
    comm=root/'proc/10/comm'; comm.parent.mkdir(parents=True)
    for process,hmi in [('Hmi8','ID8'),('HmiMain3D','ID7')]:
        comm.write_text(process)
        run('activate')
        assert json.loads(platform.read_text())['hmi']==hmi
        run('deactivate')
    mainapp.rmdir()
    run('activate')
    assert json.loads(platform.read_text())['directory']=='/usr/lib/oap-mainapp21'
    run('deactivate')
    # Simulate a failed post-restart readiness probe in the isolated installer.
    installer=stage/'install.js'
    original=installer.read_bytes()
    marker=b"if (!root && (profile === 'compatible-host' || platform.hmi === 'ID8')) {"
    assert original.count(marker)==1
    installer.write_bytes(original.replace(marker,b"if (platform.hmi === 'ID8') {").replace(
        b"cp.execFileSync('/usr/bin/node', [runtime + '/native-menu-runtime.js', '--verify'],",
        b"cp.execFileSync(process.execPath, ['-e', 'process.exit(1)'],"))
    assert 'CL_BRIDGE' in run('activate',False).stderr
    assert not platform.exists() and not (root/'var/opt/jackiez-carlife-receiver/install-state.json').exists()
    assert bridge.read_bytes()==b'PREVIOUS BRIDGE' and drop.read_bytes()==b'PREVIOUS DROPIN'
    installer.write_bytes(original)
    # Unsupported firmware is rejected before the first write.
    (root/'usr/bin/carlife').write_bytes(b'UNSUPPORTED')
    result=run('activate',False)
    last=result.stderr.strip().splitlines()[-1]
    assert last.startswith('CL_FW carlife='+hashlib.sha256(b'UNSUPPORTED').hexdigest()[:12]), last
    assert last.endswith(' unsupported executable') and not (root/'var/opt/jackiez-carlife-receiver/install-state.json').exists()
    assert 'libCarLife.so=' in last and 'libCarLifeMedia.so=' in last
    assert json.loads(result.stderr.splitlines()[0])['/usr/bin/carlife']==hashlib.sha256(b'UNSUPPORTED').hexdigest()
    (root/'usr/lib/libCarLife.so').unlink()
    assert 'libCarLife.so=missing' in run('check',False).stderr.splitlines()[-1]
    for name in ['/usr/bin/carlife','/usr/lib/libCarLife.so']:
        (root/name.lstrip('/')).write_bytes(('TEST FACTORY '+name).encode())
    py.unlink()
    assert run('activate',False).stderr.strip().startswith('CL_PYTHON ')
    (stage/'payload/carlife-firmware.js').write_bytes(b'bad payload')
    assert run('activate',False).stderr.strip().startswith('CL_PAYLOAD Receiver payload checksum mismatch')
    assert not (root/'var/opt/jackiez-carlife-receiver/install-state.json').exists()
print('PASS: ID7/ID8, dual MainApp resolution, failed readiness rollback, fresh install, repeat install, user settings, baseline restore, drift rejection, firmware, Python and payload diagnostics')
