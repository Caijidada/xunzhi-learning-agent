import json
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.diagnostics import diagnostic_report

def test_diagnostics_only_contains_allowlisted_metadata(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    result=diagnostic_report(store)
    assert result['database_ok']
    assert result['record_counts']['courses']==1
    assert str(tmp_path) not in json.dumps(result)
    assert '从零理解' not in json.dumps(result,ensure_ascii=False)
