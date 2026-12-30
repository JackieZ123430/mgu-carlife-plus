"""Build the wireless CarLife app package for MGU Store’s USB page."""

import argparse
import ast
import gzip
import io
import json
from pathlib import Path
import tarfile
import uuid
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZipInfo


PACKAGE = json.loads((Path(__file__).resolve().parent / "package.json").read_text(encoding="utf-8"))
ID = PACKAGE["name"]
VERSION = PACKAGE["version"]
TITLE = PACKAGE["productName"]
SRC = Path(__file__).resolve().parent / "src"


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def uid(name):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "urn:jackiez:carlife-review:" + name))


def platform_manifest(kit):
    if kit is None:
        return json.loads((SRC.parent / "platform/manifest.json").read_text(encoding="utf-8"))
    tree = ast.parse((kit / "tools/build.py").read_text(encoding="utf-8"))
    declarations = {}
    names = {"PLATFORM_PROXIES": "proxies", "PLATFORM_SERVICES": "services"}
    for statement in tree.body:
        if isinstance(statement, ast.Assign):
            for target in statement.targets:
                if isinstance(target, ast.Name) and target.id in names:
                    declarations[names[target.id]] = ast.literal_eval(statement.value)
    if declarations.keys() != {"proxies", "services"}:
        raise ValueError("The idrive7-apps kit is missing OAP platform metadata")
    return declarations


def state_metadata(state):
    # The second ID7 state owns distinct component IDs, including its actions.
    preview = state.get('id') == '108'
    offset = 100 if preview else 0
    names = {9: "Title", 10: "Status", 22: "Hint", 24: "Author", 25: "Repository"}
    names.update({18: "PhonePreview", 21: "HintHeader", 23: "DevicesHeader"})
    names.update({number: f"Action{number - 10}" for number in range(11, 17)})
    components = {}
    for component in state.iter("component"):
        number = int(component.attrib["id"])
        properties = {"Visible": {"value": 1, "type": "UInt"}}
        focus = component.find("property[@id='3']")
        if focus is not None:
            properties["Focusable"] = {"value": int(focus.attrib["value"]), "type": "UInt"}
        initial_text = {9: "百度 CarLife（无线）", 22: "请在手机上打开 CarLife+"}
        rows = [{"Text": {"value": initial_text.get(number - offset, ""), "type": "Text"}}]
        if component.get("widget") == "LT_Label_1Graphic_Scalable":
            rows = [{"Graphic": {"value": "", "type": "Text"}}]
        if component.get('widget') == 'LT_Button_MediaEntry_1Row':
            row = rows[0]
            row['PrimaryText'] = row.pop('Text')
            row['FrequencyText'] = {'value': '', 'type': 'Text'}
            for flag in ('FrequencyVisible', 'IconVisible', 'ProgressVisible', 'IsPlaying'):
                row[flag] = {'value': False, 'type': 'Bool'}
        name = ("Split" if preview else "") + names[number - offset]
        components[str(number)] = {"type": component.attrib["type"], "name": name,
                                   "properties": properties, "rows": rows}
    return {"type": "state", "name": "CarLifeWirelessSplit" if preview else "CarLifeWireless",
            "components": components}


def ui_metadata(layout):
    states = ET.fromstring(layout).findall("container")
    return {"schemaVersion": "1.3.0", "containers": {s.get("id"): state_metadata(s) for s in states}}


def id8_layout(source):
    tree = ET.fromstring(source)
    state = tree.find('container')
    state.set('widget', 'LT_State_Wide_List')
    title = state.find("layoutGroup[@name='Titlebar']")
    state.remove(title)
    state.insert(0, title)
    for item in state.iter('component'):
        if item.get('type') == 'label':
            item.set('widget', 'LT_ScrollLabel')
        if item.get('type') == 'button':
            item.set('widget', 'LT_Button_MediaEntry_1Row')
            item.find("property[@id='3']").set('value', '3')
    return ET.tostring(tree, encoding='utf-8', xml_declaration=True)


def id7_layout(source):
    """One installed-app entry, with a wide list and a native split view."""
    tree = ET.fromstring(source)
    state = ET.fromstring(source).find('container')
    tree.append(state)
    state.set('widget', 'LT_State_Regular_ContentHidden')
    group = state.find("./layoutGroup[@name='List']")

    def label(identifier, widget):
        item = ET.Element("component", id=str(identifier), type="label", widget=widget)
        ET.SubElement(item, "property", id="2", value="1")
        ET.SubElement(item, "property", id="3", value="0")
        return item

    for before, header in (('22', 21), ('10', 23)):
        field = group.find("./component[@id='" + before + "']")
        group.insert(list(group).index(field), label(header, 'LT_Label_Header_1Row'))
    for button in group.findall("./component[@type='button']"):
        ET.SubElement(button, "property", id="4", value="118")
    preview = ET.SubElement(state, 'layoutGroup', id='20', name='ContentPreview')
    preview.append(label(18, 'LT_Label_1Graphic_Scalable'))
    ET.SubElement(state, 'property', id='4', value='118')
    for element in state.iter():
        if element.tag in ('container', 'layoutGroup', 'component'):
            element.set('id', str(int(element.get('id')) + 100))
    return ET.tostring(tree, encoding='utf-8', xml_declaration=True)


