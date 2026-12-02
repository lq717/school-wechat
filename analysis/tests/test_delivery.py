import contextlib
import copy
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE / "tools"), str(BASE / "src")]
import export_personal as personal
import export_frontend as frontend
import import_school
import to_csv_for_import as csv_export

class DeliveryTests(unittest.TestCase):
    def student(self, rid, group="g34", score=90):
        return {"report_id": rid, "report_version": 2, "batch_id": rid,
                "学号": "student1", "姓名": "学生", "性别": "男", "测试日期": "2026-05-30",
                "年级组": group, "等级": "优秀", "总分": score, "已测项目数": 7,
                "明细": {"50米跑": {"score": score, "value": 6.8}}}

    def export(self, rows):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "analysis.json").write_text(json.dumps({"students": rows}), encoding="utf-8")
            (root / "plans.json").write_text(json.dumps({"plans": []}), encoding="utf-8")
            with patch.object(sys, "argv", ["export", "--analysis", str(root / "analysis.json"), "--plans", str(root / "plans.json"), "--out", str(root / "out.json")]), contextlib.redirect_stdout(io.StringIO()):
                personal.main()
            return json.loads((root / "out.json").read_text(encoding="utf-8"))

    def test_same_day_batches_remain_separate(self):
        records = self.export([self.student("r1"), self.student("r2", score=60)])["records"]
        self.assertEqual(set(records), {"r1", "r2"})
        self.assertEqual(records["r1"]["分析"]["dimensions"][0]["peer"], 90)
        self.assertEqual(records["r2"]["分析"]["dimensions"][0]["peer"], 60)
        self.assertEqual(records["r1"]["sourceVersion"], 2)

    def test_duplicate_legacy_key_is_rejected(self):
        row = self.student("r1")
        row.pop("report_id")
        with self.assertRaisesRegex(ValueError, "重复报告"):
            self.export([row, copy.deepcopy(row)])

    def test_incomplete_is_not_ready(self):
        row = self.student("r1")
        row["等级"] = "无法评定"
        result = self.export([row])["records"]["r1"]
        self.assertEqual(result["建议"]["status"], "incomplete")
        self.assertIn("补齐", result["建议"]["note"])
        self.assertIsNone(result["分析"]["history"][0]["score"])

    def test_exemption_is_not_measured_pass(self):
        row = self.student("r1")
        row["source"] = "exempt"
        row["明细"] = {}
        row["总分"] = 60
        result = self.export([row])["records"]["r1"]
        self.assertEqual(result["建议"]["status"], "exempt")
        self.assertEqual(result["建议"]["weeks"], [])

    def test_item_status_survives_export(self):
        items = personal.build_items({"50米跑": {"score": None, "value": None, "status": "exempt"}})
        self.assertEqual(items[0]["statusText"], "免测")

    def test_senior_and_mixed_cutoffs(self):
        std = json.loads((BASE / "data" / "standards.json").read_text(encoding="utf-8"))
        senior = frontend.build_aggregate([self.student("r1")], {}, std, {})["项目"][0]
        self.assertEqual(senior["国标线"]["男90分线"], std["50米跑"]["male"]["g34"]["90"])
        mixed = frontend.build_aggregate([self.student("r1"), self.student("r2", "g12")], {}, std, {})["项目"][0]
        self.assertIsNone(mixed["国标线"])
        self.assertEqual(set(mixed["分年级国标线"]), {"g12", "g34"})

    def test_csv_refuses_unlinked_excel(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "personal.json"
            p.write_text(json.dumps({"records": {"legacy": {"分析": {}}}}), encoding="utf-8")
            with patch.object(sys, "argv", ["csv", "--personal", str(p), "--out", str(Path(tmp) / "out.csv")]):
                with self.assertRaisesRegex(ValueError, "reportId"):
                    csv_export.main()

if __name__ == "__main__":
    unittest.main()
