"""Bounded generation across all source batches, with resumable checkpoints."""
from .domain import Lesson, AppError
from .teaching_workflow import role_call, KnowledgePlan, Audit, investigate_sources
from .pedagogy import LESSON_TASK, DISPLAY_CAPABILITIES

AUDIT_TASK = (
    '核对讲义与原文和本批 knowledge_plan。检查遗漏的重要概念、条件、代码以及无依据的主张。'
    '逐项检查 goal，仅将讲义确实解释的目标原样抄录其 concept 到 covered_concepts，不能改名或只列章节名。'
    '快速模式已筛选必要目标。所有给定目标均已覆盖且无其他问题时，passed=true 且 issues 为空。'
    '否则 passed=false，在 issues 中列出具体可修复问题。'
)


async def build_lesson(service, job_id, course, unit, depth):
    ids=set(unit['source_ids'])
    sources=[c for c in service.store.chunks(course['document_id']) if c['id'] in ids]
    if not sources:
        raise AppError('本节没有可用原文','SOURCE_UNAVAILABLE')
    selected=sources
    draft=service.store.generation(job_id) or {'blocks':[], 'next':0, 'metrics':[]}
    import hashlib, json
    source_version=hashlib.sha256(json.dumps(sources,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    if draft.get('source_version',source_version)!=source_version:
        raise AppError('本节原文已更新，请重新生成，不能混用旧草稿','SOURCE_VERSION_CHANGED',409)
    preferences=draft.setdefault('learner_preferences',course.get('preferences',{}))
    draft['source_version']=source_version
    service.store.save_generation(job_id,draft)
    if service.settings.configured:
        from .model_routing import freeze
        for role in ('planner','lesson','reviewer'):
            freeze(service.store,job_id+':'+role,service._settings,role)
        # Scan the entire unit in bounded source batches before authoring.
        objectives = []
        for offset in range(0,len(sources),6):
            plan,_ = await role_call(service,job_id,'planner',
                '从原文提取可检验的知识目标，标注来源。覆盖重要定义、限制、反例和代码。出版信息不作为知识目标。essential 表示快速学习也应解释的要点。',
                {'unit':unit['title'],'learner_preferences':preferences,'sources':sources[offset:offset+6]},KnowledgePlan,'正在规划本节知识目标')
            objectives.extend(plan['objectives'])
        draft['objectives']=objectives
        batches=[selected[i:i+4] for i in range(0,len(selected),4)]
        for i in range(draft['next'],len(batches)):
            batch=batches[i]
            service.store.update_job(job_id,'running',f'正在准备第 {i+1}/{len(batches)} 部分，已保存内容可继续恢复')
            instruction=LESSON_TASK+(' 完整学习：逐个解释本批原文的重要定义、条件、限制、反例及代码，不能只做摘要。有代码必须保留关键代码并解释，可用 code_trace 标注执行顺序；不得伪称执行过。这里只是本节的一部分，不要每批重复引言和结尾。' if depth=='full' else ' 快速学习：只讲 knowledge_plan 中必要目标，最多三个教学块；简明保留关键条件和必要代码，明确省略非重点的范围，不逐段复述。')
            try:
                context={'learner_preferences':preferences,'unit':unit['title'],'part':i+1,'parts':len(batches),'sources':batch,'knowledge_plan':[o for o in objectives if (depth=='full' or o['essential']) and set(o['source_ids']) & {c['id'] for c in batch}], 'depth':depth, 'previous_topics':[b.get('title','') for b in draft['blocks'][-10:]],'display_capabilities':DISPLAY_CAPABILITIES}
                lesson,metrics=await role_call(service,job_id,'lesson',instruction,context,Lesson,f'讲授：第 {i+1}/{len(batches)} 部分')
                audit_context={**context,'depth':depth,'lesson':lesson}
                audit,_=await role_call(service,job_id,'reviewer',AUDIT_TASK,audit_context,Audit,'正在审校知识覆盖与引用')
                if not audit['passed'] or audit['issues']:
                    verified=await investigate_sources(service,job_id,course,unit,batch)
                    context={**context,'sources':verified}
                    lesson,metrics=await role_call(service,job_id,'lesson',instruction+' 根据审校问题修正讲义。', {**context,'previous_lesson':lesson,'issues':audit['issues']},Lesson,'正在修正讲义')
                    audit,_=await role_call(service,job_id,'reviewer','复核修正后的讲义。'+AUDIT_TASK,{**context,'lesson':lesson},Audit,'正在复核讲义')
                    if not audit['passed'] or audit['issues']:
                        raise AppError('讲义审校仍发现问题，草稿已保留，可重试或调整模型', 'QUALITY_REVIEW_FAILED',502)
                draft.setdefault('audits',[]).append(audit)
            except AppError as exc:
                if exc.code == 'OUTPUT_INVALID':
                    raise AppError(f"第 {i+1}/{len(batches)} 批：{exc.message}。重试会从本批继续。", exc.code, exc.status) from exc
                raise
            draft['blocks'].extend(lesson['blocks']);draft['metrics'].append(metrics)
            draft['summary']=draft.get('summary',lesson['summary']);draft['next']=i+1
            service.store.save_generation(job_id,draft)
        blocks=draft['blocks']
    else:
        blocks=[]
    # Preserve every supplied character independently of what the model chooses to summarize.
    originals=[{'type':'source','title':f"原文对照 · 文件第 {c['page']+1} 页",'body':c['text'],'source_ids':[c['id']]} for c in selected]
    return {'title':unit['title'],'summary':draft.get('summary','逐段阅读材料原文；配置模型后可以加入讲解。'),
            'blocks':blocks+originals,'status':'ready','mode':'ai' if service.settings.configured else 'extractive',
            'knowledge_plan':draft.get('objectives',[]),'audits':draft.get('audits',[]),
            'depth':depth,'coverage':{'included':len(selected),'total':len(sources)},'metrics':{'batches':draft['metrics']}}
