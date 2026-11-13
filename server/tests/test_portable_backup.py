import json,zipfile
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.portable_backup import create_archive


def test_archive_excludes_local_secrets(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    (tmp_path/'model-secrets.json').write_text('secret')
    archive=create_archive(store,tmp_path)
    with zipfile.ZipFile(archive) as z:
        assert set(z.namelist())=={'manifest.json','study.sqlite3'}
        assert json.loads(z.read('manifest.json'))['version']==1
