# -*- coding: utf-8 -*-
r"""
导出「待人工审核」清单

老师的要求：数据异常和缺失信息不要自动处理，单独导出来，后期人工核对。

输出：
  output\待审核_记录明细.xlsx
      Sheet1 记录明细   —— 逐条列出有问题的记录 + 同项同性别统计 + 空白审核列
      Sheet2 学生信息待补 —— 每个学生一行，年级等字段留空待填
      Sheet3 说明         —— 怎么用这张表 + 本次统计
  output\待审核_记录明细.csv   （Excel 打不开时的备份）

================================================================
★ 关键修正：离群度（z 值）必须按「项目 + 性别」分组计算
----------------------------------------------------------------
原实现用「测试项」单一维度算均值和标准差，把男女混在一起。
但男女成绩差异极大（50 米男生 7-9 秒、女生 8-11 秒），
混在一起算的结果是：女生会被系统性地判成「离群」，
而真正离群的男生反而不显眼。

现在改成：先按 (测试项, 性别) 分组算统计量，再算每个人的 z 值。
性别缺失的记录，退回按「测试项」单一维度算，并在表里标注。
================================================================
"""

import sys
import os
import json
from datetime import datetime

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
import pandas as pd

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
LONG_CSV = os.path.join(BASE, "data", "clean", "clean_long.csv")
WIDE_CSV = os.path.join(BASE, "data", "clean", "clean_wide.csv")
OUTDIR   = os.path.join(BASE, "output")
OUT_XLSX = os.path.join(OUTDIR, "待审核_记录明细.xlsx")
OUT_CSV  = os.path.join(OUTDIR, "待审核_记录明细.csv")

# 离群阈值：|z| 超过这个值标记为「离群」
Z_THRESHOLD = 2.0


# ================================================================
#  统计量：按 (项目, 性别) 分组
# ================================================================
def build_stats(df):
    """算每个 (测试项, 性别) 组合的 均值/标准差/中位数/样本数。

    只用「成绩可转成数字」的记录来算统计量（NaN 不参与）。
    返回两个字典：
      by_sex  : {(项目, 性别): stats}
      by_proj : {项目: stats}       ← 性别缺失时退回用这个
    """
    d = df.copy()
    d["成绩"] = pd.to_numeric(d["成绩"], errors="coerce")
    d = d[d["成绩"].notna()]

    def agg(group_cols):
        out = {}
        for key, g in d.groupby(group_cols):
            if not isinstance(key, tuple):
                key = (key,)
            out[key] = {
                "mean": float(g["成绩"].mean()),
                "std": float(g["成绩"].std()) if len(g) > 1 else 0.0,
                "median": float(g["成绩"].median()),
                "count": int(len(g)),
            }
        return out

    by_sex = agg(["测试项", "性别"])
    by_proj = agg(["测试项"])
    return by_sex, by_proj


def pick_stats(proj, sex, by_sex, by_proj):
    """取该条记录应该对照的统计量：优先 (项目,性别)，退而 (项目)。"""
    s = by_sex.get((proj, sex))
    if s and s["count"] >= 2:
        return s, "同项目同性别"
    s2 = by_proj.get((proj,))
    if s2 and s2["count"] >= 2:
        return s2, "同项目(性别缺失或样本不足)"
    return None, "无参照"


