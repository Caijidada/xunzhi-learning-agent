"""Remove only aged source PDFs unreferenced by live data or database backups."""
import json
import sqlite3
import time
from pathlib import Path
from .domain import AppError


def inspect_sources(store, data_dir):
    referenced=set()
    def collect(db):
        for row in db.execute('SELECT data FROM documents'):
            value=json.loads(row[0]).get('path')
            if value:referenced.add(Path(value).resolve())
    try:
        with store.connection() as db:
            if db.execute("SELECT 1 FROM jobs WHERE status IN ('queued','running') LIMIT 1").fetchone():
                raise AppError('请等生成任务结束后再检查资料占用','TASK_RUNNING',409)
            collect(db)
        for path in (data_dir/'backups').glob('study-*.sqlite3'):
            with sqlite3.connect(f'{path.resolve().as_uri()}?mode=ro',uri=True) as db:collect(db)
    except (sqlite3.DatabaseError,ValueError,TypeError,AttributeError) as exc:
        raise AppError('有备份无法读取，暂不清理，以免影响恢复','BACKUP_UNREADABLE',409) from exc
    root=(data_dir/'documents').resolve()
    removable=[];protected=0;recent=0
    for path in root.rglob('*.pdf'):
        if path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(root):continue
        if path.resolve() in referenced:protected+=1
        elif time.time()-path.stat().st_mtime<86400:recent+=1
        else:removable.append(path)
    return removable,{'removable_files':len(removable),'removable_bytes':sum(p.stat().st_size for p in removable),
                      'protected_files':protected,'recent_files':recent}


def cleanup_sources(store,data_dir):
    paths,report=inspect_sources(store,data_dir)
    removed=0;size=0
    for path in paths:
        size+=path.stat().st_size
        path.unlink()
        removed+=1
    return {'removed_files':removed,'removed_bytes':size}
