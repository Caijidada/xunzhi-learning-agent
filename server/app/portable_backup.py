"""Export a portable local learning archive with PDFs, excluding model secrets."""
import hashlib
import json
import sqlite3
import tempfile
import time
import zipfile
from pathlib import Path
from .data_management import backup
from .domain import AppError


def create_archive(store, data_dir):
    output=data_dir/'backups';output.mkdir(parents=True,exist_ok=True)
    archive=output/f'learning-{time.time_ns()}.zip'
    with tempfile.TemporaryDirectory() as folder:
        root=Path(folder)
        database=root/backup(store,root)
        manifest={'version':1,'database':'study.sqlite3','documents':[]}
        try:
            with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as z, sqlite3.connect(database) as db:
                rows=db.execute('SELECT id,data FROM documents').fetchall()
                for identity,raw in rows:
                    doc=json.loads(raw)
                    if not doc.get('path'):continue
                    path=Path(doc['path']).resolve()
                    if not path.is_relative_to((data_dir/'documents').resolve()) or not path.is_file():
                        raise AppError('有原始资料缺失或不在资料目录，未创建完整备份','BACKUP_SOURCE_MISSING',409)
                    name='documents/'+hashlib.sha256(identity.encode()).hexdigest()+'.pdf'
                    z.write(path,name)
                    manifest['documents'].append({'id':identity,'file':name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
                    doc['path']=name
                    db.execute('UPDATE documents SET data=? WHERE id=?',(json.dumps(doc,ensure_ascii=False),identity))
                db.commit()
                z.write(database,'study.sqlite3')
                z.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False))
        except BaseException:
            archive.unlink(missing_ok=True)
            raise
    return archive
