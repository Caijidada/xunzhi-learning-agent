"""Local API delivery smoke test using an isolated temporary store, no paid calls."""
from fastapi.testclient import TestClient
from server.app.main import create_app
from server.app.config import Settings


def test_settings_evidence_backup_and_diagnostics_roundtrip(tmp_path):
    with TestClient(create_app(Settings(tmp_path))) as client:
        config={'model':'test-model','base_url':'https://example.com/v1','api_key':'never-return-this'}
        saved=client.put('/api/model-settings/tutor',json=config)
        assert saved.status_code==200
        assert 'never-return-this' not in saved.text
        assert client.get('/api/model-settings').json()['tutor']['has_key']
        preferences=client.put('/api/courses/course_demo/preferences',json={'goal':'理解工具调用','prior_knowledge':'Python'})
        assert preferences.status_code==200
        assert client.get('/api/courses/course_demo/evidence').json()=={'concepts':[]}
        backup=client.post('/api/data/backup').json()['filename']
        assert backup in client.get('/api/data/backups').json()['backups']
        archive=client.post('/api/data/archive')
        assert archive.status_code==200 and archive.content[:2]==b'PK'
        result=client.post('/api/data/archive/import',files={'file':('learning.zip',archive.content,'application/zip')})
        assert result.status_code==200
        assert client.get('/api/courses/course_demo').json()['preferences']['goal']=='理解工具调用'
        assert client.get('/api/model-settings').json()['tutor']['has_key']
        report=client.get('/api/diagnostics')
        assert report.json()['database_ok']
        assert 'never-return-this' not in report.text
