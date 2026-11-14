import os
import pytest
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.data_management import delete_course
from server.app.source_cleanup import inspect_sources,cleanup_sources
from server.app.domain import AppError


def test_cleanup_protects_backup_sources_recent_files_and_symlinks(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    root=tmp_path/'documents';root.mkdir()
    for name in ('kept.pdf','orphan.pdf','new.pdf'):(root/name).write_bytes(b'pdf')
    for name in ('kept.pdf','orphan.pdf'):os.utime(root/name,(1,1))
    outside=tmp_path/'outside.pdf';outside.write_bytes(b'external');(root/'link.pdf').symlink_to(outside)
    document=store.get('documents','document_demo');document['path']=str(root/'kept.pdf');store.put('documents','document_demo',document)
    delete_course(store,'course_demo')
    assert inspect_sources(store,tmp_path)[1]=={'removable_files':1,'removable_bytes':3,'protected_files':1,'recent_files':1}
    assert cleanup_sources(store,tmp_path)['removed_files']==1
    assert (root/'kept.pdf').exists() and (root/'new.pdf').exists() and outside.exists()
    assert not (root/'orphan.pdf').exists()


def test_unreadable_backup_blocks_cleanup(tmp_path):
    store=Store(tmp_path);(tmp_path/'backups').mkdir()
    (tmp_path/'backups'/'study-bad.sqlite3').write_bytes(b'broken')
    with pytest.raises(AppError,match='暂不清理'):cleanup_sources(store,tmp_path)
