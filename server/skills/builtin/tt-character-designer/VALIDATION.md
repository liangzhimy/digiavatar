# V2.0 离线测试

31项合成记录测试通过（`python -B scripts/test_records.py`）。历史原核心哈希与仓库原版一致。12项真实图像回归待执行；未声称真实生成效果改善。

```text
test_edit_face_not_frozen (__main__.TestRecord.test_edit_face_not_frozen) ... ok
test_edit_face_only (__main__.TestRecord.test_edit_face_only) ... ok
test_extra_cannot_shadow_base (__main__.TestRecord.test_extra_cannot_shadow_base) ... ok
test_extra_fail (__main__.TestRecord.test_extra_fail) ... ok
test_first_three_not_enough (__main__.TestRecord.test_first_three_not_enough) ... ok
test_frozen_group_conflict (__main__.TestRecord.test_frozen_group_conflict) ... ok
test_good_edit (__main__.TestRecord.test_good_edit) ... ok
test_good_portrait (__main__.TestRecord.test_good_portrait) ... ok
test_good_sheet (__main__.TestRecord.test_good_sheet) ... ok
test_missing_check (__main__.TestRecord.test_missing_check) ... ok
test_missing_master (__main__.TestRecord.test_missing_master) ... ok
test_na_cannot_bypass (__main__.TestRecord.test_na_cannot_bypass) ... ok
test_no_approval (__main__.TestRecord.test_no_approval) ... ok
test_no_change_scope (__main__.TestRecord.test_no_change_scope) ... ok
test_no_evidence (__main__.TestRecord.test_no_evidence) ... ok
test_no_result (__main__.TestRecord.test_no_result) ... ok
test_no_review (__main__.TestRecord.test_no_review) ... ok
test_nonapplicable_na_ok (__main__.TestRecord.test_nonapplicable_na_ok) ... ok
test_reference_not_passed (__main__.TestRecord.test_reference_not_passed) ... ok
test_reference_not_read (__main__.TestRecord.test_reference_not_read) ... ok
test_reference_required_cannot_disable (__main__.TestRecord.test_reference_required_cannot_disable) ... ok
test_reviewed_failure_allowed (__main__.TestRecord.test_reviewed_failure_allowed) ... ok
test_sheet_differentiation_required (__main__.TestRecord.test_sheet_differentiation_required) ... ok
test_standard_edit_body_required (__main__.TestRecord.test_standard_edit_body_required) ... ok
test_traits_pass (__main__.TestRecord.test_traits_pass) ... ok
test_traits_required (__main__.TestRecord.test_traits_required) ... ok
test_unknown_blocks (__main__.TestRecord.test_unknown_blocks) ... ok
test_unspecified_group (__main__.TestRecord.test_unspecified_group) ... ok
test_wrong_approval_version (__main__.TestRecord.test_wrong_approval_version) ... ok
test_wrong_reference (__main__.TestRecord.test_wrong_reference) ... ok
test_wrong_reference_role (__main__.TestRecord.test_wrong_reference_role) ... ok

----------------------------------------------------------------------
Ran 31 tests in 0.001s

OK
PASS: all offline checks; real image regression NOT RUN
```