def package(kit):
    original = (SRC / "wireless.xml").read_bytes()
    layout = id7_layout(original)
    manifest = {
        "name": ID, "version": VERSION, "productName": TITLE, "private": True,
        "description": "BMW MGU 百度无线 CarLife",
        "author": "JackieZ123430", "license": PACKAGE["license"], "main": "javascript/app.js",
        "engines": {"node": ">=8.7.0"}, "mguLocalOnly": True, "mguHmi": PACKAGE["mguHmi"],
        "oapAppSettings": {
            "maxDiskUsage": 20971520, "cpuLimit": 20, "memoryThresholdKB": 65536,
            "priority": "PRIO_LOW", "visibility": "FOREGROUND", "latencyClass": "FOREGROUND",
            "loggingId": "CLRV", "userLoginRequired": False, "backgroundPriority": 200,
            "someipManifest": "manifest.json"},
        "files": ["package.json", "config", "javascript", "manifest.json", "permissions.json",
                  "npm-shrinkwrap.json", "rhmiData", "LICENSE", "THIRD_PARTY_NOTICES.md"]}
    entry = {
        "name": "CARLIFE_WIRELESS_ENTRY", "uuid": uid("entry"), "textId": "SID_CARLIFE_WIRELESS",
        "icon": "carlife_review.png",
        "insertionStateId": 20974, "insertionFocusId": 2, "insertionMode": "INSERT_BELOW",
        "insertionOrder": 0, "insertionPriority": 0, "previewType": "NONE",
        "bookmarkable": False, "private": False, "appearance": "DEFAULT",
        "isGroupHeader": False, "insertionGroup": 0}
    application = {"schemaVersion": "1.3.0", "application": {
        "uuid": uid("app"), "type": "OnlineApp", "name": ID, "vendor": "JackieZ123430",
        "version": VERSION, "defaultLanguage": "en_GB", "stringBundleUuid": uid("strings"),
        "resourceBundleUuid": uid("resources"), "entryPoints": [entry],
        "uiDescriptions": [{"applicationFilePath": f"./uiDescriptions/{hmi}/application.xml",
                            "uiDescriptionFilePath": f"./uiDescriptions/{hmi}/uiDescription.json", "hmi": [hmi]}
                           for hmi in PACKAGE["mguHmi"]],
        "variantGroups": [{"stringsPath": "./variantGroups/Common/texts",
                           "resourcesPath": "./variantGroups/Common/images", "hmi": PACKAGE["mguHmi"], "brands": ["BMW"]}]}}
    files = {
        "LICENSE": (SRC.parent.parent / "LICENSE").read_bytes(),
        "THIRD_PARTY_NOTICES.md": (SRC.parent.parent / "THIRD_PARTY_NOTICES.md").read_bytes(),
        "package.json": encode(manifest),
        "manifest.json": encode(platform_manifest(kit)),
        "permissions.json": ((kit / "platform/permissions.json") if kit else SRC.parent / "platform/permissions.json").read_bytes(),
        "npm-shrinkwrap.json": encode({"name": ID, "version": VERSION, "lockfileVersion": 1}),
        "config/base.json": encode({"rhmiLoadingEnabled": True, "entryPointLoadingEnabled": True,
                                    "joynrLoadingEnabled": False}),
        "rhmiData/application.json": encode(application),
        "rhmiData/uiDescriptions/ID7/application.xml": layout,
        "rhmiData/uiDescriptions/ID7/uiDescription.json": encode(ui_metadata(layout)),
        "rhmiData/variantGroups/Common/images/carlife_review.png": (SRC / "carlife_review.png").read_bytes(),
    }
    id8 = id8_layout(original)
    files["rhmiData/uiDescriptions/ID8/application.xml"] = id8
    files["rhmiData/uiDescriptions/ID8/uiDescription.json"] = encode(ui_metadata(id8))
    for lang in ("en_GB", "zh_CN", "zh_TW"):
        files[f"rhmiData/variantGroups/Common/texts/{lang}.json"] = encode({entry["textId"]: TITLE})
    for name in ("app.js", "app-backend.js", "wireless-panel.js", "selector.js"):
        files[f"javascript/{name}"] = (SRC / name).read_bytes()
    return files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--kit", type=Path, required=True, help="idrive7-apps/kit")
    parser.add_argument("--usb-zip", type=Path, required=True)
    args = parser.parse_args()
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            for name, data in sorted(package(args.kit).items()):
                header = tarfile.TarInfo(name)
                header.size = len(data)
                header.mode = 0o644
                archive.addfile(header, io.BytesIO(data))
    usb_path = f"oap/{ID}@{VERSION}.tgz"
    with ZipFile(args.usb_zip, "w") as usb:
        usb.writestr(ZipInfo(usb_path, date_time=(2026, 12, 8, 0, 0, 0)), output.getvalue())
    print(f"{args.usb_zip}: {usb_path} ({len(output.getvalue())} bytes)")


if __name__ == "__main__":
    main()
