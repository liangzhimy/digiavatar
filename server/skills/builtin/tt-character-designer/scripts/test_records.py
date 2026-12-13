#!/usr/bin/env python3
"""Synthetic record tests; no real images or approvals."""
import copy,unittest
from check_record import validate

def base(task='sheet'):
    d={'record_id':'SYNTH-QA','project_id':'SYNTH','character_id':'C01','stage_id':'S01','asset_id':'NEW','version':'1','task':task,'standard_sheet':task=='sheet','body_visible':task!='portrait','requires_reference':task!='portrait','has_traits':False,'has_result':True,'result_ref':'synthetic-result','image_reviewed':True,'state':'LOCKED','allowed_changes':['LOOK.costume'] if task=='edit' else [],'frozen_groups':['FACE','BODY','TRAITS'] if task=='edit' else [],'masters':{},'references':[],'checks':{},'additional_hard_checks':{},'user_approval':{'approved':True,'asset_id':'NEW','version':'1','evidence':'synthetic only'}}
    required={'Q01','Q03','Q04'}|({'Q02'} if task=='portrait' else {'Q05','Q06','Q08','Q10'})|({'Q02'} if task=='sheet' else set())|({'Q09'} if task=='sheet' else set())
    d['checks']={k:{'status':'PASS','evidence':'synthetic only'} for k in required}
    if task!='portrait':
        d['masters']['FACE']={'asset_id':'FACE0','version':'1','file_ref':'synthetic-face','approval_ref':'synthetic only'}
        d['references']=[{'file_ref':'synthetic-face','role':'FACE','read':True,'passed':True}]
    return d
class TestRecord(unittest.TestCase):
    def reject(self,d): self.assertTrue(validate(d))
    def test_good_portrait(self): self.assertEqual(validate(base('portrait')),[])
    def test_good_sheet(self): self.assertEqual(validate(base()),[])
    def test_good_edit(self): self.assertEqual(validate(base('edit')),[])
    def test_first_three_not_enough(self):
        d=base(); d['checks']['Q09']['status']='FAIL'; self.reject(d)
    def test_unknown_blocks(self):
        d=base(); d['checks']['Q05']['status']='UNKNOWN'; self.reject(d)
    def test_missing_check(self):
        d=base(); del d['checks']['Q06']; self.reject(d)
    def test_na_cannot_bypass(self):
        d=base(); d['checks']['Q09']['status']='NA'; self.reject(d)
    def test_traits_required(self):
        d=base(); d['has_traits']=True; self.reject(d)
    def test_traits_pass(self):
        d=base(); d['has_traits']=True; d['checks']['Q07']={'status':'PASS','evidence':'synthetic'}; self.assertEqual(validate(d),[])
    def test_reference_not_passed(self):
        d=base(); d['references'][0]['passed']=False; self.reject(d)
    def test_reference_not_read(self):
        d=base(); d['references'][0]['read']=False; self.reject(d)
    def test_wrong_reference(self):
        d=base(); d['references'][0]['file_ref']='wrong'; self.reject(d)
    def test_wrong_reference_role(self):
        d=base(); d['references'][0]['role']='LOOK'; self.reject(d)
    def test_missing_master(self):
        d=base(); d['masters']={}; self.reject(d)
    def test_no_result(self):
        d=base(); d['has_result']=False; self.reject(d)
    def test_no_review(self):
        d=base(); d['image_reviewed']=False; self.reject(d)
    def test_no_approval(self):
        d=base(); d['user_approval']['approved']=False; self.reject(d)
    def test_wrong_approval_version(self):
        d=base(); d['user_approval']['version']='0'; self.reject(d)
    def test_extra_fail(self):
        d=base(); d['additional_hard_checks']['X01']={'status':'FAIL','evidence':'synthetic'}; self.reject(d)
    def test_no_change_scope(self):
        d=base('edit'); d['allowed_changes']=[]; self.reject(d)
    def test_edit_face_not_frozen(self):
        d=base('edit'); d['frozen_groups']=[]; self.reject(d)
    def test_no_evidence(self):
        d=base(); d['checks']['Q05']['evidence']=''; self.reject(d)
    def test_reviewed_failure_allowed(self):
        d=base(); d['state']='REVIEWED'; d['checks']['Q05']['status']='FAIL'; d['user_approval']['approved']=False; self.assertEqual(validate(d),[])
    def test_reference_required_cannot_disable(self):
        d=base(); d['requires_reference']=False; self.reject(d)
    def test_extra_cannot_shadow_base(self):
        d=base(); d['additional_hard_checks']['Q05']={'status':'PASS','evidence':'synthetic'}; self.reject(d)
    def test_nonapplicable_na_ok(self):
        d=base('portrait'); d['checks']['Q09']={'status':'NA','evidence':'not a sheet'}; self.assertEqual(validate(d),[])
    def test_sheet_differentiation_required(self):
        d=base(); del d['checks']['Q02']; self.reject(d)
    def test_edit_face_only(self):
        d=base('edit'); d['body_visible']=False; d['allowed_changes']=['LOOK.hair']; del d['checks']['Q06']; self.assertEqual(validate(d),[])
    def test_frozen_group_conflict(self):
        d=base('edit'); d['allowed_changes']=['FACE.shape']; self.reject(d)
    def test_unspecified_group(self):
        d=base('edit'); d['frozen_groups']=['FACE','TRAITS']; self.reject(d)
    def test_standard_edit_body_required(self):
        d=base('edit'); d['standard_sheet']=True; d['body_visible']=False; self.reject(d)
if __name__=='__main__': unittest.main(verbosity=2)
