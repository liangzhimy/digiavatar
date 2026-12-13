#!/usr/bin/env python3
"""Check costume QA record consistency, not visual quality or approval authenticity."""
import json,sys
from pathlib import Path
TASKS={'display','edit_display','reverse','character_apply'}
BASE={'story_period','construction','body_fit','material_color','design_fit','scope','composition'}
EDIT={'edit_display','reverse','character_apply'}
GROUPS={'structure','color','material','shoes','accessories','state','view','body','face','traits','hair','makeup','costume'}
GARMENT_GROUPS={'structure','color','material','shoes','accessories','state','view','body'}
def string(v): return isinstance(v,str) and bool(v.strip())
def validate(record):
    errors=[]
    def require(ok,msg):
        if not ok: errors.append(msg)
    if not isinstance(record,dict): return ['record must be object']
    d=record; task=d.get('task'); state=d.get('state'); locked=state=='LOCKED'; review=state in {'REVIEWED','LOCKED'}
    if task not in TASKS: return ['invalid task']
    if state not in {'DRAFT','CANDIDATE','REVIEWED','LOCKED'}: return ['invalid state']
    for key in ['has_result','image_reviewed','has_traits']:
        require(type(d.get(key)) is bool,key+' must be boolean')
    if d.get('has_result') is True: require(string(d.get('result_ref')),'result ref missing')
    if d.get('image_reviewed') is True: require(d.get('has_result') is True,'cannot review without result')
    if review:
        for k in ('record_id','project_id','character_id','stage_id','asset_id','version','result_ref'): require(string(d.get(k)),k+' missing')
        require(d.get('has_result') is True and d.get('image_reviewed') is True,'actual result review required')
    required=set(BASE)
    if task!='character_apply':
        required.add('display'); spec=d.get('display_spec')
        if not isinstance(spec,dict): return errors+['display_spec missing']
        require(string(spec.get('aspect_ratio')) and type(spec.get('headless')) is bool and type(spec.get('shoes')) is bool,'invalid display spec')
        if spec.get('aspect_ratio')!='3:4' or spec.get('headless') is not True or spec.get('shoes') is not True: require(string(spec.get('override_evidence')),'nondefault display requires documented instruction')
    if task in EDIT: required.add('source_match')
    if task=='reverse':
        required.add('back_structure'); require(d.get('view')=='back','reverse requires back view')
    if task=='character_apply': required.add('character_qa')
    a=d.get('allowed_changes'); f=d.get('frozen_groups')
    if not isinstance(a,list) or not isinstance(f,list) or not all(isinstance(v,str) for v in a+f): return errors+['invalid change lists']
    a,f=set(a),set(f)
    require(a|f<=GROUPS,'unknown change group'); require(not a&f,'frozen/allowed overlap')
    if task in EDIT and review:
        require(bool(a),'edit missing scope')
        if task in {'edit_display','reverse'}:
            require(a<=GARMENT_GROUPS-{'body'},'display edit cannot alter body or identity')
            require(GARMENT_GROUPS-a<=f,'unmodified garment groups not frozen')
            if task=='reverse': require('view' in a,'reverse requires view change')
        else:
            require('costume' in a and a<={'costume','hair','makeup','view','accessories'},'character apply must be limited to LOOK/view')
            require({'face','body','traits'}<=f,'character identity groups must be frozen')
            require({'hair','makeup'}-a<=f,'unauthorized hair/makeup not frozen')
    checks=d.get('checks'); extras=d.get('additional_hard_checks')
    if not isinstance(checks,dict) or not isinstance(extras,dict): return errors+['invalid checks objects']
    require(not set(checks)&set(extras),'extra check shadows standard check')
    if review: require(required<=set(checks),'missing required checks: '+','.join(sorted(required-set(checks))))
    for k,v in list(checks.items())+list(extras.items()):
        if not isinstance(v,dict): errors.append(k+' invalid check'); continue
        require(v.get('status') in {'PASS','FAIL','UNKNOWN'},k+' invalid status')
        if review: require(string(v.get('evidence')),k+' missing review evidence')
        if locked: require(v.get('status')=='PASS',k+' not PASS')
    masters=d.get('masters'); refs=d.get('references')
    if not isinstance(masters,dict) or not isinstance(refs,list) or not all(isinstance(x,dict) for x in refs): return errors+['invalid source records']
    if locked:
        required_roles={'G'} if task in EDIT else set()
        if task=='character_apply': required_roles|={'FACE','BODY'}; required_roles|={'TRAITS'} if d.get('has_traits') is True else set()
        for role in required_roles:
            m=masters.get(role)
            if not isinstance(m,dict): errors.append(role+' master missing'); continue
            require(m.get('approved') is True and all(string(m.get(k)) for k in ['ref','version','evidence']),role+' approved master evidence missing')
            require(any(x.get('role')==role and x.get('ref')==m.get('ref') and x.get('version')==m.get('version') and x.get('read') is True and x.get('used') is True for x in refs),role+' master not read and passed to generation')
        for ref in refs:
            if ref.get('required') is True or ref.get('used') is True: require(all(string(ref.get(k)) for k in ('role','ref','version')) and ref.get('read') is True and ref.get('used') is True,'required/used reference incomplete')
        if task=='character_apply':
            cq=d.get('character_qa'); require(isinstance(cq,dict) and cq.get('passed') is True and cq.get('result_ref')==d.get('result_ref') and string(cq.get('evidence')),'same-result character QA required')
        ap=d.get('approval'); require(isinstance(ap,dict) and ap.get('approved') is True and string(ap.get('evidence')) and all(ap.get(k)==d.get(k) for k in ('asset_id','version','result_ref')),'approval must match current asset/version/result')
    return errors
if __name__=='__main__':
    if len(sys.argv)!=2: raise SystemExit('usage: check_record.py qa.json')
    try: errors=validate(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')))
    except (OSError,ValueError,TypeError) as exc: raise SystemExit('FAIL: '+str(exc))
    if errors: raise SystemExit('FAIL:\n'+'\n'.join(errors))
    print('PASS: record structure/state only; no visual verification')
