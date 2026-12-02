#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
导出「可下发的个人数据」—— 给小程序后端用。

背景
----
分析引擎（agent1/agent2/agent3）产出三份中间结果：

    data/analysis/analysis.json   每人每批次的各项得分、总分、等级
    data/plans/plans.json         每人每批次的四周训练方案 + 动作库
    data/plans/chart_data.json    群体图表数据

小程序需要的是**一个人一次体测**的两块数据：

    MyAnalysis   总分/等级/五维/各项目/历年趋势
    MyAdvice     重点提升/短板/待提升/四周计划/进阶说明

这个脚本把上面两份按 (学号, 测试日期) 合并、把动作库的 ID 解析成文本，
输出一份可直接灌进后端库的 JSON。

输出
----
    data/export/personal.json

    {
      "meta": { ... },
      "records": {
        "<学号>|<测试日期>": {"分析": {...}, "建议": {...}}
      }
    }

后端按 report_id 关联到 fitness_reports，禁止按日期猜测批次。

用法
----
    python tools/export_personal.py
    python tools/export_personal.py --base E:\\C++\\.tmp\\school_base
"""

import argparse
import json
import os
import sys
from collections import Counter, defaultdict

# 项目根目录：优先环境变量，否则从本文件位置推导（tools/ 的上一级）
BASE = (os.environ.get("FITNESS_BASE")
        or os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
PLANS = os.path.join(BASE, "data", "plans", "plans.json")
OUT = os.path.join(BASE, "data", "export", "personal.json")

# 五个体质维度 —— 与小程序 models/analysis.ts 的 DIMENSIONS 保持一致
DIMENSIONS = {
    "速度": ["50米跑"],
    "力量": ["立定跳远", "引体向上", "一分钟仰卧起坐"],
    "耐力": ["800米跑", "1000米跑"],
    "柔韧": ["坐位体前屈"],
    "心肺": ["肺活量"],
}

# 测量值单位。明细里只有数字，单位在这里补。
UNIT = {
    "BMI": "kg/m²",
    "肺活量": "mL",
    "50米跑": "秒",
    "坐位体前屈": "cm",
    "立定跳远": "cm",
    "引体向上": "次",
    "一分钟仰卧起坐": "次",
    "800米跑": "分秒",
    "1000米跑": "分秒",
}

# 档位阈值（与国标一致的粗档：≥90 优秀、≥80 良好、≥60 及格）
def tier_of(score):
    if score is None:
        return "待评定"
    if score >= 90:
        return "优秀"
    if score >= 80:
        return "良好"
    if score >= 60:
        return "及格"
    return "不及格"


def fmt_value(item, value):
    """把数值格式化成展示文本，跟小程序里的口径一致。"""
    if value is None:
        return "—"
    if item in ("800米跑", "1000米跑"):
        total = int(round(value))
        return "%d′%02d″" % (total // 60, total % 60)
    if item == "BMI":
        return "%.1f" % value
    if float(value).is_integer():
        return str(int(value))
    return ("%.2f" % value).rstrip("0").rstrip(".")


def academic_year_of(date_str):
    """测试日期 → 学年 + 学期。9 月及以后算新学年第一学期。"""
    try:
        year, month = int(date_str[:4]), int(date_str[5:7])
    except (ValueError, IndexError):
        return date_str
    if month >= 9:
        return "%d—%d 学年第一学期" % (year, year + 1)
    return "%d—%d 学年第二学期" % (year - 1, year)


def percentile_rank(value, pool):
    """value 在 pool 里超过百分之多少的人。"""
    if value is None or not pool:
        return None
    below = sum(1 for x in pool if x < value)
    return round(below * 100.0 / len(pool), 1)


def build_dimensions(detail, peer_by_dim):
    out = []
    for dim, items in DIMENSIONS.items():
        vals = [detail[p]["score"] for p in items
                if p in detail and detail[p].get("score") is not None]
        if not vals:
            continue
        mine = round(sum(vals) / len(vals), 1)
        out.append({"name": dim, "mine": mine, "peer": peer_by_dim.get(dim)})
    return out


def record_key(row):
    return row.get("report_id") or "%s|%s" % (row.get("学号"), row.get("测试日期"))


def build_items(detail):
    rows = []
    for name, d in detail.items():
        sc = d.get("score")
        rows.append({
            "name": name,
            "status": d.get("status") or ("measured" if d.get("value") is not None else "missing"),
            "statusText": {"missing": "缺测", "exempt": "免测", "pending": "待核分"}.get(d.get("status"), "已测量" if d.get("value") is not None else "缺测"),
            "valueText": fmt_value(name, d.get("value")) + (
                "" if name in ("800米跑", "1000米跑") or d.get("value") is None else UNIT.get(name, "")),
            "score": sc,
            "tier": tier_of(sc),
        })
    # 按项目在国标里的出现顺序排，展示稳定
    order = ["BMI", "肺活量", "50米跑", "坐位体前屈", "立定跳远",
             "引体向上", "一分钟仰卧起坐", "800米跑", "1000米跑"]
    rows.sort(key=lambda r: order.index(r["name"]) if r["name"] in order else 99)
    return rows


def build_advice(plan, action_lib):
    """把引擎的方案转成小程序 MyAdvice 的形状（动作ID → 动作文本）。"""
    if not plan:
        return None

    def short_list(rows):
        return [{
            "item": r["项目"],
            "value": r.get("成绩"),
            "score": r.get("得分"),
            "severity": r.get("严重程度"),
            "peerAvg": r.get("群体平均分"),
        } for r in (rows or [])]

    weeks = []
    for w in (plan.get("四周计划") or []):
        days = []
        for a in (w.get("安排") or []):
            aid = a.get("动作ID") or ""
            lib = action_lib.get(aid.split("/")[0] if "/" in aid else aid) or {}
            group = lib.get(a.get("严重程度") or "", [])
            days.append({
                "week": a.get("周"),
                "day": a.get("日"),
                "item": a.get("项目"),
                "severity": a.get("严重程度"),
                "minutes": a.get("预计耗时分钟"),
                "setsAdd": a.get("本周组数增量"),
                "actions": list(group),
                "tip": lib.get("要点") or "",
                "note": a.get("备注") or "",
            })
        weeks.append({
            "week": w.get("第几周"),
            "stage": w.get("阶段"),
            "stageNote": w.get("本周要点"),
            "setsAdd": w.get("组数增量"),
            "days": days,
        })

    return {
        "status": "ready",
        "focus": plan.get("重点提升") or [],
        "shorts": short_list(plan.get("短板清单")),
        "weaks": short_list(plan.get("待提升项")),
        "weeks": weeks,
        "note": plan.get("进阶说明") or "",
        "disclaimer": plan.get("免责声明") or "",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--analysis", default=ANALYSIS)
    ap.add_argument("--plans", default=PLANS)
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()

    with open(args.analysis, encoding="utf-8") as fp:
        analysis = json.load(fp)
    students = analysis.get("students") or []
    print("学生记录: %d 条" % len(students))

    with open(args.plans, encoding="utf-8") as fp:
        plans_doc = json.load(fp)
    action_lib = plans_doc.get("动作库") or {}
    plan_map = {}
    for p in (plans_doc.get("plans") or []):
        key = record_key(p)
        if key in plan_map:
            raise ValueError("重复训练方案标识: " + key)
        plan_map[key] = p
    print("训练方案: %d 份  动作库: %d 项" % (len(plan_map), len(action_lib)))

    # ---------- 群体统计：算「超过百分之多少的人」和维度平均 ----------
    by_date = defaultdict(list)
    for s in students:
        by_date[(s.get("batch_id") or s.get("测试日期"), s.get("性别"))].append(s)

    peer_dim_by_date = defaultdict(dict)
    for (date, sex), grp in by_date.items():
        for dim, items in DIMENSIONS.items():
            vals = []
            for s in grp:
                d = s.get("明细") or {}
                v = [d[p]["score"] for p in items
                     if p in d and d[p].get("score") is not None]
                if v:
                    vals.append(sum(v) / len(v))
            if vals:
                peer_dim_by_date[(date, sex)][dim] = round(
                    sum(vals) / len(vals), 1)

    # ---------- 同一个学号的历年记录，用来画趋势 ----------
    by_student = defaultdict(list)
    for s in students:
        by_student[s.get("学号")].append(s)
    for rows in by_student.values():
        rows.sort(key=lambda x: x.get("测试日期") or "")

    # ---------- 逐条组装 ----------
    records = {}
    missing_plan = 0
    for s in students:
        no = s.get("学号")
        date = s.get("测试日期") or ""
        sex = s.get("性别") or ""
        cohort = s.get("batch_id") or date

        # 同性别、同批次的分数池，用来算百分位
        pool = [x.get("总分") for x in by_date[(cohort, sex)]
                if x.get("总分") is not None and x.get("等级") != "无法评定"]

        history = [{
            "date": x.get("测试日期"),
            "reportId": x.get("report_id"),
            "score": x.get("总分") if x.get("等级") != "无法评定" else None,
            "grade": x.get("等级"),
        } for x in by_student[no]]

        # 单项历年：只对当前这次测过的项目出趋势
        item_trends = []
        for name in (s.get("明细") or {}):
            pts = []
            for x in by_student[no]:
                d = (x.get("明细") or {}).get(name)
                if d is not None:
                    pts.append({
                        "date": x.get("测试日期"),
                        "reportId": x.get("report_id"),
                        "score": d.get("score"),
                        "grade": tier_of(d.get("score")),
                    })
            item_trends.append({"name": name, "points": pts})

        # ★ 等级为「无法评定」时，analysis.json 里的总分是**已测项目的偏分**
        #   （例如只测了 20% 权重，算出 68.0），不是有效总分。
        #   直接透出来会让页面显示「68.0 分 / 无法评定」，自相矛盾，
        #   所以这里置空，前端按「暂不评定」展示。
        grade = s.get("等级")
        gradeable = grade != "无法评定"
        total = s.get("总分") if gradeable else None

        my_analysis = {
            "date": date,
            "batch": academic_year_of(date),
            "sex": sex,
            "collegeYear": None,          # 源数据只有年级组 g12，不知道具体年级
            "totalScore": total,
            "grade": grade,
            "beatPercent": percentile_rank(total, pool) if gradeable else None,
            "dimensions": build_dimensions(
                s.get("明细") or {}, peer_dim_by_date[(cohort, sex)]),
            "items": build_items(s.get("明细") or {}),
            "history": history,
            "itemTrends": item_trends,
        }

        plan = plan_map.get(record_key(s))
        if s.get("source") == "exempt":
            advice = {"status": "exempt", "focus": [], "shorts": [], "weaks": [], "weeks": [],
                      "note": "本次为免测认定成绩，不生成训练方案；如有伤病请遵医嘱。", "disclaimer": ""}
        elif gradeable:
            if plan is None:
                missing_plan += 1
            advice = build_advice(plan, action_lib)
        else:
            # 数据不全的学生不该拿到训练方案：连等级都评不出来，
            # 拿部分数据生成的方案是误导。改成先补测。
            reason = s.get("无法评定原因") or "这次体测项目没有测全"
            advice = {
                "status": "incomplete",
                "focus": [],
                "shorts": [],
                "weaks": [],
                "weeks": [],
                "note": "%s。先补齐缺测项目，补测并评出等级后才会生成训练建议。" % reason,
                "disclaimer": "本建议由规则引擎生成，仅作锻炼参考；如有伤病请遵医嘱。",
            }

        key = record_key(s)
        if key in records:
            raise ValueError("重复报告标识，必须提供 report_id: " + key)
        records[key] = {
            "reportId": s.get("report_id"),
            "sourceVersion": s.get("report_version"),
            "分析": my_analysis,
            "建议": advice,
        }

    out_doc = {
        "meta": {
            "generated_at": analysis.get("meta", {}).get("generated_at"),
            "records": len(records),
            "students": len(by_student),
            "key_format": "report_id (legacy: <学号>|<测试日期>)",
            "note": (
                "小程序端按 MyAnalysis / MyAdvice 的形状读取。"
                "后端用 report_id 关联到自己的 fitness_reports。"
                "collegeYear 为 null：源数据只有年级组 g12，没有具体年级。"
            ),
            "standard_source": analysis.get("meta", {}).get("standard_source"),
        },
        "records": records,
    }

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out_doc, f, ensure_ascii=False, separators=(",", ":"))

    size = os.path.getsize(args.out)
    print()
    print("√ %s" % args.out)
    print("  %d 条记录 · %d 个学生 · %.1f MB" % (
        len(records), len(by_student), size / 1024 / 1024))
    if missing_plan:
        print("  ⚠ %d 条没有训练方案（无短板的学生不生成方案，正常）" % missing_plan)
    return 0


if __name__ == "__main__":
    sys.exit(main())
