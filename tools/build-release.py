"""Build the app, native receiver tool and dependency catalog for MGU Store."""
import argparse
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import gzip
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT/'app/package.json').read_text(encoding='utf-8'))['version']
RECEIVER = 'jackiez-carlife-receiver'
APP = 'jackiez_carlife_review'
def sha(data): return hashlib.sha256(data).hexdigest()
def encode(obj): return (json.dumps(obj, ensure_ascii=False, indent=2) + '\n').encode()
def text_bytes(data): return data.replace(b'\r\n', b'\n')
def pack(files):
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode='wb', mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, data in sorted(files.items()):
                if name.endswith(('.js','.py','.json','.md')) or name == 'LICENSE':
                    data = text_bytes(data)
                info = tarfile.TarInfo(name); info.size = len(data); info.mode = 0o644
                archive.addfile(info, io.BytesIO(data))
    return out.getvalue()
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--kit', type=Path, required=True)
    ap.add_argument('--zig', required=True)
    ap.add_argument('--out', type=Path, default=ROOT/'dist')
    ap.add_argument('--rc', type=int, help='Publish under v<version>-rc.N, outside the Store stable Tags channel')
    args = ap.parse_args()
    if args.rc is not None and args.rc < 1:
        ap.error('--rc must be a positive integer')
    tag = 'v' + VERSION + (f'-rc.{args.rc}' if args.rc else '')
    args.out.mkdir(parents=True, exist_ok=True)
    source = json.loads((ROOT/'mgu-repo.json').read_text(encoding='utf-8'))
    builder_hmis = json.loads((ROOT/'app/package.json').read_text(encoding='utf8'))['mguHmi']
    listings = {entry['id']: entry for entry in source['components']}
    assert set(listings) == {APP, RECEIVER}
    assert listings[APP]['kind'] == 'app' and listings[RECEIVER]['kind'] == 'tool'
    for entry in source['components']:
        assert entry['mguHmi'] == builder_hmis
        if entry['version'] != VERSION:
            raise SystemExit('Version mismatch: mgu-repo.json ' + entry['id'] + ' is ' +
                             entry['version'] + ', app/package.json is ' + VERSION)
        if entry['id'] == APP and entry.get('requires', {}).get(RECEIVER) != VERSION:
            raise SystemExit('Version mismatch: application receiver dependency must be ' + VERSION)
    bridge = args.out/'factory-bridge.so'
    subprocess.run([args.zig, 'cc', '-target', 'x86_64-linux-gnu.2.24', '-O2', '-s',
                    '-shared', '-fPIC', '-Wall', '-Wextra', '-Werror',
                    str(ROOT/'receiver/native/factory-bridge.c'), '-o', str(bridge), '-ldl', '-lpthread'], check=True)
    payload = {p.name:text_bytes(p.read_bytes()) for p in sorted((ROOT/'receiver/src').glob('*')) if p.suffix in ('.js','.py')}
    for name in ('native-menu-config.json','carlife-audio-command.json','p18-build-inputs.json','sdk-donors.json'):
        payload[name] = text_bytes((ROOT/'receiver/platform'/name).read_bytes())
    payload['factory-bridge.so'] = bridge.read_bytes()
    files = {'payload/'+name:data for name,data in payload.items()}
    files.update({'install.js':text_bytes((ROOT/'receiver/install.js').read_bytes()),
                  'payload-manifest.json':encode({name:sha(data) for name,data in payload.items()}),
                  'LICENSE':text_bytes((ROOT/'LICENSE').read_bytes()),
                  'LICENSES/GPL-3.0-only.txt':text_bytes((ROOT/'LICENSES/GPL-3.0-only.txt').read_bytes()),
                  'THIRD_PARTY_NOTICES.md':text_bytes((ROOT/'THIRD_PARTY_NOTICES.md').read_bytes())})
    component = {'id':RECEIVER,'kind':'tool','version':VERSION,'title':listings[RECEIVER]['title'],
                 'description':listings[RECEIVER]['description'],
                 'mguHmi':builder_hmis,'files':[{'path':name,'mode':'0644','sha256':sha(data)} for name,data in sorted(files.items())],
                 'units':[], 'restart':[], 'activate':['node','install.js','activate'],
                 'deactivate':['node','install.js','deactivate'],
                 'check':['install.js','check']}
    component['requires'] = listings[RECEIVER]['requires']
    files['component.json'] = encode(component)
    artifact = args.out/(RECEIVER+'@'+VERSION+'.tgz')
    artifact.write_bytes(pack({'component.json':files['component.json'],
                               **{'files/'+name:data for name,data in files.items() if name != 'component.json'}}))
    stage = args.out/'receiver-fixture'; stage.mkdir(exist_ok=True)
    for name,data in files.items():
        p=stage/name; p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(data)
    prebuilt=ROOT/'receiver/prebuilt'
    for name,data in files.items():
        p=prebuilt/name; p.parent.mkdir(parents=True,exist_ok=True); p.write_bytes(data)
    spec=importlib.util.spec_from_file_location('app_builder', ROOT/'app/build.py')
    builder=importlib.util.module_from_spec(spec); spec.loader.exec_module(builder)
    assert builder.VERSION == VERSION
    app_file=args.out/(APP+'@'+VERSION+'.tgz'); app_file.write_bytes(pack(builder.package(args.kit)))
    # The app owns the CL launcher. The tool's icon belongs to the Store only.
    assert builder.TITLE == listings[APP]['title']
    icons = {'carlife.png': (ROOT / listings[APP]['path'] / listings[APP]['icon']).read_bytes(),
             'carlife-receiver.png': (ROOT / 'carlife-receiver.png').read_bytes()}
    if len(set(icons.values())) != 2:
        raise ValueError('The launcher and receiver must use different Store icons')
    for name, data in icons.items():
        if not data.startswith(b'\x89PNG\r\n\x1a\n') or len(data) > 128 * 1024:
            raise ValueError('Invalid MGU Store icon: ' + name)
        (args.out / name).write_bytes(data)
    (ROOT / 'carlife.png').write_bytes(icons['carlife.png'])
    # A branch source resolves icon paths relative to the component directory.
    assert listings[RECEIVER]['icon'] == 'carlife-receiver.png'
    (prebuilt / 'carlife-receiver.png').write_bytes(icons['carlife-receiver.png'])
    entries = []
    for ident, file, icon in [(APP, app_file, 'carlife.png'), (RECEIVER, artifact, 'carlife-receiver.png')]:
        item = listings[ident]
        entries.append({'id': ident, 'kind': item['kind'], 'version': VERSION, 'title': item['title'],
                        'description': item['description'], 'author': 'JackieZ123430',
                        'mguHmi': builder_hmis, 'uninstallable': True,
                        'icon': icon, 'iconSha256': sha(icons[icon]), 'requires': item['requires'],
                        'artifact': {'name': file.name, 'size': file.stat().st_size, 'sha256': sha(file.read_bytes()),
                                     'url': 'https://github.com/JackieZ123430/mgu-carlife-plus/releases/download/' + tag + '/' + file.name}})
    (args.out/'catalog.json').write_bytes(encode({'schema':2,'components':entries}))
    (ROOT/'catalog.json').write_bytes(encode({'schema':2,'components':entries}))
    offline=json.loads(json.dumps({'schema':2,'components':entries}))
    for entry in offline['components']: entry['artifact']['url']=entry['artifact']['name']
    with ZipFile(args.out/('mgu-carlife-plus-'+VERSION+'-usb.zip'),'w') as archive:
        for name,data in [('catalog.json',encode(offline)), *icons.items(),
                          (app_file.name,app_file.read_bytes()),(artifact.name,artifact.read_bytes())]:
            archive.writestr(ZipInfo('mgu-repo/mgu-carlife-plus/'+name,date_time=(2026,12,11,0,0,0)),data)
    print(json.dumps({'version':VERSION,'artifacts':[app_file.name,artifact.name],'catalog':'catalog.json'}))
if __name__=='__main__': main()
