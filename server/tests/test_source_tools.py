import pytest
from server.app.source_tools import SourceTools,SourceRequest
from server.app.store import Store
from server.app.demo import seed_demo
from server.app.domain import AppError


def test_source_tools_cannot_read_other_document(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    tools=SourceTools(store,'different-document')
    with pytest.raises(AppError):tools.execute(SourceRequest(action='read',source_id='demo_source_1'))
    assert tools.execute(SourceRequest(action='finish'))==[]
