# -*- coding: utf-8 -*-
r"""
Agent1 · 数据清洗格式化
================================================================
链路位置：原始 Excel → 【本模块】→ 清洗后的宽表 → Agent2 评分

本模块负责《产品规划》5.2 / 6.2「第二阶段：数据清洗与标准化」中的：

    · 统一数据接入（读多种格式，走 ingest.py 的模板化映射）
    · 质量校验（必填、类型、范围、重复、归属关系）
    · 异常数据处理（只标记不删除，全部导出待人工审核）
    · 结果可追溯（每条记录保留来源文件 + 原始行号 + 原始成绩）

四步流程：
  s1 接入（ingest 模板化）  →  s2 类型转换  →  s3 校验  →  s4 透视
================================================================
校验规则全部来自 data/templates/validation_rules.json
改阈值 / 加减项目 / 调性别归属，都不用改本文件。
================================================================
"""

import sys
import os
import json
import time
from datetime import datetime

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np
import pandas as pd

import ingest
from ingest import load_templates, IngestReport

# ---------------- 路径 ----------------
# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
DIR_CLEAN = os.path.join(BASE, "data", "clean")
DIR_OUT   = os.path.join(BASE, "output")

# 默认数据目录：不写死某个机器的路径。
# 没设环境变量时留空，s1_ingest 会给出明确的错误提示。
DEFAULT_RAW_DIR = ""
RAW_DIR = os.environ.get("FITNESS_RAW_DIR", DEFAULT_RAW_DIR)

# 透视后项目列的标准顺序（仅影响显示顺序，不影响计算）
PROJECT_ORDER = ["身高", "体重", "肺活量", "50米跑", "800米跑", "1000米跑",
                 "坐位体前屈", "立定跳远", "引体向上", "一分钟仰卧起坐"]


class CleanError(Exception):
    """清洗过程中可以明确告知用户的错误"""


# ================================================================
#  s1：模板化接入
# ================================================================
def s1_ingest(raw_dir=None):
    """调用 ingest 模块做模板化读取 + 字段映射 + 单位转换 + 时间解析。"""
    raw_dir = raw_dir or RAW_DIR

    tpl = load_templates()

    # ★ 通过适配器读数据，而不是直接调 ingest。
    #   本地跑（FITNESS_SOURCE=dir）就走目录，
    #   服务器上设 FITNESS_SOURCE=pg 就走数据库，上层逻辑一行都不用改。
    #
    #   注意：**不要在这里自己检查目录是否存在** ——
    #   那是 DirectorySource 的职责。提前检查的话，
    #   走 pg 模式时会被"目录不存在"拦住，根本到不了适配器。
    #   （实测踩过：设了 FITNESS_SOURCE=pg 仍然报"没有指定数据目录"。）
    import datasource
    src_obj = datasource.make_source(path=raw_dir)
    ok, msg = src_obj.check()
    if not ok:
        raise CleanError(msg)
    try:
        long, report = src_obj.load(tpl)
    except NotImplementedError as e:
        # 「还没实现」是我们主动抛的说明，不是程序出错，
        # 别让它变成一大段 traceback 吓人。
        raise CleanError(str(e))

    if report.missing_fields:
        raise CleanError(
            "源数据缺少必需字段：%s\n"
            "  标准模型要求的必需字段：%s\n"
            "  实际读到的列：%s\n"
            "  请检查：① 表头是否在第 1 行  ② 列名是否需要加入 "
            "data/templates/field_aliases.json"
            % ("、".join(report.missing_fields),
               "、".join(tpl.required_fields),
               "、".join(long.columns)))

    if report.errors:
        print("  [s1] [!] 有 %d 个文件读取异常，已跳过：" % len(report.errors))
        for e in report.errors[:5]:
            print("       %s" % e)

    print("  [s1] 接入完成：%d 个文件 → %d 条记录" % (len(report.files), len(long)))
    return long, report, tpl, raw_dir