# ================================================================
#  Sheet1：记录明细
# ================================================================
def build_record_sheet(long_df):
    df = long_df.copy()

    # 列可能不存在（老版本 clean_long.csv 没有 _warnings），先补空列
    for col in ("_issues", "_warnings", "_source_file", "_source_row",
                "_conv_note", "_suspect_note", "_raw_score"):
        if col not in df.columns:
            df[col] = ""
    df["_issues"] = df["_issues"].fillna("").astype(str)
    df["_warnings"] = df["_warnings"].fillna("").astype(str)

    bad = df[(df["_issues"].str.strip() != "") |
             (df["_warnings"].str.strip() != "")].copy()

    by_sex, by_proj = build_stats(df)

    # 逐条算 z 值（按性别分组的统计量）
    zooms, refs, means, medians, counts = [], [], [], [], []
    for _, r in bad.iterrows():
        proj = str(r.get("测试项", "")).strip()
        sex = str(r.get("性别", "")).strip()
        try:
            v = float(r.get("成绩"))
        except (TypeError, ValueError):
            zooms.append(None); refs.append("成绩非数值")
            means.append(None); medians.append(None); counts.append(0)
            continue
        st, how = pick_stats(proj, sex, by_sex, by_proj)
        if not st or not st["std"]:
            zooms.append(None); refs.append(how)
            means.append(round(st["mean"], 2) if st else None)
            medians.append(round(st["median"], 2) if st else None)
            counts.append(st["count"] if st else 0)
            continue
        zooms.append(round((v - st["mean"]) / st["std"], 2))
        refs.append(how)
        means.append(round(st["mean"], 2))
        medians.append(round(st["median"], 2))
        counts.append(st["count"])

    bad["偏离度(z)"] = zooms
    bad["参照口径"] = refs
    bad["同项均值"] = means
    bad["同项中位数"] = medians
    bad["同项样本数"] = counts
    bad["是否离群"] = [
        "是" if (z is not None and not pd.isna(z) and abs(z) >= Z_THRESHOLD) else ""
        for z in bad["偏离度(z)"]
    ]

    # 类别：有 issues 判无效，只有 warnings 仍计入
    bad["类别"] = ["异常（已判无效）" if s.strip() else "警告（仍计入统计）"
                   for s in bad["_issues"]]

    # 建议处理
    def suggest(row):
        iss = row["_issues"]
        wrn = row["_warnings"]
        tips = []
        if "成绩格式错误" in iss:
            tips.append("确认原始值是否误填（如'免测''--'）")
        elif "成绩缺失" in iss:
            tips.append("确认是否缺考、是否漏录")
        if "超范围" in iss:
            tips.append("核对原始记录，判断是测量误差还是真实成绩")
        if "成绩<=0" in iss:
            tips.append("确认是缺考还是真实 0 分（如引体向上 0 个）")
        if "性别异常" in iss:
            tips.append("补填正确性别")
        if "学号不完整" in iss:
            tips.append("补全学号")
        if "姓名为空" in iss:
            tips.append("补填姓名")
        if "未知项目" in iss:
            tips.append("确认项目名称是否规范")
        if "单位已自动换算" in wrn:
            tips.append("确认自动换算是否正确（原始值见「原始成绩」列）")
        if "单位存疑" in wrn:
            tips.append("确认单位：原始值见「原始成绩」列，换算说明见「存疑说明」列")
        if "性别项目矛盾" in wrn:
            tips.append("确认项目名称是否录错（如 1000 米录成 800 米）")
        return "；".join(tips)

    # ★ 空表要单独处理：
    #   bad 为空时 bad.apply(suggest, axis=1) 返回的是**空 DataFrame**（不是空 Series），
    #   赋给单列会抛 ValueError: Cannot set a DataFrame with multiple columns
    #   to the single column。这是 pandas 的经典坑，边界测试里 7 个用例全踩了。
    if len(bad):
        bad["建议处理"] = bad.apply(suggest, axis=1)
    else:
        bad["建议处理"] = pd.Series(dtype=object)
    bad["人工审核结论"] = ""      # 留空给人填
    bad["审核备注"] = ""          # 留空给人填

    # ---- 排序：异常优先，其次 |z| 从大到小（最可疑的排最前）----
    bad["_sev"] = bad["类别"].map({"异常（已判无效）": 0, "警告（仍计入统计）": 1}).fillna(2)
    bad["_absz"] = bad["偏离度(z)"].apply(
        lambda z: abs(z) if (z is not None and not pd.isna(z)) else -1)
    bad = bad.sort_values(["_sev", "_absz"], ascending=[True, False])

    cols = ["记录号", "学号", "姓名", "性别", "测试项", "_raw_score", "成绩", "测试时间",
            "_source_file", "_source_row", "类别", "_issues", "_warnings",
            "_conv_note", "_suspect_note",
            "同项均值", "同项中位数", "同项样本数", "参照口径",
            "偏离度(z)", "是否离群", "建议处理", "人工审核结论", "审核备注"]
    cols = [c for c in cols if c in bad.columns]
    bad = bad[cols].rename(columns={
        "_source_file": "来源文件", "_source_row": "原始行号",
        "_raw_score": "原始成绩", "_conv_note": "换算说明", "_suspect_note": "存疑说明",
        "_issues": "问题详情", "_warnings": "警告详情"})

    bad.insert(0, "序号", range(1, len(bad) + 1))
    return bad


