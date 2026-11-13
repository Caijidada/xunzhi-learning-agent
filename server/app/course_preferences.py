"""User-owned learning intent, kept separate from generated curriculum."""
from pydantic import BaseModel, Field

class CoursePreferences(BaseModel):
    goal: str = Field(default='',max_length=1500)
    prior_knowledge: str = Field(default='',max_length=1500)
    preferred_style: str = Field(default='',max_length=500)


def save_preferences(store,course_id,preferences):
    course=store.get('courses',course_id)
    course['preferences']=preferences.model_dump()
    store.put('courses',course_id,course)
    return course['preferences']
