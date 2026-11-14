"""Check restore candidates and upgrade a disposable copy before publication."""
import sqlite3
import tempfile
from pathlib import Path
from .domain import AppError


def prepare_database(path):
    from .store import Store
    from .usage import UsageLedger
    with tempfile.TemporaryDirectory() as folder:
        reference = Store(Path(folder))
        UsageLedger(reference)
        with reference.connection() as db:
            db.execute('CREATE TABLE model_runs(job_id TEXT PRIMARY KEY, config TEXT NOT NULL)')
            db.execute('CREATE TABLE agent_calls(id INTEGER PRIMARY KEY,job_id TEXT,role TEXT,model TEXT,status TEXT,duration_ms INTEGER,metrics TEXT)')
            expected = {r[0]: list(db.execute(f'PRAGMA table_info("{r[0]}")'))
                        for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        with sqlite3.connect(path) as db:
            db.execute('PRAGMA trusted_schema=OFF')
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise AppError('备份数据库完整性检查失败')
            objects = db.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").fetchall()
            tables = {name for kind,name,_ in objects if kind == 'table'}
            if not {'documents','courses','units','lessons','progress','jobs'}.issubset(tables):
                raise AppError('备份数据库缺少必要数据表')
            for kind,name,sql in objects:
                if kind in {'trigger','view'} or (kind == 'table' and (name not in expected or 'VIRTUAL TABLE' in (sql or '').upper())):
                    raise AppError('备份包含不支持的数据库结构')
                if kind == 'table':
                    actual = list(db.execute(f'PRAGMA table_info("{name}")'))
                    # Column order matters for existing positional INSERT statements.
                    if [tuple(r)[1:] for r in actual] != [tuple(r)[1:] for r in expected[name]]:
                        raise AppError('备份数据库版本不兼容，请使用对应版本导出资料包')
    # Only a staging copy is mutated. Add optional tables introduced since the backup.
    staged = Store(path.parent)
    UsageLedger(staged)
    staged.interrupt_running()
    with staged.connection() as db:
        db.execute("UPDATE http_usage SET status='interrupted' WHERE status='running'")
        if 'agent_calls' in tables:
            db.execute("UPDATE agent_calls SET status='interrupted' WHERE status='running'")