# ================================================================
#  s2：类型转换
# ================================================================
def s2_types(long):
    """成绩转数字。ingest 已做单位换算，这里只负责把字符串变成数值。

    转换失败的原因记在 _type_issue：
      True  = 原值不是空，但转不成数字（格式错误）
      False = 原值本来就是空（没填/缺考）
    """
    df = long.copy()

    if "_raw_score" not in df.columns:
        df["_raw_score"] = df["成绩"].astype("string").fillna("")

    raw = df["_raw_score"].astype("string").fillna("")
    df["成绩"] = pd.to_numeric(df["成绩"], errors="coerce")

    if "记录号" in df.columns:
        df["记录号"] = pd.to_numeric(df["记录号"], errors="coerce").astype("Int64")

    # 转换失败且原始值不是空 → 格式错误
    df["_type_issue"] = df["成绩"].isna() & raw.str.strip().ne("") & raw.str.strip().str.lower().ne("nan")

    n_nan = int(df["成绩"].isna().sum())
    n_type = int(df["_type_issue"].sum())
    print("  [s2] 成绩转数字：%d 条非数值（格式错误 %d 条、本来为空 %d 条）"
          % (n_nan, n_type, n_nan - n_type))

    if n_type:
        vc = raw[df["_type_issue"]].str.strip()
        vc = vc[vc != ""]
        if len(vc):
            print("       格式错误的原值（前 10 种）：")
            for k, v in vc.value_counts().head(10).items():
                print("         %-20r %d 条" % (k, v))
    return df


# ================================================================
#  s3：校验
# ================================================================
def s3_validate(df, tpl):
    """逐条检查，产出 _issues / _warnings / is_valid。

    所有规则来自 validation_rules.json：
      ranges / zero_is_valid / min_sid_length / gender_project_map / required_fields

    实现上先取成 numpy 数组再遍历，比 df.apply(axis=1) 快 3-5 倍，
    也不依赖 apply(result_type="expand") 的列位置索引。
    """
    v = tpl.validation
    ranges = {k: tuple(x) for k, x in (v.get("ranges") or {}).items()}
    zero_ok = set(v.get("zero_is_valid") or [])
    min_sid = int(v.get("min_sid_length", 8))
    gmap = v.get("gender_project_map") or {}
    male_only = set(gmap.get("male_only") or [])
    female_only = set(gmap.get("female_only") or [])
    valid_sex = {"男", "女"}

    n = len(df)

    def col(name, default=""):
        if name in df.columns:
            return df[name].to_numpy()
        return np.array([default] * n, dtype=object)

    proj_arr = np.array([str(x).strip() for x in col("测试项")], dtype=object)
    score_arr = pd.to_numeric(df["成绩"], errors="coerce").to_numpy()
    sex_arr = np.array([str(x).strip() for x in col("性别")], dtype=object)
    sid_arr = np.array([str(x).strip() for x in col("学号")], dtype=object)
    name_arr = np.array([str(x).strip() for x in col("姓名")], dtype=object)
    raw_arr = np.array([str(x) for x in col("_raw_score")], dtype=object)
    conv_arr = np.array([str(x).strip() for x in col("_conv_note")], dtype=object)
    susp_arr = np.array([str(x).strip() for x in col("_suspect_note")], dtype=object)
    type_arr = np.array([bool(x) for x in col("_type_issue", False)], dtype=bool)

    issues_out = [""] * n
    warns_out = [""] * n
    n_valid = 0

    for i in range(n):
        proj = proj_arr[i]
        score = score_arr[i]
        sex = sex_arr[i]
        sid = sid_arr[i]
        name = name_arr[i]

        issues = []
        warns = []

        # ---- ① 成绩 ----
        if score is None or (isinstance(score, float) and np.isnan(score)):
            if type_arr[i]:
                issues.append("成绩格式错误(%s)" % raw_arr[i][:20])
            else:
                issues.append("成绩缺失")
        else:
            rng = ranges.get(proj)
            if rng is None:
                issues.append("未知项目(%s)" % proj)
            else:
                lo, hi = rng
                if not (lo <= score <= hi):
                    issues.append("超范围(%s=%g, 合理%g~%g)" % (proj, score, lo, hi))
                elif score <= 0 and proj not in zero_ok:
                    issues.append("成绩<=0(疑缺考)")

        # ---- ② 性别 ----
        if sex not in valid_sex:
            issues.append("性别异常(%r)" % sex)

        # ---- ③ 学号 ----
        if len(sid) < min_sid:
            issues.append("学号不完整(%r)" % sid)

        # ---- ④ 姓名 ----
        if not name or name.lower() == "nan":
            issues.append("姓名为空")

        # ---- ⑤ 单位被自动换算过 / 单位存疑（都不判无效，但要人确认）----
        if conv_arr[i] and conv_arr[i].lower() != "nan":
            warns.append("单位已自动换算(%s)" % conv_arr[i][:60])
        if susp_arr[i] and susp_arr[i].lower() != "nan":
            warns.append("单位存疑(%s)" % susp_arr[i][:60])

        # ---- ⑥ 性别与项目是否匹配（警告）----
        if proj in male_only and sex == "女":
            warns.append("性别项目矛盾(%s应为男生项目)" % proj)
        if proj in female_only and sex == "男":
            warns.append("性别项目矛盾(%s应为女生项目)" % proj)

        if issues:
            issues_out[i] = "; ".join(issues)
        else:
            n_valid += 1
        if warns:
            warns_out[i] = "; ".join(warns)

    df = df.copy()
    df["_issues"] = issues_out
    df["_warnings"] = warns_out
    df["is_valid"] = (df["_issues"] == "")

    print("  [s3] 有效 %d / %d，问题记录 %d 条" % (n_valid, n, n - n_valid))

    kinds = {}
    for s in issues_out:
        if not s:
            continue
        for one in s.split("; "):
            kinds[one.split("(")[0]] = kinds.get(one.split("(")[0], 0) + 1
    if kinds:
        print("       问题类型分布：")
        for k, cnt in sorted(kinds.items(), key=lambda x: -x[1]):
            print("         %-18s %d" % (k, cnt))
    return df, kinds


