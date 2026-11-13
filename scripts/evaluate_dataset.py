"""Evaluate saved lesson outputs against fixed cases, without making paid model calls.
python scripts/evaluate_dataset.py --outputs results.json
results.json maps case IDs to lesson JSON. Manual checks remain explicitly unscored.
"""
import argparse
import json
from pathlib import Path
from evaluate_lessons import evaluate

parser=argparse.ArgumentParser()
parser.add_argument('--outputs',required=True)
parser.add_argument('--cases',default=str(Path(__file__).resolve().parents[1]/'server/tests/fixtures/teaching_cases.json'))
args=parser.parse_args()
cases=json.loads(Path(args.cases).read_text());outputs=json.loads(Path(args.outputs).read_text())
results=[]
for case in cases:
    if case['id'] not in outputs:
        results.append({'id':case['id'],'status':'missing_output'});continue
    results.append({'id':case['id'],**evaluate({**case,'lesson':outputs[case['id']]}),'manual_review':case['human_checks']})
print(json.dumps({'results':results,'note':'字面覆盖检查，不等同于语义正确或学习效果'},ensure_ascii=False,indent=2))
raise SystemExit(0 if all(r.get('structural_pass') for r in results) else 1)
