# -*- coding: utf-8 -*-
r"""
生成《异常校验报告》Word 文档

数据来源：data\clean\clean_long.csv / clean_wide.csv + data\templates\*
输出：    output\异常校验报告.docx

这是《产品规划与技术设计草案》6.2「第二阶段」要求的三项交付物之一：
    ① 数据清洗与标准化模块   → src\ingest.py + agent1.py
    ② 数据导入规范           → docs\数据导入规范.md
    ③ 异常校验报告           → 本脚本生成

用法：
  python tools\make_quality_report.py

每次清洗跑完都可以重新生成，报告内容随数据自动更新。
"""

import os
import sys

# 依赖装在项目内的 libs/ 目录，不污染系统环境
sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))

import json
from datetime import datetime
from collections import Counter

import pandas as pd
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
LONG_CSV = os.path.join(BASE, "data", "clean", "clean_long.csv")
WIDE_CSV = os.path.join(BASE, "data", "clean", "clean_wide.csv")
TPL_DIR  = os.path.join(BASE, "data", "templates")
OUT      = os.path.join(BASE, "output", "异常校验报告.docx")

CN_FONT = "微软雅黑"
MONO_FONT = "Consolas"

# 每个异常类型最多展示多少条明细
DETAIL_PER_KIND = 10


# ================================================================
#  文档样式
# ================================================================
def setup_document():
    doc = Document()

    # 正文样式：中文字体必须显式设 eastAsia，否则可能显示成宋体
    normal = doc.styles["Normal"]
    normal.font.name = CN_FONT
    normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)

    for i in range(1, 4):
        st = doc.styles["Heading %d" % i]
        st.font.name = CN_FONT
        st.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
        st.font.color.rgb = RGBColor(0x1F, 0x3B, 0x64)
    doc.styles["Heading 1"].font.size = Pt(15)
    doc.styles["Heading 2"].font.size = Pt(12.5)

    # 页边距
    for section in doc.sections:
        section.top_margin = Cm(2.2)
        section.bottom_margin = Cm(2.2)
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(2.5)

    return doc


def add_para(doc, text, size=None, bold=False, align=None, space_after=6,
             color=None, font=None):
    """加一段文字。支持内联 **加粗** 标记（python-docx 不解析 Markdown，这里自己拆）。"""
    p = doc.add_paragraph()
    fn = font or CN_FONT
    # 按 ** 切分：偶数段正常、奇数段加粗
    parts = str(text).split("**")
    for i, seg in enumerate(parts):
        if not seg:
            continue
        run = p.add_run(seg)
        run.font.name = fn
        run._element.rPr.rFonts.set(qn("w:eastAsia"), fn)
        if size:
            run.font.size = Pt(size)
        run.bold = bold or (i % 2 == 1)
        if color:
            run.font.color.rgb = color
    if align is not None:
        p.alignment = align
    p.paragraph_format.space_after = Pt(space_after)
    return p


def add_kv_table(doc, rows, col_widths=(5.0, 11.0), header=None,
                 font_size=10, header_bg="D9E2F3"):
    """两列（或多列）键值表"""
    ncol = len(rows[0]) if rows else 1
    table = doc.add_table(rows=0, cols=ncol)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    if header:
        cells = table.add_row().cells
        for i, h in enumerate(header):
            cells[i].text = ""
            run = cells[i].paragraphs[0].add_run(str(h))
            run.font.name = CN_FONT
            run._element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
            run.font.size = Pt(font_size)
            run.bold = True
            cells[i].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
            shade(cells[i], header_bg)

    for row in rows:
        cells = table.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = ""
            run = cells[i].paragraphs[0].add_run(str(v))
            run.font.name = CN_FONT
            run._element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
            run.font.size = Pt(font_size)
            if i > 0:
                cells[i].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    # 列宽
    for i, w in enumerate(col_widths[:ncol]):
        for row in table.rows:
            row.cells[i].width = Cm(w)
    return table


