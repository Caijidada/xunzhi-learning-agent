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
                db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
                z.write(database,'study.sqlite3')
                z.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False))
        except BaseException:
            archive.unlink(missing_ok=True)
            raise
    return archive


def import_archive(store, data_dir, archive):
    """Validate in a staging directory before replacing any live learning data."""
    import shutil
    from .backup_validation import prepare_database
    with store.connection() as db:
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('running','queued') LIMIT 1").fetchone():
            raise AppError('请先停止全部任务再导入资料包','TASK_RUNNING',409)
    with tempfile.TemporaryDirectory() as folder:
        stage=Path(folder)
        try:
            with zipfile.ZipFile(archive) as z:
                infos=z.infolist()
                if sum(i.file_size for i in infos)>1024*1024*1024 or len(infos)>10000:
                    raise AppError('资料包解压后过大')
                names=[i.filename for i in infos]
                if len(names)!=len(set(names)): raise AppError('资料包包含重复文件')
                manifest=json.loads(z.read('manifest.json'))
                if manifest.get('version')!=1 or manifest.get('database')!='study.sqlite3':raise AppError('不支持的资料包版本')
                if not isinstance(manifest.get('documents'),list): raise AppError('资料清单格式错误')
                ids=[d['id'] for d in manifest['documents']]
                files=[d['file'] for d in manifest['documents']]
                if len(set(ids))!=len(ids) or len(set(files))!=len(files): raise AppError('资料清单包含重复记录')
                allowed={'manifest.json','study.sqlite3'}
                for item in manifest['documents']:
                    name=item['file']
                    if not name.startswith('documents/') or Path(name).name!=name.split('/',1)[1] or not name.endswith('.pdf'):raise AppError('无效的资料路径')
                    allowed.add(name)
                if set(names)!=allowed:raise AppError('资料包包含未声明文件')
                for name in allowed:
                    target=stage/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read(name))
                for item in manifest['documents']:
                    if hashlib.sha256((stage/item['file']).read_bytes()).hexdigest()!=item['sha256']:raise AppError('原始资料校验失败')
            prepare_database(stage/'study.sqlite3')
            with sqlite3.connect(stage/'study.sqlite3') as db:
                if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise AppError('数据库完整性校验失败')
                tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not {'documents','courses','units','lessons','progress','jobs'}.issubset(tables):raise AppError('资料包数据库结构不完整')
                mapped={d['id']:d for d in manifest['documents']}
                known={r[0] for r in db.execute('SELECT id FROM documents')}
                if not set(mapped).issubset(known): raise AppError('资料清单存在未索引的文件')
                for identity,raw in db.execute('SELECT id,data FROM documents').fetchall():
                    doc=json.loads(raw)
                    if doc.get('path'):
                        if identity not in mapped or doc['path']!=mapped[identity]['file']:raise AppError('资料索引与原文件不一致')
        except (zipfile.BadZipFile,KeyError,ValueError,TypeError,AttributeError,sqlite3.DatabaseError) as exc:
            raise AppError('无法读取资料包，请检查格式与完整性') from exc
        # New unique paths preserve existing PDFs and the automatic rollback database.
        destination=data_dir/'documents'/f'import-{time.time_ns()}'
        safety=backup(store,data_dir/'backups')
        destination.mkdir(parents=True)
        try:
            with sqlite3.connect(stage/'study.sqlite3') as db:
                for item in manifest['documents']:
                    target=destination/Path(item['file']).name
                    shutil.copyfile(stage/item['file'],target)
                    row=db.execute('SELECT data FROM documents WHERE id=?',(item['id'],)).fetchone()
                    doc=json.loads(row[0]);doc['path']=str(target.resolve())
                    db.execute('UPDATE documents SET data=? WHERE id=?',(json.dumps(doc,ensure_ascii=False),item['id']))
                db.commit()
                with store.connection() as live:db.backup(live)
            store.interrupt_running()
        except BaseException:
            with sqlite3.connect(data_dir/'backups'/safety) as source, store.connection() as live:source.backup(live)
            shutil.rmtree(destination)
            raise
    return {'restored':True,'previous_backup':safety}
