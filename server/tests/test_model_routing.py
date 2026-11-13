import json
from dataclasses import replace
from server.app.config import Settings
from server.app.store import Store
from server.app.model_routing import freeze, role_settings


def test_roles_inherit_and_override(monkeypatch, tmp_path):
    settings = Settings(tmp_path, 'default-secret', model='default')
    monkeypatch.setenv('LLM_PLANNER_MODEL', 'planner')
    monkeypatch.setenv('LLM_PLANNER_API_KEY', 'planner-secret')
    assert role_settings(settings, 'planner').model == 'planner'
    assert role_settings(settings, 'planner').api_key == 'planner-secret'
    assert role_settings(settings, 'tutor') == settings


def test_resume_preserves_model_without_persisting_secret(monkeypatch, tmp_path):
    settings = Settings(tmp_path, 'default-secret', model='original')
    store = Store(tmp_path)
    monkeypatch.setenv('LLM_LESSON_MODEL', 'lesson-original')
    first = freeze(store, 'job1', settings, 'prepare')
    monkeypatch.setenv('LLM_LESSON_MODEL', 'lesson-new')
    resumed = freeze(store, 'job1', replace(settings, model='changed'), 'prepare')
    assert resumed.model == first.model == 'lesson-original'
    assert freeze(store, 'job2', settings, 'prepare').model == 'lesson-new'
    with store.connection() as db:
        raw = db.execute('SELECT config FROM model_runs WHERE job_id=?', ('job1',)).fetchone()[0]
    assert 'default-secret' not in raw
    assert json.loads(raw)['credential'] == 'LLM_API_KEY'


def test_local_settings_mask_keys_and_require_new_destination_key(tmp_path):
    import pytest
    from server.app.model_settings import ModelSettings, ModelConfig
    from server.app.domain import AppError
    registry = ModelSettings(Settings(tmp_path, 'original'))
    result = registry.save('lesson', ModelConfig(model='custom', base_url='https://example.com/v1', api_key='private-key'))
    assert 'private-key' not in json.dumps(result)
    assert registry.path.stat().st_mode & 0o777 == 0o600
    registry.save('lesson', ModelConfig(model='new-model', base_url='https://example.com/v1'))
    assert registry.resolve('lesson').api_key == 'private-key'
    with pytest.raises(AppError):
        registry.save('lesson', ModelConfig(model='new-model', base_url='https://other.example/v1'))


def test_data_export_backup_and_delete(tmp_path):
    from server.app.demo import seed_demo
    from server.app.data_management import export_course, backup, delete_course
    import sqlite3
    store=Store(tmp_path);seed_demo(store)
    assert '# ' in export_course(store,'course_demo')
    name=backup(store,tmp_path/'backups')
    with sqlite3.connect(tmp_path/'backups'/name) as db:
        assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
    delete_course(store,'course_demo')
    assert store.all('courses')==[]


def test_restore_roundtrip_and_path_rejection(tmp_path):
    import pytest
    from server.app.demo import seed_demo
    from server.app.data_management import backup, restore, delete_course
    from server.app.domain import AppError
    store=Store(tmp_path);seed_demo(store)
    name=backup(store,tmp_path/'backups')
    delete_course(store,'course_demo')
    result=restore(store,tmp_path/'backups',name)
    assert store.get('courses','course_demo')
    assert result['previous_backup'] != name
    with pytest.raises(AppError): restore(store,tmp_path/'backups','../study-bad.sqlite3')


def test_blank_model_rejected(tmp_path):
    import pytest
    from server.app.model_settings import ModelSettings, ModelConfig
    from server.app.domain import AppError
    with pytest.raises(AppError):
        ModelSettings(Settings(tmp_path)).save('lesson',ModelConfig(model='   ',base_url='https://example.com',api_key='test'))


def test_concurrent_role_updates_do_not_lose_credentials(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from server.app.model_settings import ModelSettings,ModelConfig
    registry=ModelSettings(Settings(tmp_path))
    def save(role):registry.save(role,ModelConfig(model=role,base_url='https://example.com',api_key=role+'-secret'))
    roles=['planner','lesson','tutor','reviewer']
    with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(save,roles))
    assert all(registry.resolve(role).model==role for role in roles)
    assert not list(tmp_path.glob('model-config-*.tmp'))
