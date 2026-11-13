from server.app.store import Store
from server.app.demo import seed_demo
from server.app.course_preferences import CoursePreferences,save_preferences


def test_preferences_preserve_existing_lesson_and_progress(tmp_path):
    store=Store(tmp_path);seed_demo(store)
    lesson=store.lesson('demo_unit_1');progress=store.progress('course_demo')
    save_preferences(store,'course_demo',CoursePreferences(goal='能独立解释工具调用',prior_knowledge='Java'))
    assert store.get('courses','course_demo')['preferences']['prior_knowledge']=='Java'
    assert store.lesson('demo_unit_1')==lesson
    assert store.progress('course_demo')==progress
