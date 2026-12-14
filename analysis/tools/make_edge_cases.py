# -*- coding: utf-8 -*-
r"""
边界数据压测 · 专造「老师真会做、代码没想到」的数据

每一份都是真实场景里可能出现的极端情况：
  01 只有表头没有数据          —— 导出时选错了日期范围
  02 只有 1 个学生 1 条记录     —— 小范围试点
  03 所有学生都只测了 1 项      —— 分批导出，只导了第一个项目
  04 只有一种测试项目          —— 同样只导了部分
  05 学号全是同一个            —— 导出模板填错
  06 日期全是空的              —— 时间列没导出来
  07 CSV 用 GBK 编码           —— 老系统导出
  08 成绩全是 0                —— 缺考被填成 0
  09 一个学生 200 条重复记录    —— 机器重复导入
  10 项目名全是生造的           —— 系统对接错位

用法：
  python tools\make_edge_cases.py
  python tools\stress_test.py
"""

import os
import shutil

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(BASE, "data", "raw_private", "边界测试")


def write_xlsx(path, header, rows):
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(header)
    for r in rows:
        ws.append(r)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    wb.save(path)


HDR = ["学号", "姓名", "性别", "测试项", "成绩", "测试时间"]


def build():
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT, exist_ok=True)

    # ---------- 01 只有表头 ----------
    write_xlsx(os.path.join(OUT, "01_只有表头", "空表.xlsx"), HDR, [])

    # ---------- 02 一个学生一条 ----------
    write_xlsx(os.path.join(OUT, "02_一个学生", "单人.xlsx"), HDR, [
        ["2023010001", "张伟", "男", "身高", 175, "2026-05-23"],
    ])

    # ---------- 03 所有学生只测一项 ----------
    rows = []
    for i in range(1, 21):
        rows.append(["202301%04d" % i, "学生%d" % i,
                     "男" if i % 2 else "女", "立定跳远",
                     180 + i * 3, "2026-05-23"])
    write_xlsx(os.path.join(OUT, "03_只测一项", "单项.xlsx"), HDR, rows)

    # ---------- 04 只有一种项目 ----------
    rows = []
    for i in range(1, 11):
        rows.append(["202302%04d" % i, "学生%d" % i, "男", "肺活量",
                     3000 + i * 100, "2026-05-24"])
    write_xlsx(os.path.join(OUT, "04_一种项目", "肺活量.xlsx"), HDR, rows)

    # ---------- 05 学号全一样 ----------
    rows = []
    for item, v in (("身高", 175), ("体重", 68), ("肺活量", 4000),
                    ("50米跑", 8.0), ("立定跳远", 230)):
        rows.append(["2023010001", "张伟", "男", item, v, "2026-05-23"])
    write_xlsx(os.path.join(OUT, "05_学号重复", "重复.xlsx"), HDR, rows)

    # ---------- 06 日期全空 ----------
    rows = []
    for item, v in (("身高", 170), ("体重", 65), ("肺活量", 3500)):
        rows.append(["2023030001", "李娜", "女", item, v, ""])
    write_xlsx(os.path.join(OUT, "06_没有日期", "无日期.xlsx"), HDR, rows)

    # ---------- 07 CSV 用 GBK ----------
    d = os.path.join(OUT, "07_GBK编码")
    os.makedirs(d, exist_ok=True)
    lines = [",".join(HDR)]
    for i in range(1, 6):
        lines.append("202304%04d,学生%d,男,肺活量,%d,2026-05-25"
                     % (i, i, 3000 + i * 200))
    with open(os.path.join(d, "gbk表.csv"), "w", encoding="gbk") as fp:
        fp.write("\n".join(lines))

    # ---------- 08 成绩全 0 ----------
    rows = []
    for i in range(1, 11):
        for item in ("立定跳远", "引体向上", "50米跑"):
            rows.append(["202305%04d" % i, "学生%d" % i, "男", item, 0, "2026-05-26"])
    write_xlsx(os.path.join(OUT, "08_全零成绩", "零分.xlsx"), HDR, rows)

    # ---------- 09 一个学生 200 条重复 ----------
    rows = []
    for k in range(200):
        rows.append(["2023060001", "王芳", "女", "立定跳远",
                     200 + (k % 5), "2026-05-27"])
    write_xlsx(os.path.join(OUT, "09_大量重复", "重复200.xlsx"), HDR, rows)

    # ---------- 10 生造项目名 ----------
    rows = []
    for i in range(1, 6):
        rows.append(["202307%04d" % i, "学生%d" % i, "男",
                     "体质测试一号", 88, "2026-05-28"])
        rows.append(["202307%04d" % i, "学生%d" % i, "男",
                     "神秘项目", 120, "2026-05-28"])
    write_xlsx(os.path.join(OUT, "10_未知项目", "生造.xlsx"), HDR, rows)

    print("已生成 %d 组边界数据 →" % 10, OUT)
    for d in sorted(os.listdir(OUT)):
        n = sum(len(fs) for _, _, fs in os.walk(os.path.join(OUT, d)))
        print("  %-16s %d 个文件" % (d, n))


if __name__ == "__main__":
    build()
