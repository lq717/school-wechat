#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把 Markdown 交付说明转成 Word，方便发微信/QQ。

只处理这份文档用到的语法：标题、段落、粗体、行内代码、
代码块、无序列表、表格、引用块。

用法：python md2docx.py <输入.md> <输出.docx>
"""

import io
import re
import sys

sys.path.insert(0, r"E:\C++\fitness\libs")

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Cm

CN_FONT = "微软雅黑"
MONO_FONT = "Consolas"


def set_cn_font(run, name=CN_FONT):
    run.font.name = name
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), name)
    rfonts.set(qn("w:ascii"), name)
    rfonts.set(qn("w:hAnsi"), name)


def shade(paragraph_or_cell, color="F2F2F2"):
    el = paragraph_or_cell._element
    pr = el.get_or_add_tcPr() if hasattr(el, "get_or_add_tcPr") else el.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), color)
    pr.append(shd)


INLINE_CODE = re.compile(r"`([^`]+)`")
BOLD = re.compile(r"\*\*([^*]+)\*\*")


def add_runs(paragraph, text, mono_all=False):
    """处理 **粗体** 和 `行内代码`"""
    tokens = []
    pos = 0
    pattern = re.compile(r"(\*\*[^*]+\*\*|`[^`]+`)")
    for m in pattern.finditer(text):
        if m.start() > pos:
            tokens.append(("plain", text[pos:m.start()]))
        raw = m.group(0)
        if raw.startswith("**"):
            tokens.append(("bold", raw[2:-2]))
        else:
            tokens.append(("code", raw[1:-1]))
        pos = m.end()
    if pos < len(text):
        tokens.append(("plain", text[pos:]))
    if not tokens:
        tokens = [("plain", text)]

    for kind, content in tokens:
        run = paragraph.add_run(content)
        if mono_all or kind == "code":
            run.font.name = MONO_FONT
            run.font.size = Pt(9)
            run.font.color.rgb = RGBColor(0xC0, 0x39, 0x2B)
        else:
            run.font.size = Pt(10.5)
            set_cn_font(run)
        if kind == "bold":
            run.bold = True
    return paragraph


def convert(md_path, docx_path):
    text = io.open(md_path, encoding="utf-8").read()
    lines = text.split("\n")

    doc = Document()

    # 页面与默认样式
    section = doc.sections[0]
    section.left_margin = Cm(2.2)
    section.right_margin = Cm(2.2)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)

    style = doc.styles["Normal"]
    style.font.size = Pt(10.5)
    style.font.name = CN_FONT
    style.element.rPr.rFonts.set(qn("w:eastAsia"), CN_FONT)

    i = 0
    n = len(lines)
    table_buf = []

    def flush_table():
        nonlocal table_buf
        if not table_buf:
            return
        rows = [r for r in table_buf if not re.match(r"^\|[\s\-:|]+\|$", r)]
        if not rows:
            table_buf = []
            return
        cells = [[c.strip() for c in r.strip().strip("|").split("|")] for r in rows]
        cols = max(len(r) for r in cells)
        t = doc.add_table(rows=len(cells), cols=cols)
        t.style = "Table Grid"
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        for ri, row in enumerate(cells):
            # 每行不跨页断开
            tr = t.rows[ri]._tr
            trPr = tr.get_or_add_trPr()
            cant = OxmlElement("w:cantSplit")
            trPr.append(cant)
            # 首行作为表头，跨页时重复
            if ri == 0:
                hdr = OxmlElement("w:tblHeader")
                trPr.append(hdr)
            for ci in range(cols):
                cell = t.cell(ri, ci)
                cell.text = ""
                p = cell.paragraphs[0]
                add_runs(p, row[ci] if ci < len(row) else "")
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(2)
                if ri == 0:
                    for run in p.runs:
                        run.bold = True
                    shade(cell, "E8F0FE")
        doc.add_paragraph()
        table_buf = []

    while i < n:
        line = lines[i]
        stripped = line.strip()

        # 表格
        if stripped.startswith("|") and stripped.endswith("|"):
            table_buf.append(stripped)
            i += 1
            continue
        else:
            flush_table()

        # 代码块
        if stripped.startswith("```"):
            i += 1
            block = []
            while i < n and not lines[i].strip().startswith("```"):
                block.append(lines[i])
                i += 1
            i += 1
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.5)
            p.paragraph_format.space_before = Pt(4)
            p.paragraph_format.space_after = Pt(8)
            shade(p, "F7F7F7")
            for li, code_line in enumerate(block):
                run = p.add_run(code_line)
                run.font.name = MONO_FONT
                run.font.size = Pt(9)
                if li < len(block) - 1:
                    run.add_break()
            continue

        # 标题
        m = re.match(r"^(#{1,4})\s+(.*)$", stripped)
        if m:
            level = len(m.group(1))
            h = doc.add_heading(level=min(level, 4))
            add_runs(h, m.group(2))
            for run in h.runs:
                set_cn_font(run)
            if level == 1:
                h.alignment = WD_ALIGN_PARAGRAPH.CENTER
            i += 1
            continue

        # 分隔线
        if stripped in ("---", "***", "___"):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            pr = p._element.get_or_add_pPr()
            pbdr = OxmlElement("w:pBdr")
            bottom = OxmlElement("w:bottom")
            bottom.set(qn("w:val"), "single")
            bottom.set(qn("w:sz"), "6")
            bottom.set(qn("w:color"), "CCCCCC")
            pbdr.append(bottom)
            pr.append(pbdr)
            i += 1
            continue

        # 引用
        if stripped.startswith(">"):
            content = stripped.lstrip("> ").strip()
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.6)
            add_runs(p, content)
            for run in p.runs:
                run.font.color.rgb = RGBColor(0x55, 0x55, 0x55)
                run.italic = True
            i += 1
            continue

        # 无序列表
        m = re.match(r"^[-*]\s+(.*)$", stripped)
        if m:
            p = doc.add_paragraph(style="List Bullet")
            add_runs(p, m.group(1))
            i += 1
            continue

        # 有序列表
        m = re.match(r"^(\d+)[.)]\s+(.*)$", stripped)
        if m:
            p = doc.add_paragraph(style="List Number")
            add_runs(p, m.group(2))
            i += 1
            continue

        # 空行
        if not stripped:
            i += 1
            continue

        # 普通段落
        p = doc.add_paragraph()
        add_runs(p, stripped)
        p.paragraph_format.space_after = Pt(4)
        i += 1

    flush_table()
    doc.save(docx_path)
    return docx_path


if __name__ == "__main__":
    src = sys.argv[1]
    dst = sys.argv[2]
    convert(src, dst)
    print("√ " + dst)