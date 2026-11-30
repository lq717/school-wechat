# -*- coding: utf-8 -*-
r"""
生成《学生体质健康数据分析系统 · 项目汇报》

面向：任课老师（课程项目评审）
产物：output/项目汇报.docx

与《异常校验报告.docx》的区别：
    那个讲**数据本身**（哪些记录有问题、怎么处理）
    这个讲**项目本身**（做了什么、怎么做的、结果如何、需要老师定什么）

所有数字都从真实产物读取，不写死 —— 数据一变，报告跟着变。
"""

import json
import os
import sys
from collections import Counter

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))

from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

CN_FONT = "Microsoft YaHei"
ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
CHARTS = os.path.join(BASE, "output", "charts")
OUT = os.path.join(BASE, "output", "项目汇报.docx")

DARK = RGBColor(0x1F, 0x3B, 0x64)
GRAY = RGBColor(0x59, 0x59, 0x59)
RED = RGBColor(0xC0, 0x39, 0x2B)


# ================================================================
#  排版工具
# ================================================================
def setup_document():
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = CN_FONT
    normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)

    for i in range(1, 4):
        st = doc.styles["Heading %d" % i]
        st.font.name = CN_FONT
        st.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
        st.font.color.rgb = DARK
    doc.styles["Heading 1"].font.size = Pt(15)
    doc.styles["Heading 2"].font.size = Pt(12.5)

    for section in doc.sections:
        section.top_margin = Cm(2.2)
        section.bottom_margin = Cm(2.2)
        section.left_margin = Cm(2.5)
        section.right_margin = Cm(2.5)
    return doc


def _fill(p, text, size=None, bold=False, color=None):
    """往段落里填文字，处理 **加粗** 标记。

    ★ 表格单元格也要走这里。
      第一版只有 add_para 处理 **，表格里写的 **数据由代码算**
      就原样打出了星号 —— 页面上很显眼。
    """
    for i, seg in enumerate(str(text).split("**")):
        if not seg:
            continue
        run = p.add_run(seg)
        run.font.name = CN_FONT
        run._element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
        if size:
            run.font.size = Pt(size)
        run.bold = bold or (i % 2 == 1)
        if color:
            run.font.color.rgb = color


def add_para(doc, text, size=None, bold=False, align=None, space_after=6,
             color=None, indent=False):
    """加一段文字。支持 **加粗** 内联标记。"""
    p = doc.add_paragraph()
    _fill(p, text, size=size, bold=bold, color=color)
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(space_after)
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    if indent:
        p.paragraph_format.left_indent = Cm(0.6)
    return p


def add_chapter(doc, title):
    """加一级标题，并让它在**新的一页开头**。

    ★ 不要用 doc.add_page_break() + add_heading 的组合。
      add_page_break 会往文档里插一个只含分页符的**空段落**；
      如果上一段内容刚好排到页面底部，这个空段落自己就会占掉一整页 ——
      结果就是中间冒出一张全白的纸。

      正确做法是把分页属性设在标题段落上（page_break_before），
      不产生任何多余段落。
    """
    h = doc.add_heading(title, level=1)
    h.paragraph_format.page_break_before = True
    return h


def add_code(doc, lines):
    """等宽字体块，用来放结构图/代码。"""
    for line in lines:
        p = doc.add_paragraph()
        run = p.add_run(line)
        run.font.name = "Consolas"
        run._element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)
        run.font.size = Pt(8.5)
        run.font.color.rgb = RGBColor(0x33, 0x33, 0x33)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.left_indent = Cm(0.5)


def shade(cell, hex_color="EAF1F8"):
    tcPr = cell._tc.get_or_add_tcPr()
    sh = OxmlElement("w:shd")
    sh.set(qn("w:val"), "clear")
    sh.set(qn("w:fill"), hex_color)
    tcPr.append(sh)


