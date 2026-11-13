"""Derive learning evidence from source-linked objectives, never from time or XP."""
import hashlib


def concept_evidence(store, course_id):
    store.get('courses',course_id)
    events=store.events(course_id, limit=None)
    result=[]
    for unit in store.units(course_id):
        lesson=store.lesson(unit['id']) or {}
        for objective in lesson.get('knowledge_plan',[]):
            source_ids=set(objective['source_ids'])
            block_indices={i for i,b in enumerate(lesson.get('blocks',[])) if source_ids.intersection(b.get('source_ids',[]))}
            matching=[e for e in events if e['unit_id']==unit['id'] and e['data'].get('lesson_revision',0)==lesson.get('revision',0) and e['data'].get('block_index') in block_indices]
            practice=[e for e in matching if e['kind']=='practice']
            latest=practice[0] if practice else None
            unresolved=any(e['kind']=='confused' and e.get('review_status')!='resolved' for e in matching)
            independent=bool(latest and latest['data'].get('correct') and not latest['data'].get('used_hint'))
            status='待复习' if unresolved or (latest and not latest['data'].get('correct')) else '有独立答对记录' if independent else '练习中' if practice else '尚无练习证据'
            identity=hashlib.sha256((unit['id']+objective['concept']+','.join(sorted(source_ids))).encode()).hexdigest()[:20]
            result.append({'id':identity,'unit_id':unit['id'],'unit_title':unit['title'],'concept':objective['concept'],'goal':objective['goal'],'source_ids':sorted(source_ids),'status':status,'evidence_ids':[e['id'] for e in matching],'block_index':min(block_indices) if block_indices else 0,'lesson_revision':lesson.get('revision',0)})
    return result
