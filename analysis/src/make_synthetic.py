# -*- coding: utf-8 -*-
r"""
生成模拟体测数据（用于测试 E:\C++\fitness 的分析流水线）

【核心设计】不按"成绩范围"生成，而是按「目标得分」反查国标阈值。
这样才能保证生成的数据在跑完评分后，等级分布符合预期。

  1. 先按 20%/35%/35%/10% 抽一个目标得分（优秀/良好/及格/不及格）
  2. 用 standards.json 反查该得分对应的成绩阈值
  3. 加少量噪声，写成一条记录

输出：
  E:\C++\fitness\data\raw_private\synthetic\
    ├─ 2026-05-23\   （9 个 xlsx）
    ├─ 2026-06-20\   （9 个 xlsx，4 周后复测）
    └─ ground_truth.json
"""

import os
import json
import random
import openpyxl
from datetime import datetime, timedelta

# ============ 配置 ============
N_STUDENTS = 300
DIRTY_RATE = 0.05
SEED = 20260523
OUT_DIR = os.path.join(BASE, "data", "raw_private", "synthetic")
STD_PATH = os.path.join(BASE, "data", "standards.json")
BATCHES = ["2026-05-23", "2026-06-20"]
GRADE_GROUP = "g12"          # 全部按大一大二

random.seed(SEED)
STD = json.load(open(STD_PATH, encoding="utf-8"))

SURNAMES = ["张","王","李","刘","陈","杨","赵","黄","周","吴",
            "徐","孙","马","朱","胡","郭","何","高","林","罗"]
GIVEN = ["伟","芳","强","婷","敏","磊","娜","杰","静","涛",
         "超","秀英","建国","晓明","雨欣","梓涵","浩然","子轩","思远","嘉怡"]

FILE_OF = {
    "身高": "身高体重", "体重": "身高体重", "肺活量": "肺活量",
    "50米跑": "50米", "坐位体前屈": "坐位体前屈", "立定跳远": "立定跳远",
    "引体向上": "引体向上", "一分钟仰卧起坐": "仰卧起坐",
    "800米跑": "800米", "1000米跑": "1000米",
}
# 标准表里这些项目名与记录里的"测试项"同名
STD_KEY = {
    "肺活量": "肺活量", "50米跑": "50米跑", "坐位体前屈": "坐位体前屈",
    "立定跳远": "立定跳远", "引体向上": "引体向上",
    "一分钟仰卧起坐": "一分钟仰卧起坐", "800米跑": "800米跑", "1000米跑": "1000米跑",
}
INT_ITEMS = {"引体向上", "一分钟仰卧起坐", "800米跑", "1000米跑", "身高", "体重"}
LOWER_BETTER = {"50米跑", "800米跑", "1000米跑"}

ITEMS_OF = {
    "男": ["身高","体重","肺活量","50米跑","坐位体前屈","立定跳远","引体向上","1000米跑"],
    "女": ["身高","体重","肺活量","50米跑","坐位体前屈","立定跳远","一分钟仰卧起坐","800米跑"],
}
HEADER = ["记录号","学号","姓名","性别","测试项","成绩","测试时间"]


def pick_target():
    """按 20/35/35/10 抽目标得分"""
    r = random.random()
    if r < 0.20:
        return random.choice([100, 95, 90])
    if r < 0.55:
        return random.choice([85, 80])
    if r < 0.90:
        return random.choice([78, 76, 74, 72, 70, 68, 66, 64, 62, 60])
    return random.choice([50, 40, 30, 20, 10])


def value_for_score(item, gender, target):
    """反查：想拿到 target 分，成绩应该是多少（加少量噪声）"""
    if item in ("身高", "体重"):
        return None                      # 这两个特殊处理
    key = STD_KEY[item]
    g = "male" if gender == "男" else "female"
    tbl = STD.get(key, {}).get(g, {}).get(GRADE_GROUP)
    if not tbl:
        return None

    # 找目标分对应阈值；表里有 None 的档位就往下找
    thr = tbl.get(str(target))
    lvl = target
    while thr is None and lvl > 10:
        lvl -= 2
        thr = tbl.get(str(lvl))
    if thr is None:
        vals = [v for v in tbl.values() if v is not None]
        if not vals:
            return None
        thr = min(vals) if item in LOWER_BETTER else max(vals)

    # 加噪声：连续项目 ±1.5%，整数项目 ±1
    if item in INT_ITEMS:
        noise = random.choice([0, 0, 0, 1, -1, 2, -2])
        return max(0, int(round(thr + noise)))
    noise = thr * random.uniform(-0.015, 0.015)
    return round(thr + noise, 1)


def body_metrics(gender):
    """身高体重按真实分布生成（配合 BMI 目标）"""
    if gender == "男":
        h = random.gauss(173, 6.0)
    else:
        h = random.gauss(161, 5.5)
    h = max(150, min(195, h))
    # BMI 目标：多数正常，少量超重/低体重
    r = random.random()
    if r < 0.72:
        bmi = random.uniform(18.5, 23.5)       # 正常 → 100分
    elif r < 0.88:
        bmi = random.uniform(24.0, 27.5)       # 超重 → 80分
    elif r < 0.95:
        bmi = random.uniform(17.0, 17.8)       # 低体重 → 80分
    else:
        bmi = random.uniform(28.0, 31.0)       # 肥胖 → 60分
    w = bmi * (h / 100.0) ** 2
    return round(h, 1), round(w, 1)