# ================================================================
#  Sheet2：学生信息待补
# ================================================================
def build_student_sheet(wide_df):
    s = wide_df.copy()
    proj_cols = [c for c in ("BMI", "身高", "体重", "肺活量", "50米跑", "800米跑",
                             "1000米跑", "坐位体前屈", "立定跳远", "引体向上",
                             "一分钟仰卧起坐") if c in s.columns]

    out = pd.DataFrame({
        "学号": s.get("学号", ""),
        "姓名": s.get("姓名", ""),
        "性别": s.get("性别", ""),
        "测试日期": s.get("测试日期", ""),
        "已测项目数": s[proj_cols].notna().sum(axis=1) if proj_cols else 0,
    })
    # 留空待填
    out["年级(待填)"] = ""
    out["真实学号(待填)"] = ""
    out["备注"] = ""
    return out


# ================================================================
#  Sheet3：说明
# ================================================================
def build_notes_sheet(rec, stu, long_df, kinds):
    n_total = len(long_df)
    n_bad = len(rec)
    n_exc = int((rec["类别"] == "异常（已判无效）").sum()) if n_bad else 0
    n_warn = int((rec["类别"] == "警告（仍计入统计）").sum()) if n_bad else 0
    n_out = int((rec["是否离群"] == "是").sum()) if n_bad else 0

    rows = [
        ["这张表是什么", ""],
        ["", "由体测数据分析系统自动生成，列出所有被判为「异常」或「有警告」的原始记录，"],
        ["", "供人工逐条核对。系统不会删除这些数据，只做标记。"],
        ["", ""],
        ["生成时间", datetime.now().strftime("%Y-%m-%d %H:%M:%S")],
        ["原始记录总数", n_total],
        ["待审核记录数", "%d（占 %.1f%%）" % (n_bad, n_bad * 100.0 / max(1, n_total))],
        ["  其中 异常（已判无效）", n_exc],
        ["  其中 警告（仍计入统计）", n_warn],
        ["  其中 判定为离群(|z|≥%.0f)" % Z_THRESHOLD, n_out],
        ["待补信息学生数", len(stu)],
        ["", ""],
        ["各页怎么用", ""],
        ["记录明细", "每一行是一条被判定异常/有警告的原始记录，按严重程度排序"],
        ["学生信息待补", "每个学生一行；「年级」「真实学号」为空，请按人补填"],
        ["", ""],
        ["各列含义", ""],
        ["来源文件 / 原始行号", "这条数据来自哪个原始 Excel、第几行，方便直接跳回去核对"],
        ["类别", "异常=已判无效不进统计；警告=仍计入统计但需确认"],
        ["问题详情", "触发「异常」的具体原因（超范围/格式错误/性别异常/学号不完整/姓名为空）"],
        ["警告详情", "不判无效但需确认的情况（如性别与项目不符）"],
        ["同项均值 / 中位数 / 样本数", "用来判断这条成绩在同类数据里是否离谱"],
        ["参照口径", "该统计量按什么口径算的：同项目同性别 / 同项目(性别缺失或样本不足)"],
        ["偏离度(z)", "(本人成绩 - 同项均值) / 同项标准差。绝对值越大越离群"],
        ["是否离群", "|z| ≥ %.0f 标记为「是」，一般意味着偏离群体 2 个标准差以上" % Z_THRESHOLD],
        ["建议处理", "系统给的初步建议，仅供参考，最终由人决定"],
        ["人工审核结论 / 审核备注", "★ 请在这里填写：这条数据 保留 / 修正为X / 剔除"],
        ["", ""],
        ["重要提醒", ""],
        ["", "1. 偏离度按「项目 + 性别」分组计算，因为男女成绩基准差别很大，"],
        ["", "   混在一起算会把女生系统性判成离群。"],
        ["", "2. 判为「离群」不等于数据错误——有些人就是练得好或身体条件特殊，"],
        ["", "   需要结合实际（缺考、伤病、测量误差）判断。"],
        ["", "3. 异常记录已从分析中排除，但原始数据完整保留，随时可回溯。"],
        ["", ""],
        ["本次问题类型分布（异常类）", ""],
    ]
    for k, v in sorted(kinds.items(), key=lambda x: -x[1]):
        rows.append(["  " + k, v])

    return pd.DataFrame(rows, columns=["项目", "说明"])


