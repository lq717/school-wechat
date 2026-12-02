# -*- coding: utf-8 -*-
r"""
输入自检 · 跑之前先看数据能不能吃下

用途：
  ① 造/拿到一批 Excel 后，先自检，别等跑完几分钟才发现格式不对
  ② 学校真给数据前，让他们自己跑一遍，省得来回传文件
  ③ 出问题时定位是「数据问题」还是「代码问题」

它做的事：
  · 列名能不能被识别（走 field_aliases.json 的映射规则）
  · 必需字段齐不齐
  · 单位/时间格式能不能解析
  · 会判多少条无效、都是什么原因
  · 给出「可以跑 / 需要改」的结论

它不做的事：
  · 不写任何文件（只读 + 内存里算）
  · 不影响已有结果

用法：
  python tools\check_input.py --dir "数据目录"
  python tools\check_input.py --file "某个.xlsx"
"""

import os
import sys
import glob
import argparse

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))

import ingest
import agent1


def human_size(n):
    if n < 1024:
        return "%d B" % n
    if n < 1024 * 1024:
        return "%.0f KB" % (n / 1024.0)
    return "%.1f MB" % (n / 1024.0 / 1024.0)


def check_dir(raw_dir):
    tpl = ingest.load_templates()

    # ---- ① 找文件 ----
    files = []
    for ext in (".xls", ".xlsx", ".csv"):
        files += glob.glob(os.path.join(raw_dir, "**", "*" + ext), recursive=True)
    files = sorted(set(files))

    print("=" * 70)
    print("输入自检")
    print("=" * 70)
    print("目录：%s" % raw_dir)
    print("文件：%d 个" % len(files))
    print()

    if not files:
        print("× 这个目录下没有 .xls / .xlsx / .csv 文件。")
        print("  注意：目录是递归扫描的，子目录也会看。")
        return 2

    # ---- ② 逐个看列名 ----
    print("【文件清单】")
    print("  %-38s %8s %10s  %s" % ("文件", "行数", "列数", "大小"))
    for f in files:
        try:
            df = ingest.read_excel_any(f)
            print("  %-38s %8d %10d  %s"
                  % (os.path.basename(f)[:38], len(df), len(df.columns),
                     human_size(os.path.getsize(f))))
        except Exception as e:
            print("  %-38s  × 读取失败：%s" % (os.path.basename(f)[:38], e))
    print()

    # ---- ③ 走真接入流程（只读，不写文件）----
    print("【接入与映射】")
    try:
        long, rep = ingest.ingest_dir(raw_dir, tpl)
    except Exception as e:
        print("× 接入失败：%s" % e)
        return 2

    print(rep.summary())
    print()

    # ---- ④ 校验预演（复用 agent1 的真实逻辑）----
    print("【校验预演】")
    try:
        typed = agent1.s2_types(long)
        validated, kinds = agent1.s3_validate(typed, tpl)
    except Exception as e:
        print("× 校验失败：%s" % e)
        return 2
    print()

    n_all = len(validated)
    n_ok = int((validated["is_valid"] == True).sum())
    n_warn = int(validated["_warnings"].astype("string").fillna("").str.strip().ne("").sum())
    n_stu = validated["学号"].nunique() if "学号" in validated.columns else 0

    # ---- ⑤ 结论 ----
    print("=" * 70)
    print("结论")
    print("=" * 70)
    print("  记录数：      %d" % n_all)
    print("  有效记录：    %d（%.1f%%）" % (n_ok, n_ok * 100.0 / max(1, n_all)))
    print("  无效记录：    %d" % (n_all - n_ok))
    print("  带警告：      %d" % n_warn)
    print("  涉及学生：    %d 人" % n_stu)
    print()

    if rep.missing_fields:
        print("  × 缺必需字段：%s" % "、".join(rep.missing_fields))
        print("    → 在 data/templates/field_aliases.json 里把实际的列名加进去")
        print()
        print("  不能跑。")
        return 1

    if rep.columns_unknown:
        print("  [!] 有未识别的列：%s" % "、".join(rep.columns_unknown[:8]))
        print("    这些列会被忽略。如果需要用，加到 field_aliases.json")
        print()

    if n_ok == 0:
        print("  × 一条有效记录都没有，跑下去也没结果。")
        print("    看上面的问题类型分布，先修数据。")
        return 1

    rate = n_ok * 100.0 / max(1, n_all)
    if rate >= 95:
        print("  √ 可以跑。数据干净。")
    elif rate >= 80:
        print("  √ 可以跑，但有 %d 条会被判无效（%.1f%%）。" % (n_all - n_ok, 100 - rate))
        print("    完整清单会导出到 output\\待审核_记录明细.xlsx")
    else:
        print("  [!] 可以跑，但 %.1f%% 的记录有问题，建议先看看是不是格式没对上。" % (100 - rate))
        print("    先跑一次，看 output\\cleaning_report.txt 里的问题类型分布。")

    print()
    print("跑的命令：")
    print('  $env:FITNESS_RAW_DIR = "%s"' % raw_dir)
    print("  D:\\PYTHON\\python.exe src\\agent0_router.py \"全流程跑一遍\"")
    return 0


def check_file(path):
    """单文件检查：只看列名和映射，不合并"""
    tpl = ingest.load_templates()
    print("=" * 70)
    print("输入自检（单文件）")
    print("=" * 70)
    print("文件：%s" % path)
    print()

    try:
        df = ingest.read_excel_any(path)
    except Exception as e:
        print("× 读取失败：%s" % e)
        return 2

    print("行数：%d   列数：%d" % (len(df), len(df.columns)))
    print()
    print("原始列名：")
    for i, c in enumerate(df.columns, 1):
        print("  %2d. %r" % (i, str(c)))
    print()

    rep = ingest.IngestReport()
    df.columns = [str(c).strip() for c in df.columns]
    mapped = ingest.map_columns(df, tpl, rep)

    print("映射结果：")
    for orig, std in sorted(rep.columns_mapped.items(), key=lambda x: x[1]):
        mark = "" if orig == std else "  ← 改名"
        print("  %-22r → %s%s" % (orig, std, mark))
    if rep.columns_ignored:
        print("  忽略（敏感/无用）：%s" % "、".join(rep.columns_ignored))
    if rep.columns_unknown:
        print("  [!] 未识别：%s" % "、".join(rep.columns_unknown))
    print()

    print("映射后列：%s" % "、".join(map(str, mapped.columns)))
    if rep.missing_fields:
        print("× 缺必需字段：%s" % "、".join(rep.missing_fields))
        return 1
    print("√ 必需字段齐全")
    print()
    print("前 3 行：")
    print(mapped.head(3).to_string())
    return 0


def main():
    ap = argparse.ArgumentParser(description="输入自检：跑之前先看数据能不能吃下")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--dir", help="数据目录（递归扫描）")
    g.add_argument("--file", help="单个文件")
    args = ap.parse_args()

    if args.dir:
        if not os.path.isdir(args.dir):
            print("× 目录不存在：%s" % args.dir)
            return 2
        return check_dir(args.dir)
    return check_file(args.file)


if __name__ == "__main__":
    sys.exit(main())
