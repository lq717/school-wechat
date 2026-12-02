# -*- coding: utf-8 -*-
r"""
用合成数据的 ground_truth 验证评分正确性。

原理：
  make_synthetic.py 生成数据时，同时记下每个成绩的"真实值"（未被污染）。
  本脚本拿这些真实值，用 agent2 的评分函数独立算一遍分，
  再跟系统实际输出的分数对比。

  只有合成数据能做这个验证 —— 真实数据没有标准答案。

用法：
  python tools\verify_ground_truth.py
  python tools\verify_ground_truth.py --truth <ground_truth.json> --analysis <analysis.json>
"""
import os

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))

import sys, os, json, argparse, importlib.util

sys.path.insert(0, os.path.join(BASE, "libs"))
# 本脚本用 importlib 加载 src 下的 agent2，需要 src/ 在路径里，
# 否则 agent2 里面的 import datasource 会失败。
sys.path.insert(0, os.path.join(BASE, "src"))

DEF_ANA = os.path.join(BASE, "data", "analysis", "analysis.json")
DEF_TRUTH = os.path.join(BASE, "data", "raw_private", "synthetic",
                         "ground_truth.json")


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--truth", default=DEF_TRUTH)
    ap.add_argument("--analysis", default=DEF_ANA)
    ap.add_argument("--std", default=os.path.join(BASE, "data", "standards.json"))
    ap.add_argument("--show", type=int, default=5, help="最多显示几条不一致的例子")
    args = ap.parse_args()

    for p, what in ((args.truth, "ground_truth"), (args.analysis, "analysis"),
                    (args.std, "standards")):
        if not os.path.exists(p):
            print("× 找不到 %s：%s" % (what, p))
            return 1

    with open(args.truth, encoding="utf-8") as fp:
        truth = json.load(fp)["truth"]
    with open(args.analysis, encoding="utf-8") as fp:
        ana = json.load(fp)
    with open(args.std, encoding="utf-8") as fp:
        std = json.load(fp)

    a2 = load_module(os.path.join(BASE, "src", "agent2.py"), "agent2")

    # 学号+日期 -> 学生记录
    idx = {(s["学号"], s["测试日期"]): s for s in ana["students"]}

    checked = matched = mismatched = 0
    examples = []
    skipped_nan = 0

    for key, clean_value in truth.items():
        parts = key.split("|")
        if len(parts) != 3:
            continue
        sid, date, item = parts
        stu = idx.get((sid, date))
        if not stu:
            continue
        detail = stu["明细"].get(item)
        if not detail or detail["score"] is None:
            continue

        gender = "male" if stu["性别"] == "男" else "female"
        expect, _ = a2.score_one(item, clean_value, gender,
                                 stu.get("年级组", "g12"), std)
        if expect is None:
            continue

        actual_value = detail["value"]
        if actual_value is None:
            skipped_nan += 1
            continue

        checked += 1
        # 只有"系统实际采用的成绩"和真值一致时才可比对
        # （不一致说明这条被脏数据污染了，属于预期的跳过）
        if abs(actual_value - clean_value) < 1e-6:
            if expect == detail["score"]:
                matched += 1
            else:
                mismatched += 1
                if len(examples) < args.show:
                    examples.append((sid, date, item, clean_value,
                                     expect, detail["score"]))
        else:
            skipped_nan += 1

    print("=" * 60)
    print("ground_truth 对答案")
    print("=" * 60)
    print("真值条目：      %d" % len(truth))
    print("可比对的项目数：%d" % checked)
    print("成绩与真值一致且得分一致：%d" % matched)
    print("得分不一致：    %d" % mismatched)
    print("跳过（被脏数据污染/无对应）：%d" % skipped_nan)
    print()
    if matched + mismatched == 0:
        print("[!] 没有可比对的项。请确认 analysis.json 与 ground_truth.json 是同一批数据。")
        return 1
    rate = matched * 100.0 / (matched + mismatched)
    print("一致性：%.2f%%" % rate)
    if examples:
        print()
        print("不一致的例子：")
        for e in examples:
            print("  学号=%s 日期=%s 项目=%s 真值=%s 期望=%s 实际=%s" % e)
    print()
    if mismatched == 0:
        print("√ 评分逻辑与标准答案完全一致")
        return 0
    print("× 存在不一致，请检查评分逻辑")
    return 1


if __name__ == "__main__":
    sys.exit(main())