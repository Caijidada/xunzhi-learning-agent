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