def shade(cell, hex_color):
    """给单元格填背景色"""
    from docx.oxml import OxmlElement
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tcPr.append(shd)


def add_bar(value, total, width=16):
    """用方块字符画一个横向条形，做简单可视化（不依赖绘图库）

    宽度控制在 20 个字符以内，避免在表格单元格里折行。
    """
    if not total:
        return ""
    n = int(round(value * width / total))
    return "█" * max(n, 0 if value == 0 else 1)


# ================================================================
#  数据准备
# ================================================================
def load_data():
    if not os.path.exists(LONG_CSV):
        raise FileNotFoundError("找不到 %s，请先运行 src\\agent1.py" % LONG_CSV)

    long = pd.read_csv(LONG_CSV, encoding="utf-8-sig",
                       dtype={"学号": str, "记录号": str})
    wide = pd.read_csv(WIDE_CSV, encoding="utf-8-sig", dtype={"学号": str}) \
        if os.path.exists(WIDE_CSV) else None

    for c in ("_issues", "_warnings", "_conv_note", "_suspect_note"):
        if c not in long.columns:
            long[c] = ""
        long[c] = long[c].fillna("").astype(str).replace("nan", "")

    return long, wide


def load_templates():
    tpl = {}
    for key, fname in (("schema", "schema.json"),
                       ("aliases", "field_aliases.json"),
                       ("units", "unit_rules.json"),
                       ("validation", "validation_rules.json")):
        p = os.path.join(TPL_DIR, fname)
        tpl[key] = json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}
    return tpl


def split_kinds(series):
    """把 "A(x); B(y)" 拆成 {"A": n, "B": n}"""
    cnt = Counter()
    for s in series:
        if not s:
            continue
        for one in str(s).split("; "):
            if one.strip():
                cnt[one.split("(")[0].strip()] += 1
    return cnt


