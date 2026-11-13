"""Read-only local installation diagnostics. Never reads model credentials."""
import importlib.util
import json
import shutil
import sys
from pathlib import Path

root=Path(__file__).resolve().parents[1]
checks={'python_3_11_or_newer':sys.version_info>=(3,11),
        'node':bool(shutil.which('node')),'npm':bool(shutil.which('npm')),
        'frontend_dependencies':(root/'web/node_modules').is_dir()}
for name in ('fastapi','uvicorn','pydantic','httpx','pypdf','rank_bm25','jieba'):
    checks[name]=importlib.util.find_spec(name) is not None
print(json.dumps({'checks':checks,'ok':all(checks.values())},ensure_ascii=False,indent=2))
sys.exit(0 if all(checks.values()) else 1)