# ================================================================
#  s4：透视（长 → 宽）
# ================================================================
def s4_pivot(df, tpl):
    """一个学生一次体测一行，每个测试项目一列。只保留有效记录。"""
    lower_better = set(k for k, meta in tpl.standard_items.items()
                       if meta.get("direction") == "lower_better")

    ok = df[df["is_valid"]].copy()
    ok["_date"] = ok["测试时间"].astype("string").fillna("").str[:10]

    # 同一学生同一项目多条记录（补测/重测）→ 按策略去重
    #   best  （默认）取最优：跑步取最小、其余取最大
    #   latest        取最后一次（按测试时间）
    #   first         取第一次
    strategy = str(tpl.validation.get("dedup_strategy") or "best").lower()
    before = len(ok)
    if strategy == "best":
        # 技巧：成绩 × 方向系数（跑步 +1、其余 -1），统一升序取第一条
        ok["_signed"] = ok["成绩"] * ok["测试项"].map(
            lambda p: 1 if p in lower_better else -1)
        ok = ok.sort_values(["学号", "_date", "测试项", "_signed"])
        ok = ok.drop_duplicates(subset=["学号", "_date", "测试项"], keep="first")
        strategy_desc = "取最优（跑步取最小，其余取最大）"
    elif strategy == "latest":
        ok = ok.sort_values(["学号", "_date", "测试项", "测试时间"])
        ok = ok.drop_duplicates(subset=["学号", "_date", "测试项"], keep="last")
        strategy_desc = "取最后一次测量"
    elif strategy == "first":
        ok = ok.sort_values(["学号", "_date", "测试项", "测试时间"])
        ok = ok.drop_duplicates(subset=["学号", "_date", "测试项"], keep="first")
        strategy_desc = "取第一次测量"
    else:
        ok = ok.sort_values(["学号", "_date", "测试项", "测试时间"])
        ok = ok.drop_duplicates(subset=["学号", "_date", "测试项"], keep="last")
        strategy_desc = "未知策略 %r，退回取最后一次" % strategy
    dropped = before - len(ok)

    wide = ok.pivot_table(
        index=["学号", "_date"],
        columns="测试项",
        values="成绩",
        aggfunc="last",
    ).reset_index()
    wide.columns.name = None

    attrs = ok.groupby(["学号", "_date"], as_index=False).agg(
        姓名=("姓名", "first"),
        性别=("性别", "first"),
        记录数=("成绩", "size"),
    )

    conflict = ok.groupby("学号").agg(
        姓名数=("姓名", "nunique"),
        性别数=("性别", "nunique"),
    )
    n_conflict = int(((conflict["姓名数"] > 1) | (conflict["性别数"] > 1)).sum())

    wide = attrs.merge(wide, on=["学号", "_date"], how="left")
    wide = wide.rename(columns={"_date": "测试日期"})

    front = [c for c in ["学号", "姓名", "性别", "测试日期", "记录数"] if c in wide.columns]
    proj_cols = [c for c in PROJECT_ORDER if c in wide.columns]
    other = [c for c in wide.columns if c not in front and c not in proj_cols]
    wide = wide[front + proj_cols + other]

    if "身高" in wide.columns and "体重" in wide.columns:
        h = wide["身高"] / 100.0
        bmi = (wide["体重"] / (h * h)).where(h > 0).round(2)
        wide.insert(len(front), "BMI", bmi)

        # ★ BMI 的连带风险：身高或体重带「单位存疑」标记时，算出来的 BMI 也不可信。
        #   例：体重 140 可能是 140kg 也可能是 140斤(70kg)，
        #   前者 BMI 45（严重肥胖）、后者 22.6（正常），两者差一个数量级。
        #   这里给 BMI 也打上标记，让 Agent2 评分时提示"数据存疑"而不是直接判肥胖。
        if "_suspect_note" in ok.columns:
            sus = ok[ok["测试项"].isin(["身高", "体重"]) &
                     ok["_suspect_note"].astype("string").fillna("").str.strip().ne("") &
                     ok["_suspect_note"].astype("string").fillna("").str.lower().ne("nan")]
            bad_keys = set(zip(sus["学号"].astype("string").fillna(""), sus["_date"].astype("string").fillna("")))
            if bad_keys:
                wide.insert(wide.columns.get_loc("BMI") + 1, "BMI存疑",
                            [(str(s), str(d)) in bad_keys
                             for s, d in zip(wide["学号"], wide["测试日期"])])
                print("  [s4] 注意：%d 条记录的 BMI 基于「单位存疑」的身高/体重，"
                      "已标记为「BMI存疑」" % len(bad_keys))

    if n_conflict:
        print("  [s4] [!] 有 %d 个学号对应多个姓名/性别"
              "（脱敏或导出时关联被破坏，真实数据通常不会有）" % n_conflict)
    print("  [s4] 重复记录去重：%d → %d（去掉 %d 条，规则：同项目取最优）"
          % (before, len(ok), dropped))
    print("  [s4] 透视后 %d 行 × %d 列（%d 个学生 / %d 次体测）"
          % (len(wide), len(wide.columns),
             wide["学号"].nunique(), wide["测试日期"].nunique()))
    return wide, {"去重前": before, "去重后": len(ok),
                  "去重条数": dropped, "学号冲突数": n_conflict}


