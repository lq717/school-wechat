# -*- coding: utf-8 -*-
r"""
从队友系统（school-wechat）的 PostgreSQL 导入成绩 → 产出 analysis.json

================================================================
为什么要有这个工具
================================================================
队友的系统（微信小程序 + 管理端）已经做了：
  · 学生名单        fitness.students
  · 体测批次        fitness.result_batches
  · 每人总分等级    fitness.fitness_reports
  · 各项目成绩      fitness.report_items

而且他们的评分比我们细：
  · 含加分项（引体超档、跑步阶梯加分）
  · 总分 0-120（标准分 + 加分）
  · 等级用**含加分的总分**判定
  · 老师可以复核改分（review_score / review_bonus / review_reason）

**所以这一层不重算分数** —— 直接用他们算好的。
重算一遍会得到不同的分，老师会问「到底哪个对」，而这个问题没法回答。

我们只做群体分析：读完他们的库 → 产出 analysis.json → 下游全部复用。

================================================================
输出
================================================================
  data\analysis\analysis.json     格式与 agent2.py 产出的完全一致
                                  所以 export_frontend / make_dashboard /
                                  自然语言问答 全都不用改

================================================================
用法
================================================================
  # 导入全部批次
  python tools\import_school.py --dsn "postgresql://user@host:5432/dbname"

  # 只导某个批次（一次分析一批）
  python tools\import_school.py --dsn "..." --batch <batch_uuid>

  # 指定输出
  python tools\import_school.py --dsn "..." --out "D:\某处\analysis.json"
"""

import argparse
import io
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))
sys.path.insert(0, os.path.join(BASE, "src"))

DEF_OUT = os.path.join(BASE, "data", "analysis", "analysis.json")

# ================================================================
#  对方的编码 → 我们的编码
# ================================================================
#  ★ 他们的 item_code 是英文，我们内部用中文项目名。
#    这个映射必须一处定义，别在代码里散落。
ITEM_CN = {
    "height": "身高",
    "weight": "体重",
    "vital": "肺活量",
    "sprint": "50米跑",
    "reach": "坐位体前屈",
    "jump": "立定跳远",
    "pullup": "引体向上",
    "situp": "一分钟仰卧起坐",
    "run800": "800米跑",
    "run1000": "1000米跑",
}

# 单项权重（与他们 scoring.ts 一致）
WEIGHTS = {
    "BMI": 15, "肺活量": 15, "50米跑": 20, "坐位体前屈": 10,
    "立定跳远": 10, "引体向上": 10, "一分钟仰卧起坐": 10,
    "800米跑": 20, "1000米跑": 20,
}

# 不计分的项目（身高体重只用来算 BMI）
NO_SCORE = {"身高", "体重"}

PASS_LINE = 60

GRADE_ORDER = ["优秀", "良好", "及格", "不及格", "无法评定"]


def bmi_of(height_cm, weight_kg, sex_cn):
    """按对方 scoring.ts 的规则算 BMI 与得分。

    ★ 他们库里**不存 BMI**，只存身高体重。
      我们分析层把 BMI 当一个评分项，所以要现场换算。
      规则照抄他们的实现，保证两边结果一致：
        · 男生低体重线 17.9，女生 17.2
        · 正常 → 100 分；超重 / 低体重 → 80 分；肥胖 → 60 分
    """
    if not height_cm or not weight_kg or height_cm <= 0 or weight_kg <= 0:
        return None, None, ""
    bmi = round(weight_kg / ((height_cm / 100.0) ** 2), 1)
    low = 17.9 if sex_cn == "男" else 17.2
    if bmi < low:
        return bmi, 80, "低体重"
    if bmi < 24:
        return bmi, 100, "正常"
    if bmi < 28:
        return bmi, 80, "超重"
    return bmi, 60, "肥胖"


# ================================================================
#  读对方数据库
# ================================================================
SQL = """
SELECT
    r.id                AS report_id,
    r.batch_id,
    b.name              AS batch_name,
    b.academic_year_start,
    b.test_date::text   AS test_date,
    r.student_no_snapshot AS student_no,
    r.name_snapshot     AS name,
    r.sex_snapshot      AS sex,
    r.college_year_snapshot AS college_year,
    r.source,
    r.scoring_version,
    r.version AS report_version,
    r.standard_score,
    r.bonus_score,
    r.total_score,
    r.grade,
    s.college,
    s.class_name
FROM fitness.fitness_reports r
JOIN fitness.result_batches b ON b.id = r.batch_id
LEFT JOIN fitness.students s ON s.id = r.student_id
WHERE (%(batch)s::uuid IS NULL OR r.batch_id = %(batch)s::uuid)
ORDER BY b.test_date, r.student_no_snapshot
"""

