"""Offline structural evaluation for exported JSON fixtures; no model judge score inflation.
Usage: python scripts/evaluate_lessons.py fixture.json
Fixture: {sources:[{id,text}], lesson:{blocks:[...]}, required_phrases:[...]}
"""
import json
import sys
from pathlib import Path


def evaluate(sample):
    sources={s['id']:s['text'] for s in sample['sources']}
    blocks=sample['lesson']['blocks']
    teaching=[b for b in blocks if b['type']!='source']
    text='\n'.join(b.get('body','') for b in teaching)
    missing=[p for p in sample.get('required_phrases',[]) if p not in text]
    bad=[i for i,b in enumerate(teaching) if not b.get('source_ids') or not set(b['source_ids']).issubset(sources)]
    return {'missing_required_phrases':missing,'invalid_reference_blocks':bad,
            'structural_pass':not missing and not bad,
            'semantic_correctness':'requires human review','learning_effect':'not measured'}

if __name__=='__main__':
    result=evaluate(json.loads(Path(sys.argv[1]).read_text()))
    print(json.dumps(result,ensure_ascii=False,indent=2))
    sys.exit(0 if result['structural_pass'] else 1)
