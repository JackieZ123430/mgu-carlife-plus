"""Check the scripted-app manifest and MGU_OUT contract used by MGU Store."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile


def check(root, release_dir=None):
    source = json.loads((root / 'mgu-repo.json').read_text(encoding='utf-8'))
    app = next(entry for entry in source['components'] if entry['kind'] == 'app')
    folder = root / app['path']
    # Store reads app.json first, then package.json, for a scripted app.
    names = [app['manifest']] if app.get('manifest') else ['app.json', 'package.json']
    manifest_path = next(folder / name for name in names if (folder / name).is_file())
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    expected = manifest['version']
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
            for item in component['files']:
                actual = hashlib.sha256((component_root / item['path']).read_bytes()).hexdigest()
                assert actual == item['sha256'], item['path'] + ' payload checksum differs'
    receiver = next(entry['id'] for entry in source['components'] if entry['kind'] == 'tool')
    assert app['requires'][receiver] == expected
    catalog = json.loads((root / 'catalog.json').read_text(encoding='utf-8'))
    assert all(entry['mguHmi'] == hmis for entry in catalog['components'])
    assert all(entry['version'] == expected for entry in catalog['components'])
    assert next(entry for entry in catalog['components'] if entry['id'] == app['id'])['requires'][receiver] == expected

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
            import xml.etree.ElementTree as ET
            assert package['mguHmi'] == hmis
            appdata = json.loads(archive.extractfile('rhmiData/application.json').read())['application']
            assert appdata['variantGroups'][0]['hmi'] == hmis
            assert [d['hmi'] for d in appdata['uiDescriptions']] == [[h] for h in hmis]
            for desc in appdata['uiDescriptions']:
                root_path = 'rhmiData/uiDescriptions/' + desc['hmi'][0] + '/'
                assert 'rhmiData/' + desc['applicationFilePath'][2:] == root_path + 'application.xml'
                assert 'rhmiData/' + desc['uiDescriptionFilePath'][2:] == root_path + 'uiDescription.json'
                layout = archive.extractfile(root_path + 'application.xml').read()
                info = json.loads(archive.extractfile(root_path + 'uiDescription.json').read())
                buttons = ET.fromstring(layout).findall(".//component[@type='button']")
                assert len(buttons) == 6
                id8 = desc['hmi'] == ['ID8']
                if not id8:
                    assert layout == (folder / 'src/wireless.xml').read_bytes()
                for button in buttons:
                    assert button.get('widget') == ('LT_Button_MediaEntry_1Row' if id8 else 'LT_Button_1Row')
                    item = info['containers']['8']['components'][button.get('id')]
                    assert ('PrimaryText' if id8 else 'Text') in item['rows'][0]
        if release_dir is not None:
            assert (out / filename).read_bytes() == (release_dir / filename).read_bytes(), 'Branch/release artifact differs'
        # A stale caller must fail before writing an incorrectly named artifact.
        rejected_out = out / 'rejected'
        rejected_out.mkdir()
        result = subprocess.run([sys.executable, str(root / app['build']['python']), app['id'], '0.0.0'],
                                cwd=root, env={**env, 'MGU_OUT': str(rejected_out)}, capture_output=True)
        assert result.returncode != 0 and not list(rejected_out.iterdir())
    print('PASS: Store manifest version, dependency/catalog/payload versions, MGU_OUT filename, '
          'embedded version, stale caller rejection' + (', release artifact parity' if release_dir else ''))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--release-dir', type=Path)
    args = parser.parse_args()
    check(args.repo.resolve(), args.release_dir.resolve() if args.release_dir else None)
