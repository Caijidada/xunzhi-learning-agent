"""Allowlisted support data: no paths, content, prompts, or credentials."""
import platform
import sqlite3


def diagnostic_report(store):
    with store.connection() as db:
        integrity=db.execute('PRAGMA quick_check').fetchone()[0]
        jobs={r[0]:r[1] for r in db.execute('SELECT status,COUNT(*) FROM jobs GROUP BY status')}
        counts={name:db.execute(f'SELECT COUNT(*) FROM {name}').fetchone()[0] for name in ('courses','documents','units','lessons')}
    return {'format_version':1,'python':platform.python_version(),'system':platform.system(),'sqlite':sqlite3.sqlite_version,'database_ok':integrity=='ok','job_counts':jobs,'record_counts':counts}
