"""MGU Store branch/tag build: no downloads and no SDK redistribution."""
import importlib.util
import os
from pathlib import Path
import sys

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('carlife_app_build',HERE/'build.py')
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)
spec=importlib.util.spec_from_file_location('carlife_release_build',HERE.parent/'tools/build-release.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
ident=sys.argv[1] if len(sys.argv)>1 else builder.ID
if ident != builder.ID:
    raise SystemExit('CarLife application id collision: remove the conflicting source before installing')
if len(sys.argv) > 2 and sys.argv[2] != builder.VERSION:
    raise SystemExit('Store expects ' + sys.argv[2] + ', app/package.json declares ' + builder.VERSION)
out=Path(os.environ['MGU_OUT']);out.mkdir(parents=True,exist_ok=True)
p=out/(ident+'@'+builder.VERSION+'.tgz')
p.write_bytes(release.pack(builder.package(None)))
print(p)