def clamp_value(item, v):
    """把成绩夹在标准表的极值范围内，避免出现 -1 秒、500 公斤这类值"""
    key = STD_KEY.get(item)
    if not key:
        return round(v, 1)
    node = STD.get(key, {})
    vals = []
    for g in ("male", "female"):
        if g in node:
            for grp in ("g12", "g34"):
                vals += [x for x in node[g].get(grp, {}).values() if x is not None]
    if not vals:
        return round(v, 1)
    lo, hi = min(vals), max(vals)
    v = max(lo, min(hi, v))
    return int(round(v)) if item in INT_ITEMS else round(v, 1)


def next_batch_value(item, prev, gender):
    """第二批次：60% 进步 / 25% 不变 / 15% 退步（基于上一批次真实成绩）"""
    if item in ("身高", "体重"):
        # 身高基本不变；体重小幅波动
        if item == "身高":
            return round(min(195, prev + random.uniform(0, 0.5)), 1)
        return round(max(40, min(110, prev + random.uniform(-2.0, 2.0))), 1)

    # ★ 进步幅度必须按项目分：
    #   50 米全程才 7-11 秒，进步空间只有零点几秒；2-8 秒是 800/1000 米的量级
    DELTA = {
        "50米跑":         (0.10, 0.40),
        "800米跑":        (2.0, 8.0),
        "1000米跑":       (2.0, 8.0),
        "立定跳远":        (3.0, 10.0),
        "肺活量":         (100.0, 400.0),
        "坐位体前屈":       (0.5, 3.0),
        "引体向上":        (1.0, 3.0),
        "一分钟仰卧起坐":    (1.0, 4.0),
    }
    d = DELTA.get(item, (1.0, 3.0))

    r = random.random()
    if r < 0.60:            # 进步
        v = prev - random.uniform(*d) if item in LOWER_BETTER else prev + random.uniform(*d)
    elif r < 0.85:          # 基本不变
        v = prev + random.uniform(-0.3, 0.3) * (d[1] / 2.0)
    else:                   # 退步
        v = prev + random.uniform(*d) if item in LOWER_BETTER else prev - random.uniform(*d)

    return clamp_value(item, v)


def make_time(date_str):
    d = datetime.strptime(date_str, "%Y-%m-%d")
    return (d + timedelta(seconds=random.uniform(0, 9.5 * 3600))).strftime("%Y-%m-%d %H:%M:%S")


def rand_name():
    return random.choice(SURNAMES) + random.choice(GIVEN)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    students = []
    for i in range(N_STUDENTS):
        gender = "男" if i % 2 == 0 else "女"
        students.append({"sid": "2023%06d" % (10101 + i),
                          "name": rand_name(), "gender": gender})

    buffers = {b: {v: [] for v in set(FILE_OF.values())} for b in BATCHES}
    truth = {}
    record_no = 0
    dirty_stats = {k: 0 for k in "ABCDEF"}
    prev = {}

    for bi, batch in enumerate(BATCHES):
        for st in students:
            sid, name, gender = st["sid"], st["name"], st["gender"]

            # 身高体重先生成（BMI 相关）
            h, w = body_metrics(gender)

            for item in ITEMS_OF[gender]:
                record_no += 1
                key = (sid, item)

                # ---------- 取值 ----------
                if item == "身高":
                    v = h
                elif item == "体重":
                    v = w
                elif bi == 0 or key not in prev:
                    v = value_for_score(item, gender, pick_target())
                else:
                    v = next_batch_value(item, prev[key], gender)
                if v is None:
                    v = value_for_score(item, gender, 60) or 0
                if item not in ("身高", "体重"):
                    v = clamp_value(item, v)
                prev[key] = v
                truth["%s|%s|%s" % (sid, batch, item)] = v

                row = [record_no, sid, name, gender, item, v, make_time(batch)]

                # ---------- 5% 脏数据 ----------
                if random.random() < DIRTY_RATE:
                    kind = random.choice("ABCDEF")
                    dirty_stats[kind] += 1
                    if kind == "A":
                        row[5] = ""
                    elif kind == "B":
                        row[5] = 0
                    elif kind == "C":
                        row[5] = random.choice([round(random.uniform(0.5, 3.0), 2),
                                                random.randint(400, 900)])
                    elif kind == "D":
                        row[3] = ""
                    elif kind == "E":
                        row[1] = random.choice(["1", ""])
                    elif kind == "F":
                        buffers[batch][FILE_OF[item]].append(list(row))
                        record_no += 1
                        row = [record_no, sid, name, gender, item,
                               value_for_score(item, gender, pick_target()), make_time(batch)]

                buffers[batch][FILE_OF[item]].append(row)

    # ---------- 写文件 ----------
    print("生成目录:", OUT_DIR)
    for batch in BATCHES:
        d = os.path.join(OUT_DIR, batch)
        os.makedirs(d, exist_ok=True)
        print("\n[%s]" % batch)
        for fname, rows in buffers[batch].items():
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = fname
            ws.append(HEADER)
            for r in rows:
                ws.append(r)
            wb.save(os.path.join(d, fname + ".xlsx"))
            print("  %-16s %4d 行" % (fname + ".xlsx", len(rows)))

    with open(os.path.join(OUT_DIR, "ground_truth.json"), "w", encoding="utf-8") as fp:
        json.dump({"meta": {"students": N_STUDENTS, "batches": BATCHES,
                             "dirty_rate": DIRTY_RATE, "seed": SEED,
                             "note": "key=sid|date|item, value=未污染成绩"},
                    "truth": truth}, fp, ensure_ascii=False, indent=2)

    print("\n脏数据注入:")
    for k, v in dirty_stats.items():
        print("  %s 类: %d 条" % (k, v))
    print("  合计 %d 条" % sum(dirty_stats.values()))
    print("\nground_truth: %d 条" % len(truth))
    print("√ 完成")


if __name__ == "__main__":
    main()