# ================================================================
def main():
    if not os.path.exists(LONG_CSV):
        print("× 找不到长表：%s" % LONG_CSV)
        print("  请先运行 src\\agent1.py")
        return 1
    if not os.path.exists(WIDE_CSV):
        print("× 找不到宽表：%s" % WIDE_CSV)
        print("  请先运行 src\\agent1.py")
        return 1

    long_df = pd.read_csv(LONG_CSV, encoding="utf-8-sig",
                          dtype={"学号": str, "记录号": str})
    wide_df = pd.read_csv(WIDE_CSV, encoding="utf-8-sig", dtype={"学号": str})

    rec = build_record_sheet(long_df)
    stu = build_student_sheet(wide_df)

    # 问题类型统计
    kinds = {}
    for s in rec["问题详情"].fillna("").astype(str):
        for one in s.split("; "):
            if one.strip():
                k = one.split("(")[0]
                kinds[k] = kinds.get(k, 0) + 1

    os.makedirs(OUTDIR, exist_ok=True)
    from openpyxl.utils import get_column_letter

    with pd.ExcelWriter(OUT_XLSX, engine="openpyxl") as w:
        rec.to_excel(w, sheet_name="记录明细", index=False)
        stu.to_excel(w, sheet_name="学生信息待补", index=False)
        notes = build_notes_sheet(rec, stu, long_df, kinds)
        notes.to_excel(w, sheet_name="说明", index=False, header=False)

        for sheet_name, frame, wide_cols in (
            ("记录明细", rec, ["问题详情", "警告详情", "建议处理"]),
            ("学生信息待补", stu, []),
        ):
            ws = w.sheets[sheet_name]
            for i, col in enumerate(frame.columns, start=1):
                if col in wide_cols:
                    width = 42
                else:
                    try:
                        mx = int(frame[col].astype("string").fillna("").str.len().max())
                    except (ValueError, TypeError):
                        mx = 10
                    width = max(10, min(30, mx + 2))
                ws.column_dimensions[get_column_letter(i)].width = width
            ws.freeze_panes = "A2"
            # 表头加粗
            from openpyxl.styles import Font
            for cell in ws[1]:
                cell.font = Font(bold=True)

        # 说明页列宽
        ws = w.sheets["说明"]
        ws.column_dimensions["A"].width = 30
        ws.column_dimensions["B"].width = 78

    rec.to_csv(OUT_CSV, index=False, encoding="utf-8-sig")

    print("待审核记录: %d 条 / 总记录 %d 条" % (len(rec), len(long_df)))
    print("待补信息学生: %d 人" % len(stu))
    print()
    if len(rec):
        print("按类别:")
        print(rec["类别"].value_counts().to_string())
        print()
        print("按问题类型:")
        for k, v in sorted(kinds.items(), key=lambda x: -x[1]):
            print("  %-24s %d" % (k, v))
        print()
        print("离群记录（|z| ≥ %.0f）: %d 条" % (Z_THRESHOLD, int((rec["是否离群"] == "是").sum())))
    else:
        print("（没有需要审核的记录）")
    print()
    print("已写入:")
    print("  " + OUT_XLSX)
    print("  " + OUT_CSV)
    return 0


if __name__ == "__main__":
    sys.exit(main())
