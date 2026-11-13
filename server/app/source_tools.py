"""Read-only, course-scoped tools for bounded evidence lookup."""
from pydantic import BaseModel, Field
from typing import Literal
from .materials import retrieve
from .domain import AppError

class SourceRequest(BaseModel):
    action: Literal['read','search','finish']
    source_id: str = ''
    query: str = Field(default='',max_length=500)

class SourceTools:
    def __init__(self, store, document_id):
        self.store,self.document_id=store,document_id

    def execute(self, request):
        if request.action=='read':
            return [self.store.chunk(request.source_id,self.document_id)]
        if request.action=='search':
            if not request.query.strip():raise AppError('检索问题不能为空')
            return retrieve(self.store.chunks(self.document_id),request.query,limit=3)
        return []
