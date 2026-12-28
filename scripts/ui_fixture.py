"""Disposable browser acceptance environment; model output is explicitly synthetic."""
import asyncio
from pathlib import Path
import sys
import tempfile
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import uvicorn
from server.app.main import create_app
from server.app.config import Settings

class FixtureGateway:
    async def generate(self,instruction,context,schema):
        await asyncio.sleep(.3)
        ids=[s['id'] for s in context.get('sources',[])][:1]
        if schema.__name__ == 'SearchTerms':
            return {'terms': ['borrowBook', 'borrow', 'book'], 'anchors': []}, {}
        if schema.__name__ == 'ResearchDecision':
            if context['round'] == 1:
                return {'action': 'search', 'query': 'allocateCopy', 'blocks': []}, {}
            sources = {s['path']: s['id'] for s in context['sources']}
            return {'action': 'answer', 'blocks': [
                {'title': '借书方法的调用方', 'body': 'checkout 调用 borrowBook。', 'source_ids': [sources['web/api.ts']]},
                {'title': '后端接收请求', 'body': '服务端注册了 /allocateCopy 的 POST 路由。', 'source_ids': [sources['server/main.py']]},
            ]}, {}
        if schema.__name__ == 'SupportAudit':
            sources = {s['id']: s['text'] for s in context['sources']}
            claims = []
            for index, block in enumerate(context['blocks']):
                ref = block['source_ids'][0]
                quote = next(q for q in ('return borrowBook()', '@app.post("/allocateCopy")') if q in sources[ref])
                claims.append({'index': index, 'verdict': 'supported', 'source_id': ref, 'quote': quote})
            return {'claims': claims}, {}
        if schema.__name__ in {'InterviewQuestion', 'InterviewAssessment'}:
            refs = [context.get('focus_id') or ids[0]]
            if schema.__name__ == 'InterviewQuestion':
                return {'question': '【模拟面试】选中代码会在什么条件下提前返回？', 'source_ids': refs}, {}
            return {'accuracy': 40, 'evidence': 20, 'reasoning': 15, 'feedback': '这是隔离测试的合成点评，请对照源码确认分支。',
                    'points': ['检查输入值', '核对提前返回的位置'],
                    'follow_up': '【模拟追问】如何用测试覆盖两个不同的分支？', 'source_ids': refs}, {}
        if schema.__name__ == 'ProjectAnswer':
            # Use the actual submitted source IDs so the browser exercises citation navigation.
            cited = [context.get('focus_id') or ids[0]]
            if len(context['sources']) > 1:
                cited.append(context['sources'][-1]['id'])
            return {'blocks': [{'title': '项目导读' if context['mode']=='overview' else '选区讲解',
                                'body': '这是隔离测试的合成回答，用于核对文件和行号。',
                                'source_ids': list(dict.fromkeys(cited))}]}, {}
        if schema.__name__=='KnowledgePlan':return {'objectives':[{'concept':'工具调用','goal':'区分意图与执行','source_ids':ids,'essential':True}]},{}
        if schema.__name__=='Audit':return {'passed':True,'issues':[],'covered_concepts':['工具调用']},{}
        if schema.__name__=='SourceRequest':return {'action':'finish'},{}
        block={'type':'text','title':'界面验收用合成讲义','body':'这是固定测试内容，不代表模型生成质量。模型提出意图后，需要工具执行才会改变环境。','source_ids':ids}
        if schema.__name__=='Lesson':return {'title':'界面验收','summary':'隔离测试：不改动真实学习数据','blocks':[block,{'type':'quiz','title':'验收练习','body':'什么会改变环境？','source_ids':ids,'options':['只有模型意图','工具实际执行'],'answer':1,'explanation':'执行才改变环境'}]},{}
        if schema.__name__=='TutorResponse':return {'action':'answer','reason':'隔离界面验收','teaching':{'goal':'核对选区','approach':'直接说明','success_signal':'用户能区分意图与执行'},'blocks':[block]},{}
        raise ValueError('Unsupported fixture schema')

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        fixture = create_app(Settings(Path(folder),api_key='synthetic-test-only'),FixtureGateway())

        @fixture.middleware("http")
        async def identify_fixture(request, call_next):
            response = await call_next(request)
            response.headers["X-Xunzhi-Fixture"] = "synthetic"
            return response

        uvicorn.run(fixture,host='127.0.0.1',port=8012)