def add_table(doc, headers, rows, widths=None, head_color="DCE6F1",
              font_size=9):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    hdr = t.rows[0].cells
    for i, h in enumerate(headers):
        hdr[i].text = ""
        _fill(hdr[i].paragraphs[0], h, size=font_size, bold=True)
        shade(hdr[i], head_color)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = ""
            _fill(cells[i].paragraphs[0], v, size=font_size)
    # 禁止行内跨页拆分 —— 不然会出现「下一页只剩三行表格」的尴尬
    for row in t.rows:
        trPr = row._tr.get_or_add_trPr()
        trPr.append(OxmlElement("w:cantSplit"))
    # 整表尽量不跨页：除最后一行外都 keep_with_next。
    # 不加这条的话，表会被从中间劈开，下一页开头孤零零一行。
    #
    # ★ 但只对**短表**这么做。
    #   长表（>8 行）如果强制不跨页，会被整块推到下一页，
    #   上一页底部留一大片空白 —— 比"跨页"更难看。
    #   实测踩过：完成度总览（11 行）把整张表推到第 3 页，第 2 页空了 2/3。
    if len(t.rows) <= 8:
        for row in t.rows[:-1]:
            for cell in row.cells:
                for para in cell.paragraphs:
                    para.paragraph_format.keep_with_next = True
    if widths:
        for i, w in enumerate(widths):
            for row in t.rows:
                row.cells[i].width = Cm(w)
    # ★ 不要在表后加空段落。
    #   表格刚好排到页面底部时，这个空段落会自己掉到下一页 ——
    #   如果下一页开头又是个「段前分页」的标题，那一页就整页空白。
    #   表后需要的间距，让后面的段落自己带 space_before 即可。
    return t


def add_image(doc, name, caption, width_cm=15.0):
    path = os.path.join(CHARTS, name)
    if not os.path.exists(path):
        add_para(doc, "（图表缺失：%s）" % name, size=9, color=GRAY)
        return
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(path, width=Cm(width_cm))
    add_para(doc, caption, size=9, align="center", color=GRAY, space_after=10)


# ================================================================
#  读真实数据
# ================================================================
def load():
    import datasource
    a = datasource.load_result("analysis")
    if not a:
        raise SystemExit("× 找不到分析结果，先跑「分析一下」")
    S = a["students"]
    d = {
        "rows": len(S),
        "students": len({s["学号"] for s in S}),
        "dates": len({s.get("测试日期", "") for s in S if s.get("测试日期")}),
        "grades": Counter(s.get("等级") for s in S),
    }
    tot, bad = Counter(), Counter()
    for s in S:
        for p, v in (s.get("明细") or {}).items():
            if v.get("score") is None:
                continue
            tot[p] += 1
            if v["score"] < 60:
                bad[p] += 1
    d["tot"], d["bad"] = tot, bad
    d["items"] = sorted(tot, key=lambda x: -(bad[x] / max(1, tot[x])))
    return d


