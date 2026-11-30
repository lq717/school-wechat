# -*- coding: utf-8 -*-
r"""
生成「一项目一文件」测试夹具

================================================================
为什么要有这个脚本
================================================================
学校的另一种导出方式是「一个测试项目一个文件」，项目名写在**文件名**里，
不是写在列里。这种格式坑很多，ingest.py 里修过 9 个：

  ① 没有「测试项」列          → 从文件名推断
  ② 性别也可能没有            → 从文件名（男子/女子）推断
  ③ 表头不在第 1 行           → 自动定位
  ④ 成绩列名叫「次数」「肺活量(毫升)」 → 按项目猜
  ⑤ 成绩值带单位或引号        → 40次 / 5'05'' / 4分半
  ⑥ 日期缺年份、或是 Excel 序列号
  ⑦ 有 ~$ 临时锁文件
  ⑧ 有个「学号.xlsx」是名册，不是成绩表
  ⑨ 有的文件整列没有日期      → 补本批主要日期，否则同一学号拆两行

这个夹具本来是手工放在 data/raw_private/边界测试/ 里的。
但那是**测试数据**，不该混在「原始数据」目录里 ——
2026-11-29 清理数据时被一并删掉了，回归测试的 F 类直接挂。

所以改成**用代码生成**：
  · 跟着仓库走，谁 clone 下来都能跑
  · 不占体积（生成十几 KB）
  · 九个坑都写在代码里，比二进制文件更清楚

================================================================
用法
================================================================
  python tools\make_fixture.py                 生成到默认位置
  python tools\make_fixture.py --dir "别的目录"   指定输出目录

默认输出：data/fixtures/一项目一文件/
"""

import os
import sys

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))

DEFAULT_DIR = os.path.join(BASE, "data", "fixtures", "一项目一文件")

# 假数据 —— 名字和学号都是编的，不涉及任何真实学生
STUDENTS = [
    ("20241101", "张伟", "男"),
    ("20241102", "李娜", "女"),
    ("20241103", "王芳", "女"),
    ("20241104", "刘洋", "男"),
    ("20241105", "陈静", "女"),
]


def _write(ws, rows):
    for r in rows:
        ws.append(r)


def build(out_dir):
    from openpyxl import Workbook
    os.makedirs(out_dir, exist_ok=True)
    made = []

    def save(name, rows):
        wb = Workbook()
        ws = wb.active
        _write(ws, rows)
        p = os.path.join(out_dir, name)
        wb.save(p)
        made.append(name)
        return p

    # ---- ① 跳远：成绩单位是「米」，要换算成厘米 (2.12 → 212) ----
    save("跳远.xlsx", [["学号", "姓名", "成绩"]] + [
        [sid, nm, v] for (sid, nm, _g), v in zip(
            STUDENTS, ["2.12", "1.95", "2.05", "2.20", "1.88"])])

    # ---- ③ 表头不在第 1 行：上面还有一行标题 ----
    save("坐位体前伸.xlsx", [
        ["2026年5月学生体质健康测试 · 坐位体前屈"],
        [],
        ["学号", "姓名", "成绩"],
    ] + [[sid, nm, v] for (sid, nm, _g), v in zip(
        STUDENTS, [18.5, 21.3, 19.0, 22.1, 20.4])])

    # ---- ⑤ 时间格式带引号：5'05'' → 305 秒 ----
    save("男子1000米.xlsx", [["学号", "姓名", "成绩"]] + [
        [sid, nm, v] for (sid, nm, _g), v in zip(
            STUDENTS, ["5'05''", "4'10''", "3'17''", "5'30''", "4'45''"])])

    # ---- ② 性别从文件名推断（女子800米 → 女）；数值型成绩，无日期列 ----
    save("女子800米.xlsx", [["学号", "姓名", "成绩"]] + [
        [sid, nm, v] for (sid, nm, _g), v in zip(
            STUDENTS, [260, 285, 300, 272, 295])])

    # ---- ⑤ 单位后缀：40次 → 40 ----
    save("女子仰卧起坐.xlsx", [["学号", "姓名", "成绩"]] + [
        [sid, nm, v] for (sid, nm, _g), v in zip(
            STUDENTS, ["40次", "35次", "42次", "38次", "44次"])])

    # ---- 纯数值项目 ----
    save("引体向上.xlsx", [["学号", "姓名", "成绩"]] + [
        [sid, nm, v] for (sid, nm, _g), v in zip(
            STUDENTS, [8, 10, 12, 6, 9])])

    # ---- 唯一带「测试日期」列的文件，其余靠自动补 ----
    save("肺活量.xlsx", [
        ["学号", "姓名", "成绩", "测试日期"]] + [
        [sid, nm, v, "2026-05-23"] for (sid, nm, _g), v in zip(
            STUDENTS, [3500, 2800, 3200, 3000, 3300])])

    # ---- ⑧ 名册文件：只有学号/姓名/性别，没有成绩 —— 必须被跳过 ----
    save("学号.xlsx", [["学号", "姓名", "性别"]] +
         [[sid, nm, g] for sid, nm, g in STUDENTS])

    # ---- ⑦ Excel 临时锁文件 —— 必须被跳过 ----
    lock = os.path.join(out_dir, "~$跳远.xlsx")
    with open(lock, "wb") as f:
        f.write(b"\x00" * 64)
    made.append("~$跳远.xlsx")

    return made


def main():
    out = DEFAULT_DIR
    argv = sys.argv[1:]
    if "--dir" in argv:
        i = argv.index("--dir")
        if i + 1 < len(argv):
            out = argv[i + 1]

    print("生成「一项目一文件」测试夹具")
    print("  输出：%s" % out)
    made = build(out)
    print("  √ 生成 %d 个文件：" % len(made))
    for m in made:
        print("     %s" % m)
    print()
    print("覆盖的坑：")
    for x in ("① 项目名在文件名里", "② 性别从文件名推断",
              "③ 表头不在第 1 行", "⑤ 成绩带单位 / 带引号的时间",
              "⑦ ~$ 临时锁文件", "⑧ 名册文件混进来",
              "⑨ 部分文件没有日期列"):
        print("   %s" % x)
    return 0


if __name__ == "__main__":
    sys.exit(main())
