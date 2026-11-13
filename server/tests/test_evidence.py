from server.app.store import Store
from server.app.demo import seed_demo
from server.app.learning_evidence import concept_evidence


def test_evidence_never_counts_xp_or_reading_as_mastery(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    lesson=store.lesson('demo_unit_1')
    lesson['knowledge_plan']=[{'concept':'test','goal':'test','source_ids':['demo_source_1'],'essential':True}]
    store.save_lesson('demo_unit_1',lesson)
    store.add_event('course_demo','demo_unit_1','understood',{'block_index':0},'understood-evidence')
    result=concept_evidence(store,'course_demo')
    assert result[0]['status']=='尚无练习证据'
    store.add_event('course_demo','demo_unit_1','practice',{'block_index':0,'correct':True,'used_hint':True},'hint-evidence')
    assert concept_evidence(store,'course_demo')[0]['status']=='练习中'


def test_old_evidence_survives_recent_event_window(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    lesson=store.lesson('demo_unit_1')
    lesson['knowledge_plan']=[{'concept':'test','goal':'test','source_ids':['demo_source_1'],'essential':True}]
    store.save_lesson('demo_unit_1',lesson)
    store.add_event('course_demo','demo_unit_1','practice',{'block_index':0,'correct':True,'used_hint':False},'old-practice')
    for n in range(105):
        store.add_event('course_demo','demo_unit_2','note',{'text':str(n)},f'note-{n}')
    assert concept_evidence(store,'course_demo')[0]['status']=='有独立答对记录'
