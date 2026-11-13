import asyncio,json
import httpx
from pydantic import BaseModel
from server.app.config import Settings
from server.app.provider import ModelGateway

class Probe(BaseModel):
    ok: bool

def test_anthropic_native_request_and_usage(tmp_path):
    def handle(request):
        assert str(request.url)=='https://api.anthropic.com/v1/messages'
        assert request.headers['x-api-key']=='test'
        payload=json.loads(request.content)
        assert 'system' in payload and payload['messages'][0]['role']=='user'
        assert 'response_format' not in payload
        return httpx.Response(200,json={'content':[{'type':'text','text':'{"ok":true}'}],'stop_reason':'end_turn','usage':{'input_tokens':10,'output_tokens':5}})
    gateway=ModelGateway(Settings(tmp_path,'test','https://api.anthropic.com','custom',protocol='anthropic'),httpx.MockTransport(handle))
    value,metrics=asyncio.run(gateway.generate('test',{},Probe))
    assert value['ok'] and metrics['usage']['total_tokens']==15
