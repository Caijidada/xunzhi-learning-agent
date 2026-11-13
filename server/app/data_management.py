"""Portable learning exports and consistent local database backups (no credentials)."""
import json
import sqlite3
import time
from pathlib import Path
from .domain import AppError


def export_course(store, course_id):
    course=store.get('courses',course_id)
    lines=['# '+course['title'],'']
    for unit in store.units(course_id):
        lines += ['## '+unit['title'],'']
        lesson=store.lesson(unit['id'])
        for block in (lesson or {}).get('blocks',[]):
            body=block.get('body','')
            if block.get('type')=='code': body='````\n'+body+'\n````'
            lines += ['### '+block.get('title',''),body,'']
        notes=[e for e in store.events(course_id, limit=None) if e['unit_id']==unit['id']]
        for note in notes:
            lines += ['> 学习记录：'+note['data'].get('text',''),'']
    return '\n'.join(lines)


def backup(store, directory):
    directory.mkdir(parents=True,exist_ok=True)
    path=directory/f'study-{time.time_ns()}.sqlite3'
    with store.connection() as source, sqlite3.connect(path) as target:
        source.backup(target)
    return path.name


def delete_course(store, course_id):
    course=store.get('courses',course_id)
    document=store.get('documents',course['document_id'])
    safety=backup(store,store.path.parent/'backups')
    with store.connection() as db:
        active=db.execute("SELECT COUNT(*) FROM jobs WHERE json_extract(payload,'$.course_id')=? AND status IN ('running','queued')",(course_id,)).fetchone()[0]
        if active: raise AppError('请先停止课程中的生成任务再删除','TASK_RUNNING',409)
        db.execute('DELETE FROM reviews WHERE event_id IN (SELECT id FROM events WHERE course_id=?)',(course_id,))
        for table in ('lessons','lesson_versions','lesson_positions'):
            db.execute(f'DELETE FROM {table} WHERE unit_id IN (SELECT id FROM units WHERE course_id=?)',(course_id,))
        jobs=[r[0] for r in db.execute("SELECT id FROM jobs WHERE json_extract(payload,'$.course_id')=?",(course_id,))]
        tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for job in jobs:
            if 'http_usage' in tables: db.execute('DELETE FROM http_usage WHERE job_id=?',(job,))
            db.execute('DELETE FROM generation_drafts WHERE id=? OR substr(id,1,?)=?',(job,len(job)+1,job+':'))
            if 'model_runs' in tables: db.execute('DELETE FROM model_runs WHERE job_id=? OR substr(job_id,1,?)=?',(job,len(job)+1,job+':'))
            if 'agent_calls' in tables: db.execute('DELETE FROM agent_calls WHERE job_id=?',(job,))
            db.execute('DELETE FROM jobs WHERE id=?',(job,))
        for table in ('units','progress','events','turns','rewards'):
            db.execute(f'DELETE FROM {table} WHERE course_id=?',(course_id,))
        db.execute('DELETE FROM courses WHERE id=?',(course_id,))
        shared=db.execute("SELECT COUNT(*) FROM courses WHERE json_extract(data,'$.document_id')=?",(course['document_id'],)).fetchone()[0]
        if not shared:
            db.execute('DELETE FROM chunks WHERE document_id=?',(course['document_id'],))
            db.execute('DELETE FROM documents WHERE id=?',(course['document_id'],))
    # Retain source files for database-backup recovery; move only orphaned files to local trash.
    # The record in the safety backup still points to the original path, so keep the original
    # until an explicit backup-aware garbage collection is available.
    return {'deleted':True,'previous_backup':safety,'source_retained_for_backup':bool(document.get('path'))}


def restore(store, directory, filename):
    # Only restore known local backups; never accept arbitrary filesystem paths.
    if Path(filename).name != filename or not filename.startswith('study-') or not filename.endswith('.sqlite3'):
        raise AppError('无效的备份名称')
    path=directory/filename
    if not path.is_file(): raise AppError('备份不存在','NOT_FOUND',404)
    with store.connection() as db:
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('running','queued') LIMIT 1").fetchone():
            raise AppError('请先停止所有生成任务再恢复','TASK_RUNNING',409)
    try:
        with sqlite3.connect(f'file:{path}?mode=ro',uri=True) as source:
            if source.execute('PRAGMA integrity_check').fetchone()[0]!='ok':
                raise AppError('备份完整性检查失败')
            tables={r[0] for r in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {'documents','courses','units','lessons','progress','jobs'}.issubset(tables):
                raise AppError('备份不是循知学习数据库')
            safety=backup(store,directory)
            with store.connection() as target: source.backup(target)
        store.interrupt_running()
        return {'restored':filename,'previous_backup':safety}
    except sqlite3.DatabaseError as exc:
        raise AppError('无法恢复此备份，数据库格式无效') from exc