SQL_ITEMS = """
SELECT report_id, item_code, unit, measured_value, status, score,
       review_score, review_bonus, review_reason
FROM fitness.report_items
WHERE report_id = ANY(%(ids)s::uuid[])
"""


def fetch(dsn, batch=None):
    import psycopg
    with psycopg.connect(dsn) as c:
        cur = c.cursor()
        cur.execute(SQL, {"batch": batch})
        cols = [d.name for d in cur.description]
        rows = [dict(zip(cols, r)) for r in cur.fetchall()]

        ids = [r["report_id"] for r in rows]
        items = defaultdict(list)
        if ids:
            cur.execute(SQL_ITEMS, {"ids": ids})
            icols = [d.name for d in cur.description]
            for r in cur.fetchall():
                d = dict(zip(icols, r))
                items[d["report_id"]].append(d)
    return rows, items


# ================================================================
#  转成我们的 student 结构
# ================================================================
def to_student(rep, its):
    sex_cn = {"male": "男", "female": "女"}.get(rep["sex"] or "", None)
    cy = rep["college_year"]
    grade_group = "g12" if (cy and cy <= 2) else "g34"

    detail = {}
    raw = {}
    for it in its:
        cn = ITEM_CN.get(it["item_code"])
        if not cn:
            continue
        val = it["measured_value"]
        # ★ 有效分：老师复核过的优先
        #   对方 models.ts 里也是这么取的：
        #     score: review_score != null ? review_score : score
        eff = it["review_score"] if it["review_score"] is not None else it["score"]

        # ★ 身高体重一律不计分。
        #   对方 scoring.ts 给它们 score=null（只用来算 BMI），
        #   但库里万一有脏数据（比如早期导入写了分），
        #   不挡住的话会被算进「已测项目数」和短板。
        if cn in NO_SCORE:
            eff = None
        note = ""
        if it["review_score"] is not None and it["review_reason"]:
            note = "老师复核：" + str(it["review_reason"])[:40]
        elif it["status"] == "exempt":
            note = "免测"
        elif it["status"] == "missing":
            note = "缺测"
        detail[cn] = {
            "value": float(val) if val is not None else None,
            "score": float(eff) if eff is not None else None,
            "weight": WEIGHTS.get(cn, 0),
            "note": note,
            "status": it["status"],
        }
        raw[it["item_code"]] = float(val) if val is not None else None

    # BMI 现场换算（他们不存）
    h, w = raw.get("height"), raw.get("weight")
    bmi_v, bmi_s, bmi_note = bmi_of(h, w, sex_cn or "")
    if bmi_v is not None:
        detail["BMI"] = {"value": bmi_v, "score": bmi_s,
                         "weight": WEIGHTS["BMI"], "note": bmi_note}

    # 已测权重 / 项目数
    wsum = 0.0
    n_items = 0
    for cn, d in detail.items():
        if cn in NO_SCORE:
            continue
        if d["score"] is not None:
            wsum += d["weight"]
            n_items += 1

    # 等级：直接信他们的字段
    total = rep["total_score"]
    grade = rep["grade"]
    unable_reason = None
    if total is None:
        grade = "无法评定"
        unable_reason = "有项目未测完（对方系统要求全部项目测完才出总分）"
    elif not grade or grade == "待评定":
        grade = "无法评定"
        unable_reason = "对方未给出等级"

    # 短板：单项得分 < 60（与我们 agent2 口径一致）
    short = []
    for cn, d in detail.items():
        if cn in NO_SCORE:
            continue
        s = d["score"]
        if s is not None and s < PASS_LINE:
            short.append({"项目": cn, "成绩": d["value"], "得分": s,
                          "差距": "低于及格线"})
    short.sort(key=lambda x: x["得分"])

    return {
        "report_id": str(rep["report_id"]),
        "report_version": rep["report_version"],
        "source": rep["source"],
        "batch_id": str(rep["batch_id"]),
        "学号": rep["student_no"],
        "姓名": rep["name"],
        "性别": sex_cn,
        "测试日期": rep["test_date"],
        "年级组": grade_group,
        "体测批次": rep["batch_name"],
        "学院": rep["college"],
        "班级": rep["class_name"],
        "已测项目数": n_items,
        "已测权重": round(wsum, 1),
        "总分": float(total) if total is not None else None,
        # 他们的总分含加分，最多 120；保留原值，不截断
        "标准分": float(rep["standard_score"]) if rep["standard_score"] is not None else None,
        "加分": float(rep["bonus_score"]) if rep["bonus_score"] is not None else None,
        "等级": grade,
        "等级可信": True,
        "无法评定原因": unable_reason,
        "短板": short,
        "明细": detail,
    }