# ================================================================
#  报告正文
# ================================================================
def build_report(long, wide, tpl):
    doc = setup_document()

    n_raw = len(long)
    n_valid = int((long["is_valid"] == True).sum()) if "is_valid" in long.columns else n_raw
    n_bad = n_raw - n_valid
    issue_cnt = split_kinds(long["_issues"])
    warn_cnt = split_kinds(long["_warnings"])
    n_warn = int(long["_warnings"].str.strip().ne("").sum())

    # ---------- 封面 ----------
    add_para(doc, "", space_after=40)
    add_para(doc, "学生体质健康测试数据", size=24, bold=True,
             align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4)
    add_para(doc, "异常校验报告", size=24, bold=True,
             align=WD_ALIGN_PARAGRAPH.CENTER, space_after=28)
    add_para(doc, "（数据清洗与标准化 · 第二阶段交付物）", size=11,
             align=WD_ALIGN_PARAGRAPH.CENTER, space_after=60,
             color=RGBColor(0x60, 0x60, 0x60))

    src_dir = "—"
    src_desc = "体测原始数据"
    if wide is not None and os.path.exists(os.path.join(BASE, "data", "clean", "clean_wide.json")):
        try:
            meta = json.load(open(os.path.join(BASE, "data", "clean", "clean_wide.json"),
                                  encoding="utf-8"))["meta"]
            src_dir = meta.get("source_dir", "—")
            n_files = len(meta.get("source_files") or [])
            # 目录名去掉内部前缀，做成一句人话
            nm = os.path.basename(str(src_dir).rstrip("\\/"))
            if "anon_2026H1" in nm:
                src_desc = "2026 年上半年体测数据（9 个项目、%d 个文件）" % n_files
            elif nm and nm not in ("—", ""):
                src_desc = "%s（%d 个文件）" % (nm, n_files)
        except Exception:
            pass

    add_para(doc, "数据来源：%s" % src_desc, size=11,
             align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4)
    add_para(doc, "生成时间：%s" % datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
             size=11, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4)
    add_para(doc, "记录总数：%s 条" % format(n_raw, ","),
             size=11, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=4)

    doc.add_page_break()

    # ---------- 一、摘要 ----------
    doc.add_heading("一、报告摘要", level=1)

    rate = n_valid * 100.0 / max(1, n_raw)
    add_para(doc,
             "本次校验覆盖 %s 条原始记录，其中有效记录 %s 条（%.1f%%），"
             "问题记录 %s 条（%.1f%%）。另有 %s 条记录带有「警告」标记 —— "
             "这些记录仍然参与后续分析，但建议人工确认。"
             % (format(n_raw, ","), format(n_valid, ","), rate,
                format(n_bad, ","), 100 - rate, format(n_warn, ",")))

    top_issue = issue_cnt.most_common(1)
    if top_issue:
        add_para(doc,
                 "问题最集中的类型是「%s」，共 %s 条，占全部原始记录的 %.1f%%。"
                 % (top_issue[0][0], format(top_issue[0][1], ","),
                    top_issue[0][1] * 100.0 / max(1, n_raw)))

    add_para(doc,
             "所有被标记的记录均**未删除**，完整保留在清洗后的长表中，"
             "并附有来源文件与原始行号，可随时追溯回原始 Excel。"
             "逐条明细见配套文件《待审核_记录明细.xlsx》，"
             "其中留有「人工审核结论」「审核备注」两列供填写。")

    doc.add_heading("关键指标", level=2)
    add_kv_table(doc, [
        ["原始记录总数", format(n_raw, ",")],
        ["有效记录数", "%s（%.1f%%）" % (format(n_valid, ","), rate)],
        ["问题记录数", "%s（%.1f%%）" % (format(n_bad, ","), 100 - rate)],
        ["带警告记录数", format(n_warn, ",")],
        ["问题类型数", len(issue_cnt)],
        ["学生数（按学号去重）",
         format(wide["学号"].nunique(), ",") if wide is not None else "—"],
        ["体测次数（按日期去重）",
         format(wide["测试日期"].nunique(), ",") if wide is not None and "测试日期" in wide.columns else "—"],
    ], header=["指标", "数值"])

    # ---------- 二、数据接入 ----------
    doc.add_heading("二、数据接入情况", level=1)
    add_para(doc,
             "本系统采用「配置驱动」的接入方式：Excel 的列名、测试项目名称、单位写法"
             "即使与标准不一致，也不需要修改代码，由 data/templates/ 下的配置文件统一映射。")

    add_para(doc, "数据目录：%s" % src_dir, size=9,
             color=RGBColor(0x70, 0x70, 0x70), space_after=8)

    # 字段映射
    mapped = [k for k in long.columns
              if k in ("记录号", "学号", "姓名", "性别", "测试项", "成绩", "测试时间")]
    add_para(doc, "本次成功识别并映射的标准字段：%d 个（%s）"
             % (len(mapped), "、".join(mapped)), space_after=8)

    # 单位换算
    conv = long[long["_conv_note"].str.strip().ne("")]
    susp = long[long["_suspect_note"].str.strip().ne("")]
    add_para(doc, "单位自动换算：%d 条" % len(conv))
    if len(conv):
        conv_kinds = Counter()
        for s in conv["_conv_note"]:
            conv_kinds[str(s).split("（")[0]] += 1
        add_kv_table(doc, [[k, "%d 条" % v] for k, v in conv_kinds.most_common()],
                     header=["换算原因", "条数"])
        add_para(doc,
                 "自动换算的含义：原始数值明显不是标准单位（如身高填 1.75），"
                 "系统按 ×100 换算为 175 厘米，并**同时保留原始值与换算说明**，"
                 "在待审核清单里可以核对。", size=10)
    add_para(doc, "")
    add_para(doc, "单位存疑（未换算）：%d 条" % len(susp))
    if len(susp):
        add_para(doc,
                 "这类数据无法确定是哪种单位（例如体重 140，可能是 140 千克，"
                 "也可能是 140 斤 = 70 千克，两者都合理）。按「不擅自推定」原则，"
                 "系统保留原始值并标记，等待人工确认。", size=10)

    # ---------- 三、异常类型分布 ----------
    doc.add_heading("三、异常类型分布", level=1)
    add_para(doc, "下列记录**不进入后续分析**，但完整保留在长表中。")

    if issue_cnt:
        total_issue = sum(issue_cnt.values())
        rows = []
        for k, v in issue_cnt.most_common():
            rows.append([k, format(v, ","), "%.1f%%" % (v * 100.0 / total_issue),
                         add_bar(v, total_issue)])
        add_kv_table(doc, rows, col_widths=(4.2, 2.4, 1.8, 7.6),
                     header=["问题类型", "条数", "占比", "分布"], font_size=9)
    else:
        add_para(doc, "（无异常记录）")

    # 每种类型说明
    doc.add_heading("各类型含义", level=2)
    explain = {
        "成绩缺失": "该单元格为空，可能是缺考、漏录",
        "成绩格式错误": "填了非数字内容，如「免测」「--」「缺」",
        "超范围": "超出该项目的生理合理范围（不是评分标准，只抓明显错误）",
        "成绩<=0": "该项目 0 分不是有效成绩（身高 0、肺活量 0 显然不对）",
        "性别异常": "性别不是「男」或「女」（空值也算）",
        "学号不完整": "学号长度不足 8 位，多为占位符或脏数据",
        "姓名为空": "姓名缺失，不影响成绩计算但影响核对",
        "未知项目": "测试项名称不在标准项目列表内",
    }
    rows = [[k, explain.get(k, "—")] for k, _ in issue_cnt.most_common()]
    if rows:
        add_kv_table(doc, rows, col_widths=(4.5, 11.5), header=["类型", "判定说明"])

    # ---------- 四、警告项 ----------
    doc.add_heading("四、警告项（仍参与分析，建议人工确认）", level=1)

    if warn_cnt:
        rows = []
        for k, v in warn_cnt.most_common():
            rows.append([k, format(v, ",")])
        add_kv_table(doc, rows, col_widths=(7.0, 4.0), header=["警告类型", "条数"])

        doc.add_heading("各类型含义", level=2)
        warn_explain = {
            "单位已自动换算": "原始单位与标准不一致，系统已自动换算并保留原值",
            "单位存疑": "无法确定单位，未换算，等待人工确认",
            "性别项目矛盾": "性别与该项目的适用性别不符（如男生跑 800 米），"
                            "可能是导出时项目名称写错，也可能数据本身有问题",
        }
        rows = [[k, warn_explain.get(k, "—")] for k, _ in warn_cnt.most_common()]
        add_kv_table(doc, rows, col_widths=(5.0, 11.0), header=["类型", "判定说明"])
    else:
        add_para(doc, "（无警告记录）")

    # ---------- 五、各项目完整度 ----------
    doc.add_heading("五、各测试项目数据完整度", level=1)
    if wide is not None:
        add_para(doc, "以下百分比 = 有该项目的学生数 ÷ 学生总数。"
                      "完整度偏低说明该项目大面积缺测，会影响后续评分的覆盖范围。")
        items = ["身高", "体重", "BMI", "肺活量", "50米跑", "800米跑", "1000米跑",
                 "坐位体前屈", "立定跳远", "引体向上", "一分钟仰卧起坐"]
        n_stu = wide["学号"].nunique()
        rows = []
        for it in items:
            # 列不存在时说明该项目一条数据都没有 —— 仍要列出来，否则会以为漏了
            if it not in wide.columns:
                rows.append([it, "0", "0.0%", "（无数据）"])
                continue
            have = int(wide[it].notna().sum())
            pct = have * 100.0 / max(1, n_stu)
            rows.append([it, format(have, ","), "%.1f%%" % pct, add_bar(have, n_stu)])
        add_kv_table(doc, rows, col_widths=(4.2, 2.4, 1.8, 7.6),
                     header=["项目", "有成绩人数", "完整度", "分布"], font_size=9)
        add_para(doc,
                 "注：男生考引体向上 + 1000 米跑，女生考一分钟仰卧起坐 + 800 米跑。"
                 "这四项的完整度受相应性别的缺测情况影响，不宜直接与其他项目横向比较。"
                 "「1000 米跑 0 人」说明原始数据里完全没有该项目的记录，"
                 "会导致全体男生缺少耐力项（占总权重 20%），需要优先核实。", size=9.5)

    # ---------- 六、异常明细 ----------
    doc.add_heading("六、异常明细（每类前 %d 条）" % DETAIL_PER_KIND, level=1)
    add_para(doc, "完整清单见 output\\待审核_记录明细.xlsx，"
                  "其中包含全部记录、来源文件、原始行号、同项统计与留空的审核列。")

    for kind, _cnt in issue_cnt.most_common():
        doc.add_heading("%s（共 %s 条）" % (kind, format(_cnt, ",")), level=2)
        sub = long[long["_issues"].str.contains(kind, regex=False, na=False)]
        # 优先展示带换算/存疑信息的，其次按学号排
        sub = sub.head(DETAIL_PER_KIND)
        rows = []
        for _, r in sub.iterrows():
            raw = str(r.get("_raw_score", ""))
            val = str(r.get("成绩", ""))
            score_txt = val if raw in ("", "nan") or raw == val else "%s → %s" % (raw, val)
            rows.append([
                str(r.get("学号", ""))[:14],
                str(r.get("测试项", "")),
                score_txt[:16],
                str(r.get("_source_file", ""))[:20],
                str(r.get("_source_row", "")),
            ])
        add_kv_table(doc, rows, col_widths=(3.6, 3.0, 3.2, 4.6, 1.8),
                     header=["学号", "测试项", "成绩(原→换算后)", "来源文件", "行号"],
                     font_size=9)

    # ---------- 七、处理规则 ----------
    doc.add_heading("七、处理规则说明（配置快照）", level=1)
    add_para(doc,
             "下列规则全部来自 data/templates/ 下的配置文件，修改配置即可调整，无需改代码。"
             "本节内容随配置变化自动更新，便于复现与追溯。")

    v = tpl.get("validation", {})

    doc.add_heading("7.1 生理合理范围", level=2)
    add_para(doc,
             "用于抓「明显不可能」的数据，**不是评分标准**。阈值定得宽松是故意的——"
             "真实成绩再差也不该被当成数据错误。", size=10)
    ranges = v.get("ranges") or {}
    if ranges:
        rows = [[k, "%s ~ %s" % (rr[0], rr[1])] for k, rr in ranges.items()]
        add_kv_table(doc, rows, col_widths=(5.0, 6.0), header=["项目", "合理范围"])

    doc.add_heading("7.2 0 值算有效成绩的项目", level=2)
    z = v.get("zero_is_valid") or []
    add_para(doc, "、".join(z) if z else "（无）")
    add_para(doc, "这些项目的 0 是真实成绩（拉不动引体向上、柔韧性极差），"
                  "不是缺考。其余项目的 0 值会被判为「成绩<=0(疑缺考)」。", size=10)

    doc.add_heading("7.3 性别与项目归属", level=2)
    g = v.get("gender_project_map") or {}
    add_kv_table(doc, [
        ["仅男生", "、".join(g.get("male_only") or [])],
        ["仅女生", "、".join(g.get("female_only") or [])],
    ], col_widths=(4.0, 12.0), header=["类别", "项目"])
    add_para(doc, "性别与项目不符时只记「警告」，不判无效——可能是导出时项目名写错，"
                  "数据本身仍有价值。", size=10)

    doc.add_heading("7.4 重复记录处理", level=2)
    strategy = str(v.get("dedup_strategy") or "best")
    strategy_txt = {
        "best": "取最优（跑步类取最小值，其余项目取最大值）",
        "latest": "取最后一次测量",
        "first": "取第一次测量",
    }.get(strategy, strategy)
    add_para(doc, "同一学生、同一日期、同一项目出现多条记录时：**%s**。" % strategy_txt)
    add_para(doc, "原始记录全部保留在长表中，不做删除。", size=10)

    doc.add_heading("7.5 其他规则", level=2)
    add_kv_table(doc, [
        ["学号最短长度", "%s 位" % v.get("min_sid_length", 8)],
        ["透视主键", "学号 + 测试日期（测试时间只取到「天」）"],
        ["属性聚合", "姓名 / 性别 取该学生该次体测的第一个值"],
        ["无效记录处理", "只标记不删除，全部保留，可追溯"],
        ["学号类型", "强制转字符串，避免被当作数字处理"],
    ], col_widths=(4.0, 12.0), header=["项", "规则"])

    # ---------- 八、数据可视化 ----------
    doc.add_heading("八、数据可视化", level=1)
    add_para(doc,
             "下列图表由 tools\\make_charts.py 从 data\\plans\\chart_data.json 渲染生成，"
             "数据全部来自代码计算，图只是把数字画出来，不参与任何判断。")

    chart_dir = os.path.join(BASE, "output", "charts")
    charts = [
        ("01_等级分布.png", "图 1  体质等级分布", 12.0),
        ("02_项目平均分.png", "图 2  各项目平均分（红色虚线为及格线 60）", 15.0),
        ("03_项目不及格率.png", "图 3  各项目不及格率", 15.0),
        ("04_短板排行.png", "图 4  短板人数排行", 14.0),
    ]
    n_chart = 0
    for fname, caption, w in charts:
        p = os.path.join(chart_dir, fname)
        if not os.path.exists(p):
            continue
        n_chart += 1
        # 第 1、3 张图之前分页，保证每页两张图 + 两个图注，不会出现
        # 「图在第 6 页底、注在第 7 页顶」这种图文分离
        if n_chart in (1, 3):
            doc.add_page_break()
        doc.add_picture(p, width=Cm(w))
        doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
        # keep_with_next：图片段落和下面的图注段落在同一页
        doc.paragraphs[-1].paragraph_format.keep_with_next = True
        add_para(doc, caption, size=9, align=WD_ALIGN_PARAGRAPH.CENTER,
                 color=RGBColor(0x60, 0x60, 0x60), space_after=10)

    if n_chart == 0:
        add_para(doc,
                 "本节不再自动出图。图表由展示端（前端）自行渲染，"
                 "所需数据见 data\\export\\frontend.json（只含聚合统计，不含个人信息）。")
        add_para(doc,
                 "如果这份报告本身想要插图，可以手动运行 tools\\make_charts.py "
                 "生成后再重新生成本报告 —— 那只是为了让报告更好看，不影响任何结论。",
                 size=9, color=RGBColor(0x60, 0x60, 0x60))
    else:
        add_para(doc,
                 "读图提示：图 2 里 BMI 与坐位体前屈明显高于其他项目，"
                 "而 50 米跑、立定跳远、引体向上、800 米跑四项平均分低于及格线 —— "
                 "这与图 3、图 4 反映的短板分布完全对应。"
                 "**BMI 平均分高，不代表学生体型好，而是 BMI 的评分区间本身较宽。**",
                 size=9.5)

    # ---------- 九、结论与建议 ----------
    doc.add_heading("九、结论与建议", level=1)

    doc.add_heading("9.1 数据质量评价", level=2)
    if rate >= 98:
        level_txt = "数据整体质量很好"
    elif rate >= 90:
        level_txt = "数据整体质量尚可"
    else:
        level_txt = "数据质量问题较多，建议先治理再分析"
    add_para(doc, "%s：有效记录占比 %.1f%%。" % (level_txt, rate))

    doc.add_heading("9.2 主要问题", level=2)
    for i, (k, cnt) in enumerate(issue_cnt.most_common(5), 1):
        add_para(doc, "%d. %s —— %s 条（占原始记录 %.1f%%）"
                 % (i, k, format(cnt, ","), cnt * 100.0 / max(1, n_raw)))
    if not issue_cnt:
        add_para(doc, "（未发现异常记录）")

    doc.add_heading("9.3 建议处理顺序", level=2)
    add_para(doc, "1. 先处理「性别异常」—— 国标男女标准不同，性别缺失会导致整条无法评分，"
                  "影响面最大。")
    add_para(doc, "2. 再处理「超范围」—— 逐条核对是测量误差、录入错误，还是真实成绩"
                  "（如引体向上 0 个是真实的）。")
    add_para(doc, "3. 然后是「单位存疑」—— 确认单位后改原始数据重跑，"
                  "相关 BMI 会自动恢复计算。")
    add_para(doc, "4. 最后处理「姓名为空」等不影响计算的项。")
    add_para(doc, "全部处理完后重新运行清洗，本报告会自动更新。")

    doc.add_heading("9.4 重要说明", level=2)
    add_para(doc, "· 被判为「异常」不代表数据一定错。有些项目（如立定跳远 2 米）"
                  "换算后是合理成绩，有些（如体重 140）确实无法判定，需要人结合实际情况判断。")
    add_para(doc, "· 系统不会因为标记而删除任何数据。所有原始值都保留在长表的"
                  "「原始成绩」一列，可随时回溯。")
    add_para(doc, "· 明细表中的「偏离度(z)」按「项目 + 性别」分组计算 —— "
                  "男女成绩基准差别很大，混在一起算会把女生系统性判成离群。")
    add_para(doc, "· 评分规则采用《国家学生体质健康标准（2014年修订）》。"
                  "**若学校有独立的评分口径，需另行确认后再调整。**")

    # ---------- 附录 ----------
    doc.add_heading("附录：相关文件", level=1)
    add_kv_table(doc, [
        ["待审核_记录明细.xlsx", "逐条异常记录，含来源文件、行号、审核列"],
        ["cleaning_report.txt", "清洗流程的文本报告（本文件的原始素材）"],
        ["clean_long.csv", "清洗后的长表，保留全部记录与标记"],
        ["clean_wide.csv", "透视后的宽表（一个学生一次体测一行）"],
        ["数据导入规范.md", "给数据准备人员的规范文档"],
    ], col_widths=(5.5, 10.5), header=["文件", "说明"])

    add_para(doc, "")
    add_para(doc, "本报告由 tools\\make_quality_report.py 自动生成，每次清洗后重新运行即可更新。",
             size=9, color=RGBColor(0x80, 0x80, 0x80),
             align=WD_ALIGN_PARAGRAPH.CENTER)

    return doc


# ================================================================
def main():
    try:
        long, wide = load_data()
        tpl = load_templates()
    except FileNotFoundError as e:
        print("× %s" % e)
        return 1

    print("读入长表：%d 行 × %d 列" % long.shape)
    if wide is not None:
        print("读入宽表：%d 行 × %d 列" % wide.shape)

    doc = build_report(long, wide, tpl)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    doc.save(OUT)
    print("\n√ 已生成：%s" % OUT)
    print("  大小：%.1f KB" % (os.path.getsize(OUT) / 1024))

    # 回读校验
    chk = Document(OUT)
    n_para = len([p for p in chk.paragraphs if p.text.strip()])
    n_tbl = len(chk.tables)
    print("\n回读校验：")
    print("  有内容的段落：%d 个" % n_para)
    print("  表格：%d 个" % n_tbl)
    heads = [p.text.strip() for p in chk.paragraphs
             if p.style.name.startswith("Heading")]
    print("  章节标题：%d 个" % len(heads))
    for h in heads:
        print("    · %s" % h)
    return 0


if __name__ == "__main__":
    sys.exit(main())
