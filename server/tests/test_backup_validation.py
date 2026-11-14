import sqlite3
import pytest
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.data_management import backup, restore
from server.app.domain import AppError
from server.app.usage import UsageLedger


def test_old_backup_restores_usage_tables_without_losing_learning(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    name=backup(store,tmp_path/'backups')
    UsageLedger(store)
    restore(store,tmp_path/'backups',name)
    assert UsageLedger(store).report()['requests']==[]
    assert store.get('courses','course_demo')
    with store.connection() as db:
        assert db.execute("SELECT name FROM sqlite_master WHERE name='http_usage'").fetchone()


@pytest.mark.parametrize('mutation',[
    'CREATE TRIGGER wipe AFTER INSERT ON events BEGIN DELETE FROM courses; END',
    'ALTER TABLE progress ADD COLUMN unexpected TEXT',
    'CREATE VIEW hidden AS SELECT * FROM courses',
])
def test_invalid_restore_preserves_current_database(tmp_path,mutation):
    store=Store(tmp_path);seed_demo(store)
    name=backup(store,tmp_path/'backups')
    with sqlite3.connect(tmp_path/'backups'/name) as db:db.execute(mutation)
    with pytest.raises(AppError):restore(store,tmp_path/'backups',name)
    assert store.get('courses','course_demo')
    with store.connection() as db:
        assert not db.execute("SELECT name FROM sqlite_master WHERE type IN ('trigger','view')").fetchall()