# ================================================================
#  输出 + 报告
# ================================================================
def write_outputs(df_long, wide, files, kinds, src_dir, pivot_info, rep, tpl):
    os.makedirs(DIR_CLEAN, exist_ok=True)
    os.makedirs(DIR_OUT, exist_ok=True)

    def p(n):
        return os.path.join(DIR_CLEAN, n)

    keep = [c for c in df_long.columns
            if not c.startswith("_") or c in
            ("_issues", "_warnings", "_source_file", "_source_row",
             "_raw_score", "_conv_note", "_batch")]
    df_long[keep].to_csv(p("clean_long.csv"), index=False, encoding="utf-8-sig")
    wide.to_csv(p("clean_wide.csv"), index=False, encoding="utf-8-sig")

    recs = json.loads(wide.to_json(orient="records", force_ascii=False))
    meta = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "source_dir": src_dir,
        "source_files": files,
        "raw_rows": int(len(df_long)),
        "valid_rows": int(df_long["is_valid"].sum()),
        "wide_rows": int(len(wide)),
        "students": int(wide["学号"].nunique()),
        "test_dates": int(wide["测试日期"].nunique()),
        "template_version": tpl.schema.get("_version", "?"),
    }
    with open(p("clean_wide.json"), "w", encoding="utf-8") as fp:
        json.dump({"meta": meta, "students": recs}, fp, ensure_ascii=False, indent=2)

    # ---------------- 清洗报告 ----------------
    L = []
    L.append("=" * 68)
    L.append("Agent1 数据清洗与标准化报告")
    L.append("=" * 68)
    L.append("生成时间：%s" % meta["generated_at"])
    L.append("数据来源：%s" % src_dir)
    L.append("标准模型：%s（模板版本 %s）" % (tpl.dir, meta["template_version"]))
    L.append("")
    L.append("【一、数据规模】")
    L.append("  原始文件：      %d 个" % len(files))
    L.append("  原始记录：      %d 条" % meta["raw_rows"])
    L.append("  有效记录：      %d 条（%.1f%%）"
             % (meta["valid_rows"],
                meta["valid_rows"] * 100.0 / max(1, meta["raw_rows"])))
    L.append("  问题记录：      %d 条" % (meta["raw_rows"] - meta["valid_rows"]))
    L.append("  去重：          %d → %d（去掉 %d 条重复测量）"
             % (pivot_info["去重前"], pivot_info["去重后"], pivot_info["去重条数"]))
    L.append("  透视后：        %d 行 × %d 列" % (meta["wide_rows"], len(wide.columns)))
    L.append("  学生数：        %d 人" % meta["students"])
    L.append("  体测次数：      %d 次（按测试日期去重）" % meta["test_dates"])
    L.append("")
    L.append(rep.summary())
    L.append("")

    L.append("【二、问题类型分布】")
    if kinds:
        for k, v in sorted(kinds.items(), key=lambda x: -x[1]):
            L.append("  %-22s %5d 条" % (k, v))
    else:
        L.append("  （无）")
    L.append("")

    L.append("【三、警告（未判无效，但需人工确认）】")
    if "_warnings" in df_long.columns:
        wdf = df_long[df_long["_warnings"].astype("string").fillna("").str.strip().ne("")]
        if len(wdf):
            wcnt = {}
            for s in wdf["_warnings"]:
                for one in str(s).split("; "):
                    wcnt[one.split("(")[0]] = wcnt.get(one.split("(")[0], 0) + 1
            L.append("  合计 %d 条：" % len(wdf))
            for k, v in sorted(wcnt.items(), key=lambda x: -x[1]):
                L.append("    %-30s %d 条" % (k, v))
            L.append("  按项目细分：")
            for proj, cnt in wdf["测试项"].value_counts().head(10).items():
                L.append("    %-14s %5d 条" % (proj, cnt))
        else:
            L.append("  （无）")
    L.append("")

    L.append("【四、各项目数据完整度】")
    L.append("  项目            有成绩人数   占学生数")
    for pr in PROJECT_ORDER:
        have = int(wide[pr].notna().sum()) if pr in wide.columns else 0
        L.append("  %-14s %6d      %5.1f%%"
                 % (pr, have, have * 100.0 / max(1, meta["students"])))
    if "BMI" in wide.columns:
        have = int(wide["BMI"].notna().sum())
        L.append("  %-14s %6d      %5.1f%%  （由身高体重推算）"
                 % ("BMI", have, have * 100.0 / max(1, meta["students"])))
    L.append("")

    L.append("【五、问题记录明细（前 20 条）】")
    bad = df_long.loc[~df_long["is_valid"]]
    if len(bad):
        for _, r in bad.head(20).iterrows():
            L.append("  %-26s %-4s %-14s %s"
                     % (str(r["学号"])[:26], str(r["姓名"]),
                        str(r["测试项"]), r["_issues"]))
        if len(bad) > 20:
            L.append("  ...（共 %d 条，完整清单见 output\\待审核_记录明细.xlsx）" % len(bad))
    else:
        L.append("  （无）")
    L.append("")

    L.append("【六、输出文件】")
    L.append("  clean_long.csv   清洗后长表（%d 行，含问题标记与来源追溯）" % meta["raw_rows"])
    L.append("  clean_wide.csv   透视后宽表（%d 行 × %d 列）"
             % (meta["wide_rows"], len(wide.columns)))
    L.append("  clean_wide.json  同上 + meta 信息")
    L.append("")
    L.append("  [!] 本报告为「异常校验报告」的正文部分；")
    L.append("    逐条明细见 output\\待审核_记录明细.xlsx（含来源文件、行号、审核列）")
    L.append("")

    L.append("【七、处理规则（配置快照，便于复现）】")
    L.append("  · 透视主键：学号 + 测试日期（测试时间只取到「天」）")
    L.append("  · 属性聚合：姓名 / 性别 取该学生该次体测的第一个值")
    lb = sorted(k for k, m in tpl.standard_items.items()
                if m.get("direction") == "lower_better")
    L.append("  · 重复测量取最优：跑步类（%s）取最小值，其余取最大值" % "、".join(lb))
    L.append("  · 无效记录：只标记不删除，全部保留在长表中，可追溯")
    L.append("  · 学号强制转字符串，避免被 pandas 当数字处理成 1.0 形式")
    L.append("")
    L.append("  · 生理合理范围（来自 validation_rules.json）：")
    for pr in PROJECT_ORDER:
        rng = (tpl.validation.get("ranges") or {}).get(pr)
        if rng:
            L.append("      %-14s %8g ~ %-8g" % (pr, rng[0], rng[1]))
    L.append("  · 0 值算真实成绩的项目：%s"
             % "、".join(sorted(tpl.validation.get("zero_is_valid") or [])))
    g = tpl.validation.get("gender_project_map") or {}
    L.append("  · 性别专属项目：男 %s ｜ 女 %s"
             % ("、".join(g.get("male_only") or []), "、".join(g.get("female_only") or [])))
    L.append("  · 学号最短长度：%d 位" % tpl.validation.get("min_sid_length", 8))
    unit_rule_items = [k for k in tpl.units if not k.startswith("_")]
    L.append("  · 已配置单位换算的项目：%s" % "、".join(unit_rule_items))

    report = "\n".join(L)
    with open(os.path.join(DIR_OUT, "cleaning_report.txt"), "w", encoding="utf-8") as fp:
        fp.write(report)
    return report


# ================================================================
def main():
    t0 = time.perf_counter()
    print("=" * 60)
    print("Agent1 清洗开始")
    print("=" * 60)

    try:
        long, rep, tpl, src_dir = s1_ingest()
        typed = s2_types(long)
        validated, kinds = s3_validate(typed, tpl)
        wide, pivot_info = s4_pivot(validated, tpl)
        report = write_outputs(validated, wide, rep.files, kinds,
                               src_dir, pivot_info, rep, tpl)
    except (CleanError, FileNotFoundError) as e:
        print()
        print("× %s" % e)
        return 1

    print()
    print(report)
    print()
    print("=" * 60)
    print("完成，耗时 %.2f 秒" % (time.perf_counter() - t0))
    print("=" * 60)
    return 0


if __name__ == "__main__":
    sys.exit(main())
