from scripts.evaluate_lessons import evaluate

def test_evaluation_does_not_confuse_sources_with_teaching():
    sample={'sources':[{'id':'s','text':'necessary condition'}],'lesson':{'blocks':[{'type':'source','body':'necessary condition','source_ids':['s']},{'type':'text','body':'summary','source_ids':['made-up']} ]},'required_phrases':['necessary condition']}
    result=evaluate(sample)
    assert result['missing_required_phrases']==['necessary condition']
    assert result['invalid_reference_blocks']==[0]
    assert not result['structural_pass']


def test_fixed_cases_have_traceable_inputs_and_manual_criteria():
    import json
    from pathlib import Path
    cases=json.loads((Path(__file__).parent/'fixtures/teaching_cases.json').read_text())
    assert len({c['id'] for c in cases})==len(cases)
    for case in cases:
        assert case['sources'] and case['human_checks']
        lesson={'blocks':[{'type':'text','body':'irrelevant','source_ids':['invented']}]}
        assert not evaluate({**case,'lesson':lesson})['structural_pass']
