#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""用我们的分析引擎，给云上那几份体测报告生成分析数据。

数据流：
    云上 fitness_reports + report_items
        → 转成我们引擎的 analysis.json 结构
        → agent3.build_student_plan 生成四周方案
        → 复用 tools/export_personal.py 的构建器
        → 输出 {report_id: {sourceVersion, 分析, 建议}}

群体基线（beatPercent、维度 peer、群体平均分）用我们本地 3753 条真实数据算，
比云上 4 条记录自己跟自己比有意义。

用法：python tools/gen-cloud-analysis.py
输出：E:\\C++\\.tmp\\cloud-engine\\payloads.json
"""

import json
import os
import sys
from collections import defaultdict

BASE = os.environ.get("FITNESS_BASE") or r"E:\C++\fitness"
sys.path.insert(0, os.path.join(BASE, "src"))
sys.path.insert(0, os.path.join(BASE, "tools"))

CLOUD = r"E:\C++\.tmp\cloud-reports.json"
OUT_DIR = r"E:\C++\.tmp\cloud-engine"

import agent3                      # noqa: E402  我们的方案引擎
import export_personal as ep       # noqa: E402  我们的 payload 构建器

# 云上 item_code → 我们的项目名
CODE2NAME = {
    "vital": "肺活量",
    "sprint": "50米跑",
    "reach": "坐位体前屈",
    "jump": "立定跳远",
    "pullup": "引体向上",
    "situp": "一分钟仰卧起坐",
    "run800": "800米跑",
    "run1000": "1000米跑",
}
# 国标权重（不含 BMI —— 云上身高体重不计分，是设计如此）
WEIGHT = {
    "肺活量": 15, "50米跑": 20, "坐位体前屈": 10, "立定跳远": 10,
    "引体向上": 10, "一分钟仰卧起坐": 10, "800米跑": 20, "1000米跑": 20,
}


def norm_sex(raw):
    """云上存 male/female，我们引擎和 TS 类型用 男/女"""
    v = str(raw or "").strip().lower()
    if v in ("male", "m", "1", "男"):
        return "男"
    if v in ("female", "f", "2", "女"):
        return "女"
    return "男"


def grade_group(college_year):
    """1-2 年级 → g12，3-4 年级 → g34"""
    try:
        y = int(college_year)
    except (TypeError, ValueError):
        y = 1
    return "g12" if y <= 2 else "g34"


def load_peer_stats(our_analysis):
    """从本地全量数据算群体基线：按 (性别, 年级组) 分组。"""
    buckets = defaultdict(lambda: {"totals": [], "items": defaultdict(list)})
    for s in our_analysis.get("students") or []:
        if s.get("等级") == "无法评定":
            continue
        key = (norm_sex(s.get("性别")), s.get("年级组"))
        b = buckets[key]
        if s.get("总分") is not None:
            b["totals"].append(s["总分"])
        for proj, d in (s.get("明细") or {}).items():
            if d.get("score") is not None:
                b["items"][proj].append(d["score"])

    stats = {}
    for key, b in buckets.items():
        stats[key] = {
            "totals": b["totals"],
            "item_avg": {p: round(sum(v) / len(v), 1) for p, v in b["items"].items()},
            "dim_avg": None,   # 稍后填
        }

    # 全体画像：某些单项某性别样本不足时兜底
    all_items = defaultdict(list)
    for b in buckets.values():
        for p, v in b["items"].items():
            all_items[p].extend(v)
    all_avg = {p: round(sum(v) / len(v), 1) for p, v in all_items.items()}
    all_dim = {}
    for name, items in ep.DIMENSIONS.items():
        vals = [all_avg[p] for p in items if p in all_avg]
        if vals:
            all_dim[name] = round(sum(vals) / len(vals), 1)

    # 维度平均（缺失时用全体兜底）
    for key, st in stats.items():
        dim = {}
        for name, items in ep.DIMENSIONS.items():
            vals = [st["item_avg"][p] for p in items if p in st["item_avg"]]
            if vals:
                dim[name] = round(sum(vals) / len(vals), 1)
            elif name in all_dim:
                dim[name] = all_dim[name]      # ← 兜底
        st["dim_avg"] = dim
    return stats


def build_student(report, student, batch, items):
    """云上一条报告 → 我们引擎的 student 结构（analysis.json 同款）"""
    by_code = {}
    for it in items:
        by_code[it["item_code"]] = it

    detail = {}
    for code, name in CODE2NAME.items():
        it = by_code.get(code)
        if not it or it.get("measured_value") is None:
            continue
        score = it.get("score")
        detail[name] = {
            "value": float(it["measured_value"]),
            "score": float(score) if score is not None else None,
            "weight": WEIGHT[name],
            "note": "",
        }

    measured = [n for n, d in detail.items() if d["score"] is not None]
    weight_sum = sum(WEIGHT[n] for n in measured)

    shorts = []
    for name, d in detail.items():
        if d["score"] is not None and d["score"] < 60:
            shorts.append({
                "项目": name,
                "成绩": d["value"],
                "得分": d["score"],
                "差距": "低于及格线",
            })

    total = report.get("total_score")
    total = float(total) if total is not None else None
    grade = report.get("grade") or "待评定"

    return {
        "学号": student["student_no"],
        "姓名": student["name"],
        "性别": norm_sex(student["sex"]),
        "测试日期": batch["test_date"],
        "年级组": grade_group(student.get("college_year")),
        "已测项目数": len(measured),
        "已测权重": weight_sum,
        "总分": total,
        "等级": grade,
        "等级可信": True,
        "无法评定原因": None,
        "短板": shorts,
        "明细": detail,
    }


def main():
    if not os.path.exists(CLOUD):
        print("  × 找不到 %s，先跑 node tools/tcb-dump-reports.mjs" % CLOUD)
        return 1
    cloud = json.load(open(CLOUD, encoding="utf-8"))
    our_analysis = json.load(open(os.path.join(BASE, "data", "analysis", "analysis.json"),
                                 encoding="utf-8"))
    our_plans = json.load(open(os.path.join(BASE, "data", "plans", "plans.json"),
                               encoding="utf-8"))

    students = {s["id"]: s for s in cloud["students"]}
    batches = {b["id"]: b for b in cloud["batches"]}
    items_by_report = defaultdict(list)
    for it in cloud["items"]:
        items_by_report[it["report_id"]].append(it)

    print("")
    print("════ 用我们的引擎生成云上分析数据 ════")
    print("  云上报告: %d 份" % len(cloud["reports"]))

    peer = load_peer_stats(our_analysis)
    print("  群体基线: %d 组（来自本地 %d 条记录）"
          % (len(peer), len(our_analysis.get("students") or [])))

    # ---- ① 转成引擎输入 ----
    gen_students = []
    report_of = {}
    for rep in cloud["reports"]:
        st = students.get(rep["student_id"])
        batch = batches.get(rep["batch_id"])
        if not st or not batch:
            continue
        stu = build_student(rep, st, batch, items_by_report[rep["id"]])
        gen_students.append(stu)
        report_of[(stu["学号"], stu["测试日期"])] = rep

    print("  生成引擎输入: %d 条" % len(gen_students))

    # ---- ② 跑 agent3 出方案 ----
    gen_plans = []
    for stu in gen_students:
        key = (stu["性别"], stu["年级组"])
        gavg = peer.get(key, {}).get("item_avg", {})
        plan = agent3.build_student_plan(stu, gavg)
        gen_plans.append(plan)
    print("  生成训练方案: %d 份" % len(gen_plans))

    # ---- ③ 落盘成引擎标准输入，交给 export_personal ----
    os.makedirs(OUT_DIR, exist_ok=True)
    a_path = os.path.join(OUT_DIR, "analysis.json")
    p_path = os.path.join(OUT_DIR, "plans.json")
    out_path = os.path.join(OUT_DIR, "personal.json")

    json.dump({"meta": {"note": "云上报告转出的引擎输入"}, "students": gen_students},
              open(a_path, "w", encoding="utf-8"), ensure_ascii=False)
    json.dump({"meta": {}, "动作库": our_plans.get("动作库") or {}, "plans": gen_plans},
              open(p_path, "w", encoding="utf-8"), ensure_ascii=False)
    print("  引擎输入: %s" % a_path)
    print("  训练方案: %s" % p_path)

    # ---- ④ 复用 export_personal 构建 payload ----
    sys.argv = ["export_personal.py", "--analysis", a_path, "--plans", p_path, "--out", out_path]
    ep.main()

    records = json.load(open(out_path, encoding="utf-8"))["records"]

    # ---- ⑤ 用真实群体基线覆盖 beatPercent / 维度 peer ----
    payloads = {}
    for key, rec in records.items():
        rep = report_of.get(tuple(key.split("|", 1)))
        if not rep:
            continue
        stu = next(s for s in gen_students
                   if s["学号"] == key.split("|")[0] and s["测试日期"] == key.split("|")[1])
        pinfo = peer.get((stu["性别"], stu["年级组"]), {"totals": [], "dim_avg": {}})

        analysis = rec["分析"]
        # 百分位：用本地同性别同年级组的总分池
        total = analysis.get("totalScore")
        pool = pinfo["totals"]
        analysis["beatPercent"] = (
            round(sum(1 for x in pool if x < total) * 100.0 / len(pool), 1)
            if total is not None and pool else None)
        # 维度 peer
        for dim in analysis.get("dimensions") or []:
            dim["peer"] = pinfo["dim_avg"].get(dim["name"])
        # 趋势点补 reportId，后端按可见报告过滤
        date2report = {}
        for (no, dt), r2 in report_of.items():
            if no == stu["学号"]:
                date2report[dt] = r2["id"]
        for trend in analysis.get("itemTrends") or []:
            for pt in trend.get("points") or []:
                rid = date2report.get(pt.get("date"))
                if rid:
                    pt["reportId"] = rid

        # 建议状态：有四周计划才算 ready
        if isinstance(rec["建议"], dict):
            rec["建议"]["status"] = "ready" if (rec["建议"].get("weeks") or []) else "incomplete"

        payloads[rep["id"]] = {
            "sourceVersion": int(rep["version"]),
            "分析": analysis,
            "建议": rec["建议"],
        }

    out_payload = os.path.join(OUT_DIR, "payloads.json")
    json.dump(payloads, open(out_payload, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)

    print("")
    print("  √ %s" % out_payload)
    print("     %d 份 payload · %.0f KB" % (len(payloads),
                                          os.path.getsize(out_payload) / 1024))
    # 摘要（不含姓名）
    for rid, p in payloads.items():
        a = p["分析"]
        adv = p["建议"] or {}
        print("     report %s…  %s 分 %s  维度%d 项目%d  建议:%d周/短板%d"
              % (rid[:8], a["totalScore"], a["grade"], len(a["dimensions"]),
                 len(a["items"]), len(adv.get("weeks") or []),
                 len(adv.get("shorts") or [])))
    return 0


if __name__ == "__main__":
    sys.exit(main())