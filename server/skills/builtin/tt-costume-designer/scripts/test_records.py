import copy,json,unittest
from pathlib import Path
from check_record import validate,BASE,GARMENT_GROUPS
TEMPLATE=Path(__file__).resolve().parents[1]/'templates/qa-record.json'
def good(task='display'):
    d=json.loads(TEMPLATE.read_text(encoding='utf-8')); d.update(record_id='r',project_id='p',character_id='c',stage_id='s',asset_id='a',version='1',task=task,state='LOCKED',has_result=True,result_ref='image-result',image_reviewed=True)
    checks=set(BASE)
    if task!='character_apply': checks.add('display')
    if task!='display':
        checks.add('source_match')
        d['allowed_changes']=['view'] if task=='reverse' else ['color']
        d['frozen_groups']=sorted(GARMENT_GROUPS-set(d['allowed_changes']))
        roles=['G']
        if task=='reverse': checks.add('back_structure'); d['view']='back'
        if task=='character_apply':
            checks.add('character_qa'); roles+=['FACE','BODY']; d['allowed_changes']=['costume']; d['frozen_groups']=['face','body','traits','hair','makeup']; d['character_qa']={'passed':True,'result_ref':'image-result','evidence':'synthetic character QA'}
        for role in roles: add_master(d,role)
    d['checks']={k:{'status':'PASS','evidence':'synthetic observed criterion'} for k in checks}
    d['approval']={'approved':True,'asset_id':'a','version':'1','result_ref':'image-result','evidence':'synthetic approval'}
    return d
def add_master(d,role):
    d['masters'][role]={'ref':role+'-master','version':'1','approved':True,'evidence':'synthetic master approval'}
    d['references'].append({'role':role,'ref':role+'-master','version':'1','required':True,'read':True,'used':True})
class Tests(unittest.TestCase):
    def ok(self,d): self.assertEqual(validate(d),[])
    def bad(self,d): self.assertTrue(validate(d))
    def test_template(self): self.ok(json.loads(TEMPLATE.read_text(encoding='utf-8')))
    def test_display(self): self.ok(good())
    def test_edit(self): self.ok(good('edit_display'))
    def test_reverse(self): self.ok(good('reverse'))
    def test_apply(self): self.ok(good('character_apply'))
    def test_extra_pass(self):
        d=good(); d['additional_hard_checks']['period-specific-fastener']={'status':'PASS','evidence':'synthetic'}; self.ok(d)
    def test_extra_fail(self):
        d=good(); d['additional_hard_checks']['period-specific-fastener']={'status':'FAIL','evidence':'synthetic'}; self.bad(d)
    def test_extra_unknown(self):
        d=good(); d['additional_hard_checks']['extra']={'status':'UNKNOWN','evidence':'cannot see'}; self.bad(d)
    def test_shadow(self):
        d=good(); d['additional_hard_checks']['construction']={'status':'PASS','evidence':'synthetic'}; self.bad(d)
    def test_missing_check(self):
        d=good(); del d['checks']['construction']; self.bad(d)
    def test_missing_evidence(self):
        d=good(); d['checks']['design_fit']['evidence']=''; self.bad(d)
    def test_unknown(self):
        d=good(); d['checks']['body_fit']['status']='UNKNOWN'; self.bad(d)
    def test_reviewed_failure(self):
        d=good(); d['state']='REVIEWED'; d['checks']['body_fit']['status']='FAIL'; self.ok(d)
    def test_no_review(self):
        d=good(); d['image_reviewed']=False; self.bad(d)
    def test_no_result(self):
        d=good(); d['has_result']=False; self.bad(d)
    def test_wrong_version(self):
        d=good(); d['approval']['version']='2'; self.bad(d)
    def test_wrong_approval_result(self):
        d=good(); d['approval']['result_ref']='other'; self.bad(d)
    def test_no_approval(self):
        d=good(); d['approval']['approved']=False; self.bad(d)
    def test_missing_g(self):
        d=good('edit_display'); d['masters']={}; self.bad(d)
    def test_not_read(self):
        d=good('reverse'); d['references'][0]['read']=False; self.bad(d)
    def test_not_used(self):
        d=good('reverse'); d['references'][0]['used']=False; self.bad(d)
    def test_wrong_ref(self):
        d=good('reverse'); d['references'][0]['ref']='wrong'; self.bad(d)
    def test_unapproved_master(self):
        d=good('edit_display'); d['masters']['G']['approved']=False; self.bad(d)
    def test_missing_face(self):
        d=good('character_apply'); del d['masters']['FACE']; self.bad(d)
    def test_missing_body(self):
        d=good('character_apply'); del d['masters']['BODY']; self.bad(d)
    def test_trait_required(self):
        d=good('character_apply'); d['has_traits']=True; self.bad(d)
    def test_trait_present(self):
        d=good('character_apply'); d['has_traits']=True; add_master(d,'TRAITS'); self.ok(d)
    def test_wrong_char_qa(self):
        d=good('character_apply'); d['character_qa']['result_ref']='other'; self.bad(d)
    def test_char_qa_not_passed(self):
        d=good('character_apply'); d['character_qa']['passed']=False; self.bad(d)
    def test_frozen_conflict(self):
        d=good('edit_display'); d['frozen_groups'].append('color'); self.bad(d)
    def test_missing_freeze(self):
        d=good('edit_display'); d['frozen_groups'].remove('material'); self.bad(d)
    def test_body_change(self):
        d=good('character_apply'); d['allowed_changes'].append('body'); d['frozen_groups'].remove('body'); self.bad(d)
    def test_hair_not_frozen(self):
        d=good('character_apply'); d['frozen_groups'].remove('hair'); self.bad(d)
    def test_wrong_back_view(self):
        d=good('reverse'); d['view']='front'; self.bad(d)
    def test_ratio_override_missing(self):
        d=good(); d['display_spec']['aspect_ratio']='2:3'; self.bad(d)
    def test_ratio_override_authorized(self):
        d=good(); d['display_spec'].update(aspect_ratio='2:3',override_evidence='explicit 1024x1536 request'); self.ok(d)
    def test_headless_override_missing(self):
        d=good(); d['display_spec']['headless']=False; self.bad(d)
    def test_used_optional_ref_missing(self):
        d=good(); d['references']=[{'role':'style','ref':'image','version':'1','read':False,'used':True}]; self.bad(d)
    def test_invalid_record(self): self.bad([])
if __name__=='__main__': unittest.main(verbosity=2)
