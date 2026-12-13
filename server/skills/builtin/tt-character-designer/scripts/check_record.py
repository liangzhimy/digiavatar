#!/usr/bin/env python3
"""Validate record structure and lock eligibility; never evaluate pixels or authenticity."""
import json,sys
from pathlib import Path
Q={f'Q{i:02}' for i in range(1,11)}
TASKS={'portrait','sheet','edit'}
GROUPS={'FACE','BODY','TRAITS','LOOK'}
def nonempty(x): return isinstance(x,str) and bool(x.strip())
def validate(d):
    errors=[]
    def need(ok,msg):
        if not ok: errors.append(msg)
    if not isinstance(d,dict): return ['record must be an object']
    task=d.get('task'); state=d.get('state')
    need(isinstance(task,str) and task in TASKS,'invalid task')
    need(isinstance(state,str) and state in {'DRAFT','GENERATED','REVIEWED','LOCKED'},'invalid state')
    for k in ('has_result','image_reviewed','standard_sheet','requires_reference','has_traits','body_visible'):
        need(type(d.get(k)) is bool,k+' must be boolean')
    for k in ('record_id','project_id','character_id','stage_id','asset_id','version'):
        need(nonempty(d.get(k)),k+' required')
    required={'Q01','Q03','Q04'}
    if task in ('portrait','sheet'): required.add('Q02')
    if task in ('sheet','edit'): required|={'Q05','Q08','Q10'}
    if task=='sheet' or d.get('body_visible') is True: required.add('Q06')
    if task=='sheet' or d.get('standard_sheet') is True: required.add('Q09')
    if d.get('has_traits') is True: required.add('Q07')
    if d.get('requires_reference') is True: required.add('Q10')
    if task=='sheet': need(d.get('standard_sheet') is True,'sheet must set standard_sheet')
    if d.get('standard_sheet') is True: need(d.get('body_visible') is True,'standard sheet requires visible body')
    frozen=d.get('frozen_groups',[]); changes=d.get('allowed_changes',[])
    if not isinstance(frozen,list) or any(not isinstance(v,str) or v not in GROUPS for v in frozen): errors.append('invalid frozen groups'); frozen=[]
    if not isinstance(changes,list) or any(not nonempty(v) for v in changes): errors.append('invalid allowed_changes'); changes=[]
    if task=='edit':
        need(bool(changes),'edit requires allowed_changes'); need('FACE' in frozen,'edit must freeze FACE; redesign as portrait')
        changed=set()
        for x in changes:
            group,sep,attribute=x.partition('.')
            need(group in GROUPS and bool(sep) and nonempty(attribute),'change must be GROUP.attribute')
            changed.add(group)
        need(not (changed & set(frozen)),'change conflicts with frozen group')
        need(GROUPS<=changed|set(frozen),'edit must specify all four groups as changed or frozen')
    masters=d.get('masters',{}); refs=d.get('references',[])
    if not isinstance(masters,dict): errors.append('invalid masters'); masters={}
    if not isinstance(refs,list) or any(not isinstance(r,dict) for r in refs): errors.append('invalid references'); refs=[]
    for r in refs:
        need(nonempty(r.get('file_ref')) and nonempty(r.get('role')),'reference id and role required')
        need(type(r.get('read')) is bool and type(r.get('passed')) is bool,'reference read/passed booleans required')
    if state in ('GENERATED','REVIEWED','LOCKED'):
        need(d.get('has_result') is True and nonempty(d.get('result_ref')),'generated/reviewed/locked requires actual result reference')
    if state in ('REVIEWED','LOCKED'): need(d.get('image_reviewed') is True,'actual visual review required')
    checks=d.get('checks',{}); extra=d.get('additional_hard_checks',{})
    if not isinstance(checks,dict): errors.append('invalid checks'); checks={}
    if not isinstance(extra,dict): errors.append('invalid additional_hard_checks'); extra={}
    need(not(set(checks)-Q),'unexpected QA id; use additional_hard_checks')
    need(not(set(extra)&Q),'additional checks may not replace base QA')
    for k,v in list(checks.items())+list(extra.items()):
        if not isinstance(v,dict): errors.append(k+': check must be object'); continue
        need(v.get('status') in ('PASS','FAIL','UNKNOWN','NA'),k+': invalid status')
        need(nonempty(v.get('evidence')),k+': evidence/reason required')
    if state=='LOCKED':
        # Every applicable hard item must pass; explicitly reported failures also block.
        for k in sorted(required|set(extra)):
            v=(extra if k in extra else checks).get(k,{})
            need(isinstance(v,dict) and v.get('status')=='PASS',k+': applicable hard item not PASS')
        for k,v in checks.items():
            if isinstance(v,dict): need(v.get('status') in ('PASS','NA'),k+': recorded unresolved/failed item')
        if task in ('sheet','edit') or d.get('requires_reference') is True:
            need(d.get('requires_reference') is True,'sheet/edit/reference task requires actual references')
            need(any(r.get('read') is True and r.get('passed') is True for r in refs),'no reference read and passed')
        groups=set(frozen)|({'FACE'} if task in ('sheet','edit') else set())
        for group in groups:
            m=masters.get(group)
            if group=='FACE' or m is not None:
                good=isinstance(m,dict) and all(nonempty(m.get(k)) for k in ('asset_id','version','file_ref','approval_ref'))
                need(good,group+': approved master identity/version/source/approval required')
                if good: need(any(r.get('file_ref')==m['file_ref'] and r.get('role')==group and r.get('read') is True and r.get('passed') is True for r in refs),group+': approved reference not read and passed')
        a=d.get('user_approval')
        need(isinstance(a,dict) and a.get('approved') is True and a.get('asset_id')==d.get('asset_id') and a.get('version')==d.get('version') and nonempty(a.get('evidence')),'explicit matching asset/version user approval required')
    return errors
if __name__=='__main__':
    if len(sys.argv)!=2: print('Usage: check_record.py record.json'); sys.exit(2)
    try: errors=validate(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')))
    except (OSError,ValueError,TypeError) as e: errors=[str(e)]
    for e in errors: print('FAIL:',e)
    if not errors: print('PASS: record logic only (not visual quality or approval authenticity)')
    sys.exit(bool(errors))
