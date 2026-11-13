from scripts.evaluate_lessons import evaluate

def test_evaluation_does_not_confuse_sources_with_teaching():
    sample={'sources':[{'id':'s','text':'necessary condition'}],'lesson':{'blocks':[{'type':'source','body':'necessary condition','source_ids':['s']},{'type':'text','body':'summary','source_ids':['made-up']} ]},'required_phrases':['necessary condition']}
    result=evaluate(sample)
    assert result['missing_required_phrases']==['necessary condition']
    assert result['invalid_reference_blocks']==[0]
    assert not result['structural_pass']