# ================================================================
def build(students, meta_extra=None):
    """拼成与 agent2 产出同构的 analysis.json。"""
    n = len(students)
    grades = Counter(s["等级"] for s in students)
    ids = {s["学号"] for s in students}

    # 项目统计
    tot, ssum, bad = Counter(), Counter(), Counter()
    seen = set()
    for s in students:
        for p, d in (s.get("明细") or {}).items():
            seen.add(p)
            sc = d.get("score")
            if sc is None:
                continue
            tot[p] += 1
            ssum[p] += float(sc)
            if sc < PASS_LINE:
                bad[p] += 1
    proj_stats = {}
    for p in tot:
        base = max(1, tot[p])
        proj_stats[p] = {
            "有效人数": tot[p],
            "平均分": round(ssum[p] / base, 1),
            "不及格人数": bad.get(p, 0),
            "不及格率": round(bad.get(p, 0) * 100.0 / base, 1),
            "缺失": n - tot[p],
        }

    # 缺测统计
    no_score = {}
    for s in students:
        for p in seen:
            d = (s.get("明细") or {}).get(p)
            if not d or d.get("score") is None:
                no_score[p] = no_score.get(p, 0) + 1

    return {
        "meta": {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "source": "school-wechat（队友系统 PostgreSQL）",
            "students": n,
            "unique_students": len(ids),
            "grade_groups": sorted({s["年级组"] for s in students}),
            "standard_source": "《国家学生体质健康标准（2014年修订）》大学组",
            "pass_line": PASS_LINE,
            "grade_levels": {"优秀": 90, "良好": 80, "及格": 60, "不及格": 0},
            "note": ("分数直接取自对方系统（含加分项与老师复核），"
                     "本层不重算；总分口径 0-120"),
            **(meta_extra or {}),
        },
        "level_distribution": {g: grades.get(g, 0) for g in GRADE_ORDER},
        "project_stats": proj_stats,
        "skip_stats": {"无成绩": no_score, "无标准": {}, "性别不适用": {}},
        "students": students,
    }


# ================================================================
def main():
    ap = argparse.ArgumentParser(description="从队友系统导入成绩")
    ap.add_argument("--dsn", default=os.environ.get("FITNESS_SCHOOL_DSN"),
                    help="对方数据库连接串（也可用环境变量 FITNESS_SCHOOL_DSN）")
    ap.add_argument("--batch", default=None, help="只导某个批次（batch uuid）")
    ap.add_argument("--out", default=DEF_OUT, help="输出路径")
    args = ap.parse_args()

    if not args.dsn:
        print("× 需要数据库连接串：")
        print('   python tools\\import_school.py --dsn "postgresql://user@host:5432/db"')
        return 2

    print("从队友系统导入成绩")
    print("  数据库：%s" % args.dsn.split("@")[-1])
    if args.batch:
        print("  批次：  %s" % args.batch)

    try:
        reps, items = fetch(args.dsn, args.batch)
    except Exception as e:
        print("× 读库失败：%s: %s" % (type(e).__name__, e))
        print("  常见原因：")
        print("   · 连接串不对 / 网络不通")
        print("   · 没有 fitness schema 的读权限")
        return 2

    if not reps:
        print("× 查不到任何成绩记录")
        print("  确认一下 fitness.fitness_reports 里有没有数据、批次号对不对")
        return 2

    students = [to_student(r, items.get(r["report_id"], [])) for r in reps]
    batches = sorted({s["体测批次"] for s in students})
    doc = build(students, {"batches": batches})

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with io.open(args.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)

    print()
    print("√ %s" % args.out)
    print("   %.1f KB" % (os.path.getsize(args.out) / 1024.0))
    print()
    print("  学生 %d 人 · 记录 %d 条 · 批次 %d 个"
          % (doc["meta"]["unique_students"], len(students), len(batches)))
    for b in batches:
        print("     %s" % b)
    print()
    print("  等级分布：")
    for g in GRADE_ORDER:
        v = doc["level_distribution"][g]
        if v:
            print("     %-6s %4d 人" % (g, v))
    print()
    print("  下一步：")
    print("     python tools\\export_frontend.py --with-students")
    print("     python tools\\make_dashboard.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
