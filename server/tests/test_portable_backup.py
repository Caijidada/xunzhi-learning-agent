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


def test_archive_import_roundtrip_and_traversal(tmp_path):
    import io,pytest
    from server.app.portable_backup import import_archive
    from server.app.domain import AppError
    source=tmp_path/'source';source.mkdir()
    store=Store(source);seed_demo(store)
    archive=create_archive(store,source)
    target=tmp_path/'target';target.mkdir();new=Store(target)
    import_archive(new,target,archive)
    assert new.get('courses','course_demo')['id']=='course_demo'
    bad=io.BytesIO()
    with zipfile.ZipFile(bad,'w') as z:
        z.writestr('manifest.json',json.dumps({'version':1,'database':'study.sqlite3','documents':[{'file':'documents/../evil.pdf'}]}))
    bad.seek(0)
    with pytest.raises(AppError):import_archive(new,target,bad)
    assert new.get('courses','course_demo')


def test_real_document_path_rebased_on_import(tmp_path):
    from server.app.portable_backup import import_archive
    source=tmp_path/'source';source.mkdir();store=Store(source);seed_demo(store)
    docs=source/'documents';docs.mkdir();pdf=docs/'sample.pdf';pdf.write_bytes(b'%PDF-test-content')
    document=store.get('documents','document_demo');document['path']=str(pdf);store.put('documents','document_demo',document)
    archive=create_archive(store,source)
    destination=tmp_path/'destination';destination.mkdir();target=Store(destination)
    import_archive(target,destination,archive)
    from pathlib import Path
    imported=Path(target.get('documents','document_demo')['path'])
    assert imported.is_relative_to(destination/'documents')
    assert imported.read_bytes()==pdf.read_bytes()
