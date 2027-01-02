"""Check the scripted-app manifest and MGU_OUT contract used by MGU Store."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def check_panel(layout, info, hmi):
    """Check the installed RHMI description against the controls the app calls."""
    tree = ET.fromstring(layout)
    ids = [item.get('id') for item in tree.iter() if item.tag in ('component', 'container', 'layoutGroup')]
    assert len(ids) == len(set(ids)), f'{hmi}: duplicate element ID'
    assert set(info['containers']) == ({'8', '108'} if hmi == 'ID7' else {'8'})
    state = tree.find("./container[@id='8']")
    assert state is not None, f'{hmi}: missing wireless page'
    metadata = info['containers']['8']
    assert metadata['name'] == 'CarLifeWireless', hmi
    descriptions = metadata['components']
    controls = state.findall('./layoutGroup/component')
    ids = [control.get('id') for control in controls]
    assert len(ids) == len(set(ids)) and set(ids) == set(descriptions), f'{hmi}: component IDs differ'
    buttons = state.findall("./layoutGroup[@name='List']/component[@type='button']")
    assert [b.get('id') for b in buttons] == [str(i) for i in range(11, 17)], f'{hmi}: action order'
    assert state.find("./layoutGroup[@name='Titlebar']/component[@id='9']") is not None, hmi
    required = {'9': 'Title', '10': 'Status', '22': 'Hint', '24': 'Author', '25': 'Repository'}
    required.update({str(i): f'Action{i - 10}' for i in range(11, 17)})
    for number, name in required.items():
        item = descriptions[number]
        assert item['name'] == name, f'{hmi}: missing {name}'
        cell = 'PrimaryText' if hmi == 'ID8' and item['type'] == 'button' else 'Text'
        assert cell in item['rows'][0], f'{hmi}: {name} has no {cell} cell'
    for control in controls:
        item = descriptions[control.get('id')]
        assert item['type'] == control.get('type'), f"{hmi}: {item['name']} type"
        if control.get('type') == 'button':
            widget, focus = ('LT_Button_MediaEntry_1Row', 3) if hmi == 'ID8' else ('LT_Button_1Row', 2)
            assert control.get('widget') == widget, f"{hmi}: {item['name']} widget"
            assert control.find("property[@id='3']").get('value') == str(focus), hmi
            assert item['properties']['Focusable']['value'] == focus, hmi
    if hmi == 'ID7':
        split = tree.find("./container[@id='108']")
        assert split.get('widget') == 'LT_State_Regular_ContentHidden'
        assert split.find("./layoutGroup[@name='ContentPreview']/component[@id='118']").get('widget') == 'LT_Label_1Graphic_Scalable'
        split_metadata = info['containers']['108']
        assert split_metadata['name'] == 'CarLifeWirelessSplit'
        names = {str(int(k) + 100): 'Split' + v for k, v in required.items()}
        names.update({'118': 'SplitPhonePreview', '121': 'SplitHintHeader', '123': 'SplitDevicesHeader'})
        assert set(names) == set(split_metadata['components']) == {i.get('id') for i in split.iter('component')}
        for number, name in names.items():
            desc = split_metadata['components'][number]
            assert desc['name'] == name and ('Graphic' if number == '118' else 'Text') in desc['rows'][0]
        buttons = split.findall("./layoutGroup[@name='List']/component[@type='button']")
        assert [b.get('id') for b in buttons] == [str(i) for i in range(111, 117)]
        assert all(b.find("property[@id='4']").get('value') == '118' for b in [split] + buttons)


def check_store_listing(root, source, catalog, version, release_dir):
    """Verify the two choices users see on GitHub Releases, HTTPS and USB."""
    by_id = {item['id']: item for item in source['components']}
    items = {item['kind']: item for item in catalog['components']}
    assert len(catalog['components']) == len(items) == 2
    app, tool = items['app'], items['tool']
    assert app['title'] == json.loads((root / 'app/package.json').read_bytes())['productName']
    assert '后台组件' in tool['title'] and app['title'] in tool['description']
    assert '已安装的应用程序' in app['description'] and app['description'] != tool['description']
    assert app['requires'] == {tool['id']: version} and app['id'] not in tool['requires']
    assert app['icon'] == 'carlife.png' and tool['icon'] == 'carlife-receiver.png'
    assert app['iconSha256'] != tool['iconSha256']
    tool_manifest = json.loads((root / by_id[tool['id']]['path'] / 'component.json').read_bytes())
    for key in ('id', 'kind', 'version', 'title', 'description', 'requires'):
        assert tool_manifest[key] == tool[key], 'receiver listing mismatch: ' + key
    for item in items.values():
        src = by_id[item['id']]
        for key in ('kind', 'title', 'description', 'requires'):
            assert item[key] == src[key], 'branch listing mismatch: ' + key
        data = (root / item['icon']).read_bytes()
        assert data == (root / src['path'] / src['icon']).read_bytes()
        assert data.startswith(b'\x89PNG\r\n\x1a\n') and len(data) <= 128 * 1024
        assert hashlib.sha256(data).hexdigest() == item['iconSha256']
    for rel in ('mgu-store.json', 'store/mgu-store.json'):
        legacy = json.loads((root / rel).read_bytes())['apps']
        assert set(legacy) == {app['id']}
        for key in ('title', 'description', 'icon', 'iconSha256'):
            assert legacy[app['id']][key] == app[key], rel + ' mismatch: ' + key
    if release_dir is None:
        return
    assert json.loads((release_dir / 'catalog.json').read_bytes()) == catalog
    prefix = 'mgu-repo/mgu-carlife-plus/'
    with ZipFile(release_dir / ('mgu-carlife-plus-' + version + '-usb.zip')) as usb:
        assert usb.testzip() is None
        offline = json.loads(usb.read(prefix + 'catalog.json'))
        names = ['catalog.json']
        for item in items.values():
            icon, artifact = item['icon'], item['artifact']['name']
            assert usb.read(prefix + icon) == (release_dir / icon).read_bytes() == (root / icon).read_bytes()
            assert usb.read(prefix + artifact) == (release_dir / artifact).read_bytes()
            names.extend([icon, artifact])
        assert sorted(usb.namelist()) == sorted(prefix + name for name in names)
        for item in offline['components']:
            assert item['artifact']['url'] == item['artifact']['name']
            item['artifact']['url'] = items[item['kind']]['artifact']['url']
        assert offline == catalog, 'USB and online Store listings differ'


def check(root, release_dir=None):
    source = json.loads((root / 'mgu-repo.json').read_text(encoding='utf-8'))
    app = next(entry for entry in source['components'] if entry['kind'] == 'app')
    folder = root / app['path']
    # Store reads app.json first, then package.json, for a scripted app.
    names = [app['manifest']] if app.get('manifest') else ['app.json', 'package.json']
    manifest_path = next(folder / name for name in names if (folder / name).is_file())
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    expected = manifest['version']
    assert manifest['license'] == 'AGPL-3.0-only'
    license_text = (root / 'LICENSE').read_bytes().replace(b'\r\n', b'\n')
    notices = (root / 'THIRD_PARTY_NOTICES.md').read_bytes().replace(b'\r\n', b'\n')
    assert license_text.lstrip().startswith(b'GNU AFFERO GENERAL PUBLIC LICENSE')
    assert b'AGPL-3.0-only' in notices and b'LICENSES/GPL-3.0-only.txt' in notices and b'MIT License' in notices
    assert app['version'] == expected, (
        f"Store reads {manifest_path.name} version {expected}, "
        f"but mgu-repo.json advertises {app['version']}")
    hmis = ['ID7', 'ID8']
    assert manifest['mguHmi'] == hmis
    for entry in source['components']:
        assert entry['mguHmi'] == hmis
        assert entry['version'] == expected, entry['id'] + ' source version differs'
        if entry['kind'] == 'tool':
            component_root = root / entry['path']
            component = json.loads((component_root / 'component.json').read_text(encoding='utf-8'))
            assert component['mguHmi'] == hmis
            assert component['version'] == expected, entry['id'] + ' payload version differs'
            gpl_path = 'LICENSES/GPL-3.0-only.txt'
            gpl_text = (root / gpl_path).read_bytes().replace(b'\r\n', b'\n')
            assert gpl_text.lstrip().startswith(b'GNU GENERAL PUBLIC LICENSE')
            required = {'LICENSE': license_text, gpl_path: gpl_text, 'THIRD_PARTY_NOTICES.md': notices}
            assert required.keys() <= {item['path'] for item in component['files']}
            for name, body in required.items():
                assert (component_root / name).read_bytes() == body, name + ' receiver notice differs'
            if release_dir is not None:
                with tarfile.open(release_dir / (entry['id'] + '@' + expected + '.tgz')) as archive:
                    for name, body in required.items():
                        assert archive.extractfile('files/' + name).read() == body, name + ' packaged notice differs'
            for item in component['files']:
                actual = hashlib.sha256((component_root / item['path']).read_bytes()).hexdigest()
                assert actual == item['sha256'], item['path'] + ' payload checksum differs'
    receiver = next(entry['id'] for entry in source['components'] if entry['kind'] == 'tool')
    assert app['requires'][receiver] == expected
    catalog = json.loads((root / 'catalog.json').read_text(encoding='utf-8'))
    assert all(entry['mguHmi'] == hmis for entry in catalog['components'])
    assert all(entry['version'] == expected for entry in catalog['components'])
    assert next(entry for entry in catalog['components'] if entry['id'] == app['id'])['requires'][receiver] == expected
    assert sorted(item['id'] for item in catalog['components']) == sorted([app['id'], receiver])
    check_store_listing(root, source, catalog, expected, release_dir)
    tags = set()
    for entry in catalog['components']:
        artifact = entry['artifact']
        filename = entry['id'] + '@' + expected + '.tgz'
        assert artifact['name'] == filename
        tag, basename = artifact['url'].split('/')[-2:]
        assert basename == filename and re.fullmatch('v' + re.escape(expected) + r'(?:-rc\.[1-9]\d*)?', tag)
        tags.add(tag)
        if release_dir is not None:
            payload = (release_dir / filename).read_bytes()
            assert len(payload) == artifact['size'] and hashlib.sha256(payload).hexdigest() == artifact['sha256']
    assert len(tags) == 1, 'App and receiver must refer to the same release'

    replacements = {'id': app['id'], 'version': expected, 'dir': app['path']}
    arguments = []
    for arg in app['build']['args']:
        for key, value in replacements.items():
            arg = arg.replace('{' + key + '}', value)
        arguments.append(arg)
    with tempfile.TemporaryDirectory(prefix='carlife-store-build-') as temp:
        out = Path(temp)
        env = {**os.environ, 'MGU_OUT': str(out)}
        command = [sys.executable, str(root / app['build']['python']), *arguments]
        subprocess.run(command, cwd=root, env=env, check=True, capture_output=True)
        filename = app['id'] + '@' + expected + '.tgz'
        left = sorted(path.name for path in out.iterdir())
        assert left == [filename], f'the build left {left} in MGU_OUT, not {filename} alone'
        with tarfile.open(out / filename) as archive:
            package = json.loads(archive.extractfile('package.json').read())
            assert package['name'] == app['id'] and package['version'] == expected
            assert package['mguHmi'] == hmis
            assert package['license'] == manifest['license']
            assert archive.extractfile('LICENSE').read() == license_text
            assert archive.extractfile('THIRD_PARTY_NOTICES.md').read() == notices
            appdata = json.loads(archive.extractfile('rhmiData/application.json').read())['application']
            assert len(appdata['entryPoints']) == 1
            assert appdata['entryPoints'][0]['insertionStateId'] == 20974
            assert appdata['entryPoints'][0]['insertionFocusId'] == 2
            launcher = appdata['entryPoints'][0]
            assert launcher['private'] is False
            image = 'rhmiData/variantGroups/Common/images/' + launcher['icon']
            assert archive.extractfile(image).read() == (root / 'carlife.png').read_bytes()
            assert appdata['variantGroups'][0]['hmi'] == hmis
            assert [d['hmi'] for d in appdata['uiDescriptions']] == [[h] for h in hmis]
            for desc in appdata['uiDescriptions']:
                root_path = 'rhmiData/uiDescriptions/' + desc['hmi'][0] + '/'
                assert 'rhmiData/' + desc['applicationFilePath'][2:] == root_path + 'application.xml'
                assert 'rhmiData/' + desc['uiDescriptionFilePath'][2:] == root_path + 'uiDescription.json'
                layout = archive.extractfile(root_path + 'application.xml').read()
                info = json.loads(archive.extractfile(root_path + 'uiDescription.json').read())
                check_panel(layout, info, desc['hmi'][0])
                if desc['hmi'] == ['ID7']:
                    base = ET.parse(folder / 'src/wireless.xml').getroot().find("container")
                    assert ET.tostring(ET.fromstring(layout).find("container")) == ET.tostring(base)
        if release_dir is not None:
            assert (out / filename).read_bytes() == (release_dir / filename).read_bytes(), 'Branch/release artifact differs'
        # A stale caller must fail before writing an incorrectly named artifact.
        rejected_out = out / 'rejected'
        rejected_out.mkdir()
        result = subprocess.run([sys.executable, str(root / app['build']['python']), app['id'], '0.0.0'],
                                cwd=root, env={**env, 'MGU_OUT': str(rejected_out)}, capture_output=True)
        assert result.returncode != 0 and not list(rejected_out.iterdir())
    print('PASS: Store icons, launcher and background tool descriptions, manifest version, dependency/catalog/payload versions, MGU_OUT filename, '
          'embedded version and licenses, ID7/ID8 panel bindings, stale caller rejection' +
          (', release artifact parity' if release_dir else ''))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--release-dir', type=Path)
    args = parser.parse_args()
    check(args.repo.resolve(), args.release_dir.resolve() if args.release_dir else None)