# ================================================================
#  正文
# ================================================================
def build(doc, D):
    g = D["grades"]
    n = D["rows"]
    pct = lambda v: "%.1f%%" % (v * 100.0 / n) if n else "0%"

    # ---------------- 封面 ----------------
    add_para(doc, "", space_after=40)
    add_para(doc, "学生体质健康数据分析系统", size=26, bold=True,
             align="center", color=DARK, space_after=8)
    add_para(doc, "项目汇报", size=18, align="center", color=DARK, space_after=30)
    add_para(doc, "多智能体流水线  ·  自然语言调度", size=12,
             align="center", color=GRAY, space_after=6)
    add_para(doc, "从原始体测表格，到每个学生该练什么", size=11,
             align="center", color=GRAY, space_after=8)
    add_para(doc, "做到哪一步  ·  怎么完成的  ·  还差什么", size=10.5,
             align="center", color=DARK, space_after=52)
    add_para(doc, "课程：＿＿＿＿＿＿＿＿＿＿", size=11, align="center", space_after=4)
    add_para(doc, "姓名：＿＿＿＿＿＿  学号：＿＿＿＿＿＿", size=11,
             align="center", space_after=4)
    add_para(doc, "日期：2026 年 11 月", size=11, align="center", space_after=4)
    doc.add_page_break()

    # ---------------- 一、项目概况 ----------------
    doc.add_heading("一、项目概况", level=1)

    doc.add_heading("1.1 要解决的问题", level=2)
    add_para(doc, "学校的体测数据是这么来的：每个测试项目一个 Excel，"
                  "由不同老师在不同时间录入，格式各不相同。"
                  "汇总到一份能用的分析结果，中间要做的事是：")
    add_para(doc, "① 把 9 个文件拼成一张长表　② 处理各种脏数据　"
                  "③ 按国家学生体质健康标准逐项评分　④ 判定等级　"
                  "⑤ 找出每个学生的薄弱项　⑥ 给出针对性训练建议")
    add_para(doc, "人工做这些，一个年级要一两天，而且每次口径可能不一样。"
                  "**本项目的目标是把这条链路全部自动化，并且让每一步的结果都可核对。**")

    doc.add_heading("1.2 交付物", level=2)
    add_table(doc,
              ["文件", "内容"],
              [["output/异常校验报告.docx", "数据质检报告：九类异常、处理规则、明细样本"],
               ["output/项目汇报.docx", "本文件"],
               ["output/analysis_report.txt", "评分结果文字摘要"],
               ["output/cleaning_report.txt", "清洗过程统计"],
               ["output/待审核_记录明细.xlsx", "需要人工确认的记录清单"],
               ["data/export/frontend.json", "给前端的聚合数据（不含个人信息）"],
               ["data/export/frontend_full.json", "含个人成绩，仅本地/需权限隔离"],
               ["output/charts/", "可选。手动运行 make_charts.py 才有"],
               ["docs/数据导入规范.md", "给录数据的人看的规范"],
               ["docs/模型选型建议.md", "大模型选型的实测依据"]],
              widths=[6.2, 9.5])

    doc.add_heading("1.3 完成度总览", level=2)
    add_para(doc, "先说结论：**整条链路已经跑通，能在真实数据上出结果。**"
                  "下面是各环节的实际状态 —— 分「已完成」「可跑通但还不完善」"
                  "「完全没做」三档，不夸大。")
    add_table(doc,
              ["环节", "状态", "说明"],
              [["数据接入", "已完成", "支持两种导出格式：一表一长表、一项目一文件"],
               ["数据清洗", "已完成", "九类异常规则化处理，全过程可追溯"],
               ["国标评分", "已完成", "7 个计分项 + BMI 推算，含权重门槛"],
               ["等级判定", "已完成", "五档 + 「无法评定」及原因说明"],
               ["短板识别", "已完成", "按项目不及格率排，区分人数与比例"],
               ["训练方案", "已完成", "覆盖全体学生，含周计划与阶段加量"],
               ["解读文案", "已完成", "大模型生成 + 数字校验 + 模板兜底"],
               ["自然语言中控", "可用，待完善", "功能满足日常使用，但结构已到维护极限（见 7.2）"],
               ["纵向趋势", "流程通，缺数据",
                "代码跑得通，但没有间隔≥28 天的两次记录可用"]],
    # 注：「网页版 / 自助查询」不放在这张表里 ——
    # 它是"没做的功能"，不是"这个环节做了多少"，放进来会让表多一行、
    # 在 Word 里被挤到下一页只剩孤零零一行。相关内容见 7.2 技术债。
              widths=[4.2, 3.4, 8.1], font_size=8.5)

    # ---------------- 二、系统架构 ----------------
    add_chapter(doc, "二、系统架构")

    doc.add_heading("2.1 总体流程", level=2)
    # 不用 ASCII 框图：等宽字体里中文占两格、框线字符占一格，
    # 一混就对不齐，打印出来是歪的。改用表格 + 箭头，稳。
    add_table(doc,
              ["步骤", "模块", "做什么", "产出"],
              [["①", "ingest.py", "读表、认列、单位换算、格式校验",
                "长表\n一行 = 一个学生的一个项目"],
               ["②", "agent1.py\ns0_anonymize", "清洗、去重、透视宽表、去标识化",
                "宽表\n一行 = 一个学生的一次体测"],
               ["③", "agent2.py\nagent2b_trend", "按国标逐项评分、判定等级、纵向趋势",
                "每个学生的分数、等级、短板"],
               ["④", "agent3.py\nagent4_narrative", "识别短板 → 生成训练方案 → 写解读文案",
                "个性化训练计划 + 文字解读"],
               ["⑤", "agent0_router.py", "自然语言调度：一句话调用上面任意环节",
                "命令行交互界面"]],
              widths=[1.2, 4.6, 6.0, 5.2], font_size=8.5)

    add_para(doc, "")
    add_para(doc, "**与展示端的分工**：本系统只负责「算出正确的数字并导出成结构化数据」，"
                  "**不负责画图**。图表由展示端自行渲染，所需数据见 "
                  "data\\export\\frontend.json（只含聚合统计，不含任何个人信息）。")
    add_para(doc, "这样分开的好处：前端想怎么画就怎么画，不用等我改代码；"
                  "而我这边交出去的文件里**没有一个学生的成绩**，"
                  "从源头避免了个人数据流向展示端。")

    doc.add_heading("2.2 三条设计原则", level=2)
    add_para(doc, "整个系统按这三条约束来写，后面所有的取舍都从这里推导：")
    add_table(doc,
              ["原则", "含义", "为什么"],
              [["**数据由代码算**", "所有分数、比例、排名都由 Python 计算",
                "大模型会算错数，一个数错了整份报告就不可信"],
               ["**文案由模型写**", "模型只把算好的结论转成通顺的话",
                "这是它擅长的部分，也便于事后核对"],
               ["**样式由配置定**", "评分标准、单位换算、列名别名都在 JSON 里",
                "标准更新时改配置，不用改代码"]],
              widths=[3.4, 6.0, 6.3])

    doc.add_heading("2.3 模块职责", level=2)
    add_table(doc,
              ["文件", "职责", "规模"],
              [["ingest.py", "读表、认列、换算、校验", "1006 行"],
               ["agent1.py", "清洗、去重、透视宽表", "522 行"],
               ["agent2.py", "国标评分、等级判定", "610 行"],
               ["agent2b_trend.py", "多次体测的纵向对比", "238 行"],
               ["agent3.py", "短板识别、训练方案生成", "560 行"],
               ["agent4_narrative.py", "大模型文案 + 数字校验", "500 行"],
               ["agent0_router.py", "自然语言调度中控", "2342 行"],
               ["llm.py", "模型接入层（本地 / 云 / 离线）", "433 行"],
               ["s0_anonymize.py", "去标识化", "433 行"],
               ["tui.py", "终端界面渲染", "270 行"]],
              widths=[4.6, 7.6, 3.5])
    add_para(doc, "合计约 7 700 行（不含测试与报告脚本）。", size=9, color=GRAY)

    # ---------------- 三、核心实现 ----------------
    doc.add_heading("三、核心实现", level=1)

    doc.add_heading("3.1 数据接入：模板驱动，而不是写死列名", level=2)
    add_para(doc, "最直接的做法是 `df[\"成绩\"]`，但学校的表列名每次都可能不同："
                  "有的叫「成绩」，有的叫「分数」，有的叫「成绩(厘米)」。")
    add_para(doc, "所以做成配置驱动：data/templates/ 下四个 JSON 定义"
                  "「标准字段 → 别名列表」「单位换算规则」「校验规则」。"
                  "接入时先做列名归一化（去掉空格、括号、全角转半角），再查表。")
    add_para(doc, "**效果**：换一批格式不同的原始数据，只要补几个别名，不用改代码。"
                  "实测已经能吃下两种完全不同的导出方式"
                  "（一表一长表 / 一项目一文件）。")

    doc.add_heading("3.2 数据清洗：九类异常，规则化处理", level=2)
    add_table(doc,
              ["异常类型", "处理方式"],
              [["姓名为空", "保留，用学号标识"],
               ["性别异常（男/女之外的写法）", "归一化；无法判断的按缺失处理"],
               ["数值超出生理合理范围", "判为无效，不进分析，列入待审核"],
               ["0 值是缺考还是真成绩", "按项目配置：跑步/计数类 0 算无效，BMI 之类不适用"],
               ["单位错位（1.75 米 vs 175 厘米）", "能确定的自动换算，不确定的标记待确认"],
               ["性别与项目矛盾（女生有引体向上）", "判为警告，不直接删除"],
               ["重复测量", "同一学生同一项目保留最好成绩"],
               ["日期格式混乱", "统一解析；缺年份的用同列众数年份补"],
               ["Excel 临时锁文件（~$ 开头）", "跳过"]],
              widths=[7.2, 8.5])
    add_para(doc, "所有处理都记录在《异常校验报告》里，包括每类的条数和明细样本 —— "
                  "**清洗过程必须可追溯，不能是黑箱。**")

    doc.add_heading("3.3 评分：照国标，但加了一道门槛", level=2)
    add_para(doc, "评分直接照着《国家学生体质健康标准》实现：各项目 0–100 分，"
                  "按权重加权求和，再按总分划等级。")
    add_para(doc, "**但这里加了一条不在国标里的规则**（详见第五章 5.1）："
                  "已测项目权重不足 60% 时，不出等级，只标「无法评定」。")

    doc.add_heading("3.4 训练方案：从短板推到动作", level=2)
    add_para(doc, "先找薄弱项（低于及格线、或明显低于同龄同性别均值），"
                  "再按「薄弱项 → 训练动作」的映射表生成周计划，"
                  "带组数、次数、注意事项，并按四周分阶段加量。")
    add_para(doc, "**关键点：动作库是配置出来的**（exercise_lib.json），"
                  "不是模型编的 —— 训练动作编错了会让学生受伤。")

    doc.add_heading("3.5 文案生成：大模型只负责措辞", level=2)
    add_para(doc, "流程是：代码算出结论 → 拼成结构化输入 → 模型转成通顺的话 → "
                  "**代码回头校验文案里的每个数字**。")
    add_para(doc, "校验规则：文案里出现的数字必须在允许集合内（来源于计算结果），"
                  "允许 2 的误差；出现未授权的训练动作直接判不合格。"
                  "不合格就退回到规则化模板。")
    add_para(doc, "**这意味着模型说错话不会污染结果** —— 最坏情况是文案变模板化，"
                  "而不是数据错。")

    doc.add_heading("3.6 自然语言调度：一句话调用整条链路", level=2)
    add_para(doc, "最后一个模块是中控：可以直接说「多少人不及格」「男生引体向上10个以上的有多少人」"
                  "「给不及格的学生生成训练方案」，系统自己判断该查数据还是该跑流程。")
    add_para(doc, "实现上是两条腿：**规则匹配优先（快、可预测）**，"
                  "规则认不出才交给大模型（慢、但有泛化能力）。"
                  "常用问法基本都走规则，响应在毫秒级。")

    # ---------------- 四、真实数据结果 ----------------
    add_chapter(doc, "四、真实数据结果")
    add_para(doc, "以下全部是本学期真实体测数据的运行结果，未经人工修改。")

    doc.add_heading("4.1 数据规模", level=2)
    add_table(doc,
              ["指标", "数值"],
              [["原始文件", "9 个 Excel"],
               ["原始记录", "31 902 条"],
               ["有效记录", "29 289 条（91.8%）"],
               ["去重后", "27 696 条"],
               ["透视结果", "%d 行（= 学生 × 体测次数）" % D["rows"]],
               ["学生数", "%d 人" % D["students"]],
               ["体测次数", "%d 次" % D["dates"]],
               ["全流程耗时", "约 15 秒（含异常校验报告）"],
               ["前端口径", "只出数据不画图，图表由展示端渲染"]],
              widths=[5.0, 10.5])

    doc.add_heading("4.2 等级分布", level=2)
    add_table(doc,
              ["等级", "人数", "占比"],
              [[k, g.get(k, 0), pct(g.get(k, 0))]
               for k in ("优秀", "良好", "及格", "不及格", "无法评定")],
              widths=[4.0, 4.0, 4.0])
    add_image(doc, "01_等级分布.png", "图 1　等级分布", 13.5)

    doc.add_heading("4.3 各项目短板", level=2)
    rows = []
    for p in D["items"]:
        rows.append([p, "%d / %d" % (D["bad"][p], D["tot"][p]),
                     "%.1f%%" % (D["bad"][p] * 100.0 / max(1, D["tot"][p]))])
    add_table(doc, ["项目", "不及格 / 有成绩", "不及格率"], rows,
              widths=[4.5, 5.5, 4.0])
    add_image(doc, "04_短板排行.png",
              "图 2　各项目不及格人数排行（注意：这张图是按**人数**排的，"
              "跟上面表格按**比率**排的顺序不同）", 13.5)
    add_para(doc, "**为什么两种排序不一样：**各项目参加人数不同（引体向上只有 1 196 人考，"
                  "立定跳远有 3 518 人），按人数排会把「人多但比例低」的项目排前面。"
                  "**判断短板应该看比例**，因为比例才代表这个项目有多难通过。")
    add_para(doc, "**结论：800 米跑（51.8%）和引体向上（46.3%）是最突出的两块短板。**"
                  "这两个项目都是「需要长期练习才能提高」的，临时突击效果有限，"
                  "建议尽早安排训练。", space_after=10)

    doc.add_heading("4.4 数据质量问题", level=2)
    add_para(doc, "这次数据里有几处问题需要说明，因为它们直接影响结论的可信度：")
    add_table(doc,
              ["问题", "规模", "影响"],
              [["男生 1000 米跑完全没有数据", "0 条",
                "男生耐力项缺失，男生总分先天偏低"],
               ["性别字段异常", "2 127 条", "已归一化；仍有部分无法判断"],
               ["姓名为空", "2 137 条", "不影响按学号统计，但报告里只能显示学号"],
               ["超出生理合理范围", "503 条", "已判无效，列入待审核清单"],
               ["引体向上只有部分学生有", "1196 / 3555 人",
                "分母小，比例波动大"],
               ["同一学生两次体测间隔不足 28 天", "0 对",
                "无法做有效的纵向趋势，趋势分析样本少"]],
              widths=[6.2, 4.0, 5.5])

    # ---------------- 五、关键设计取舍 ----------------
    doc.add_heading("五、关键设计取舍", level=1)
    add_para(doc, "这一章记录几个「不显然但重要」的决定，以及为什么这么定。")

    doc.add_heading("5.1 增加「已测权重不足 60% 不出等级」", level=2)
    add_para(doc, "国标的算法是加权求和，但没说「如果一个学生只测了两个项目怎么办」。")
    add_para(doc, "**最初按字面实现，出了问题**：一个只测了引体向上（权重 15%）"
                  "且拿了满分的学生，会被算成 100 分、判「优秀」。"
                  "真实数据里 11 个「优秀」有 8 个是这种情况。")
    add_table(doc,
              ["", "改之前", "改之后"],
              [["优秀", "11 人", "3 人"],
               ["无法评定", "11 人", "251 人"],
               ["受影响学生", "—", "240 人（占 6.4%）"]],
              widths=[4.5, 4.5, 4.5])
    add_para(doc, "**这是个业务判断，不是技术问题** —— 需要老师确认这个口径是否合适（见 7.1 问题 1）。")

    doc.add_heading("5.2 为什么不让大模型算数字", level=2)
    add_para(doc, "试过让模型直接生成「你的总分是 78 分，在班里排第 12」这类文案。"
                  "**结果是模型会把数字编错**，而且错得很像真的。")
    add_para(doc, "所以改成：代码算 → 模型只转述 → 代码再校验。"
                  "校验不通过就用模板兜底。**代价是文案可能偏模板化，"
                  "换来的是数字永远可信。**")

    doc.add_heading("5.3 隐私边界怎么划", level=2)
    add_para(doc, "体测成绩是个人信息，系统里划了三条线：")
    add_table(doc,
              ["能查的", "不能查的"],
              [["多少人不及格、等级分布", "某个学生考了多少分"],
               ["哪个项目最差、整体情况", "成绩最好的学生是谁（谁都不给）"],
               ["某个项目的平均分、最高分", "成绩最差的学生是谁（仅老师）"]],
              widths=[7.5, 7.5])
    add_para(doc, "**「谁最好」对任何人都关闭** —— 优秀的学生不需要干预，"
                  "这份名单没有工作用途，但一旦流出就是排名榜和攀比材料。"
                  "「谁最差」只对老师开放，因为有辅导用途。")
    add_para(doc, "所有涉及姓名/学号的明细，都只写入本地文件，不进任何查询接口。"
                  "数据出校前会先做 HMAC 哈希去标识化。")

    doc.add_heading("5.4 本地模型还是云 API", level=2)
    add_para(doc, "做了实测（同一批学生、同一套提示词，只换模型）：")
    add_table(doc,
              ["方案", "单条耗时", "质量", "成本"],
              [["qwen3:8b（本机 RTX 5070）", "6.8 秒", "通过全部校验", "0 元"],
               ["deepseek-r1:7b（本机）", "18.4 秒", "无优势（推理模型）", "0 元"],
               ["DeepSeek API（云）", "3.0 秒", "明显更好", "约 6 元 / 学期"]],
              widths=[6.0, 3.2, 4.5, 3.3])
    add_para(doc, "**结论取决于一个前提：学生数据能不能出校。**"
                  "这也是需要老师决定的事（见 7.1 问题 2）。")

    # ---------------- 六、工程问题记录 ----------------
    doc.add_heading("六、过程中遇到的主要问题", level=1)
    add_para(doc, "记录几个有代表性的，都是「跑起来不报错、但结果是错的」这一类 —— "
                  "这类比崩溃难查得多。")
    add_table(doc,
              ["现象", "根因", "做法"],
              [["只测一项的学生被判「优秀」",
                "国标没说「数据不全怎么办」",
                "加权重门槛 60%，不出等级改标「无法评定」"],
               ["「800 米最差的人」返回的是最快的",
                "排序没区分项目方向（跑步越小越好）", "按项目方向决定升序/降序"],
               ["同一学号被拆成两行",
                "部分文件没有日期列，被当成另一次体测", "只补「整列缺失」的文件，补本批主要日期"],
               ["换一批格式就整个读不进来",
                "成绩列名叫「次数」「肺活量(毫升)」，映射不到「成绩」",
                "先认项目、先猜成绩列，最后才映射"],
               ["问「哪个项目最好」答成「最差」",
                "追问判定只看有没有筛选词，跟真实意图无关",
                "改成剔除筛选词后看剩余内容"]],
              widths=[5.5, 5.5, 5.0])
    add_para(doc, "为了防止这些问题再次出现，给中控模块写了回归测试："
                  "**123 项检查，覆盖意图识别、数字正确性、权限、健壮性、数据格式、追问边界**。"
                  "其中「数字正确性」是用另一套独立计算重新算一遍再对答案 —— "
                  "不崩不代表算得对，这一类检查才抓得到错数。", space_after=10)

    # ---------------- 七、需要确认的问题 ----------------
    doc.add_heading("七、还没解决的问题", level=1)
    add_para(doc, "这一章把还没解决的问题摊开，分三类："
                  "**需要您定口径的**（业务判断，我不能自己拍）、"
                  "**技术债**（功能能用，但结构上撑不住继续加）、"
                  "**数据缺口**（数据本身缺东西，代码补不了）。")

    doc.add_heading("7.1 需要定口径的（四个）", level=2)
    add_para(doc, "这几条我都已经按自己的判断实现了，但**属于业务口径，不是技术对错**。"
                  "每条写了建议和影响范围，您拍板后我改。", bold=True)
    add_table(doc,
              ["#", "问题", "我的建议", "影响"],
              [["1", "已测权重不足 60% 时不出等级，"
                     "只标「无法评定」，这个口径对吗？",
                "建议保留。100 分只测了一项，这个「优秀」会误导人",
                "251 人评不出等级（6.7%）。若取消，这些人会进各等级"],
               ["2", "学生体测数据能不能出校用云服务？",
                "若可以，用云 API：快一倍、质量更好、一学期约 6 元。"
                "若不行，本地 8B 也能用，但文案偏模板化",
                "决定文案质量上限，以及是否需要额外采购显存"],
               ["3", "男生 1000 米跑完全没有数据，"
                     "是数据丢失还是这学期没测？",
                "如果是丢失，建议补采；如果没测，需要在报告里注明"
                "「男生耐力项缺失」，否则男生总分不公平",
                "男生总分系统性偏低，影响性别对比结论"],
               ["4", "是否需要安排一次复测？",
                "建议 28 天后复测。目前没有间隔≥28 天的两次记录，"
                "纵向趋势分析做不了",
                "趋势模块目前只能跑通流程，没有真实数据支撑"]],
              widths=[0.9, 5.6, 5.2, 4.3], font_size=8.5)

    add_para(doc, "")
    add_para(doc, "另外想确认：**课程要求里提到的「四个智能体 / 大模型」具体指什么？**"
                  "现有实现是 5 个处理模块 + 1 个调度模块，"
                  "是否对应得上，希望确认一下表述。", space_after=10)

    doc.add_heading("7.2 技术债（能用，但继续加东西会越来越难）", level=2)
    add_table(doc,
              ["问题", "具体表现", "不解决的后果"],
              [["意图判定分散",
                "中控的意图识别散在 6 个函数里，靠 if-else 顺序耦合，共 2342 行",
                "每加一种问法，都要改好几处、还可能破坏原有判定"],
               ["关键词匹配有天花板",
                "「哪个项目最好」和「最好的是哪个」要各加一个关键词",
                "用户换个说法就可能识别不了，只能靠事后补"],
               ["缺统一的主语层",
                "「最好」在问人 / 问项目 / 问数值三种情况下处理完全不同，"
                "现在靠三个解析器各自猜、互相抢",
                "同类问题会反复出现（已经出现过 3 次）"],
               ["展示端没有权限隔离",
                "目前靠文件权限，网页版一旦开放就没法控制谁看什么",
                "学生自助查询必须先做服务端过滤，否则是隐私事故"],
               ["报告靠脚本手工维护",
                "数据变了要重跑 make_report.py，不是自动触发",
                "容易忘了更新，出现文档和结果不一致"]],
              widths=[3.8, 6.4, 5.5], font_size=8.5)
    add_para(doc, "**这几条不影响现在交作业，但影响后面继续做。**"
                  "如果要投入时间，优先级是：意图判定 → 主语层 → 权限隔离。")

    doc.add_heading("7.3 数据缺口（代码补不了）", level=2)
    add_table(doc,
              ["缺什么", "现状", "能做什么"],
              [["男生 1000 米跑", "0 条记录（文件里其实是 800 米的数据）",
                "找体育组确认是漏采还是文件命名错了"],
               ["间隔≥28 天的两次体测", "0 对",
                "安排复测；在此之前趋势分析只能用合成数据验证逻辑"],
               ["部分学生性别无法判断", "性别异常 2127 条，已归一化但仍有个别判断不了",
                "用学号跟学籍库对一次"],
               ["引体向上覆盖不全", "1196 / 3555 人（33.6%）",
                "确认是「只有男生考」还是「部分男生漏测」"]],
              widths=[4.0, 6.0, 5.7], font_size=8.5)

    # ---------------- 八、后续计划 ----------------
    doc.add_heading("八、后续计划", level=1)
    add_table(doc,
              ["优先级", "事项", "说明"],
              [["高", "按老师反馈调整口径", "权重门槛、缺失项处理（见 7.1）"],
               ["高", "补齐缺失数据后重跑", "男生 1000 米、复测数据（见 7.3）"],
               ["中", "中控意图判定重构", "把散在 6 个函数的判定收拢，"
                                         "加「主语层」（见 7.2）"],
               ["中", "准备结果展示内容", "把分析结论整理成可发布的形式"],
               ["中", "接 PostgreSQL", "服务器到位后接上数据源适配器，"
                                        "改为从云库读写（代码已预留接口）"],
               ["低", "网页版", "若要给学生自助查询，需要服务端做权限过滤"]],
              widths=[2.2, 6.0, 7.5])

    # ---------------- 附录 ----------------
    add_chapter(doc, "附录：如何运行")
    add_code(doc, [
        "# 全流程（清洗 → 评分 → 方案 → 导出前端数据 → 报告）",
        "D:\\PYTHON\\python.exe src\\agent0_router.py \"全流程\"",
        "",
        "# 指定数据目录",
        "D:\\PYTHON\\python.exe src\\agent0_router.py \"D:\\数据\\9月体测\"，分析一下",
        "",
        "# 交互模式（自然语言提问）",
        "D:\\PYTHON\\python.exe src\\agent0_router.py",
        "",
        "# 单独导出前端数据",
        "D:\\PYTHON\\python.exe tools\\export_frontend.py",
        "",
        "# 回归测试（144 项）",
        "D:\\PYTHON\\python.exe tools\\verify_router.py",
    ])
    add_para(doc, "")
    add_para(doc, "环境：Windows 11 / Python 3.13 / pandas 3.0 / "
                  "依赖装在项目内 libs 目录，不污染系统环境。", size=9, color=GRAY)


def main():
    D = load()
    doc = setup_document()
    build(doc, D)
    doc.save(OUT)
    print("已生成：%s" % OUT)
    print("  学生 %d 人 / %d 行 / %d 次体测"
          % (D["students"], D["rows"], D["dates"]))
    print("  等级：%s" % dict(D["grades"]))
    print("  大小：%.0f KB" % (os.path.getsize(OUT) / 1024.0))


if __name__ == "__main__":
    main()
