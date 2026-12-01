#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
把引擎真实产出转成小程序用的 Mock 数据。

为什么需要
----------
小程序接真实后端之前，界面上得有点东西看。之前那份 mock 是照着
`agent3.py` 的规则**手写复现**的 —— 结构对，但数值是编的。

这个脚本改成直接嵌入引擎的真实产出（`export_personal.py` 导出的
`personal.json`），这样看到的内容跟引擎跑出来的一模一样：
动作库文本、预计耗时分钟、四周进阶、进阶说明、免责声明全部来自引擎。

选样标准
--------
    pass       及格、有 1 项以上短板、四周计划完整
    fail       不及格、短板多
    excellent  优秀、无短板（验证空状态）

输出的样例里姓名已经脱敏（卫**），学号是 HMAC 哈希，不含明文身份信息。

用法
----
    python tools/make_miniprogram_mock.py
    python tools/make_miniprogram_mock.py --out D:\\repo\\miniprogram\\services\\mock\\analysis.mock.ts
"""

import argparse
import io
import json
import os

BASE = (os.environ.get("FITNESS_BASE")
        or os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PERSONAL = os.path.join(BASE, "data", "export", "personal.json")

DEFAULT_OUT = os.path.join(
    os.path.expanduser("~"), "..", "school-wechat",
    "miniprogram", "services", "mock", "analysis.mock.ts")

# 选定的样例（key = "<学号哈希>|<测试日期>"）
PICKS = {
    "pass": "S00022799F8B7|2026-05-30",       # 65.5 及格，1 项短板
    "fail": "S8607CF485628|2026-05-10",       # 30.5 不及格，5 项短板
    "excellent": "S76E3D0893A5C|2026-05-23",  # 92.9 优秀，无短板
}

HEADER = '''import type {
  AnalysisService,
  MyAdvice,
  MyAnalysis,
} from '../../models/analysis'

/**
 * 分析数据的 Mock 实现。
 *
 * ★ 这三份数据是 **analysis 模块引擎的真实产出**，不是手写的：
 *   来源 `tools/export_personal.py` 导出的 personal.json
 *   （analysis.json + plans.json 合并、动作库 ID 已解析成动作文本）。
 *
 *   所以这里看到的内容 —— 短板判定、严重程度、四周计划的每天安排、
 *   预计耗时、进阶说明、免责声明 —— 跟引擎真跑出来的完全一致。
 *
 * 选样：pass 及格有短板 / fail 不及格多短板 / excellent 优秀无短板。
 * 姓名已脱敏，学号是 HMAC 哈希。
 *
 * 重新生成：`python tools/make_miniprogram_mock.py`
 * 接真实后端后整个文件可以删掉，改 `services/analysis.service.ts` 的绑定即可。
 */
'''


def ts_literal(value, indent=0):
    """把 JSON 值写成 TypeScript 字面量（缩进 2 空格）。"""
    pad = " " * indent
    inner = " " * (indent + 2)
    if isinstance(value, dict):
        if not value:
            return "{}"
        lines = ["{"]
        for k, v in value.items():
            key = k if k.isidentifier() else '"%s"' % k
            lines.append("%s%s: %s," % (inner, key, ts_literal(v, indent + 2)))
        lines.append(pad + "}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return "[]"
        lines = ["["]
        for v in value:
            lines.append("%s%s," % (inner, ts_literal(v, indent + 2)))
        lines.append(pad + "]")
        return "\n".join(lines)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--personal", default=PERSONAL)
    ap.add_argument("--out", default=DEFAULT_OUT)
    args = ap.parse_args()

    doc = json.load(io.open(args.personal, encoding="utf-8"))
    recs = doc["records"]

    missing = [k for k in PICKS.values() if k not in recs]
    if missing:
        print("✗ personal.json 里找不到这些样例：")
        for k in missing:
            print("   " + k)
        return 1

    out = [HEADER]
    for name, key in PICKS.items():
        r = recs[key]
        const = name.upper()
        out.append("const SAMPLE_%s: MyAnalysis = %s\n\n" % (
            const, ts_literal(r["分析"])))
        out.append("const ADVICE_%s: MyAdvice = %s\n\n" % (
            const, ts_literal(r["建议"])))

    out.append('''/** 用报告 ID 选样本，方便开发时看三种状态 */
type Sample = 'pass' | 'fail' | 'excellent'

const pick = (reportId: string): Sample => {
  if (reportId.indexOf('fail') >= 0) return 'fail'
  if (reportId.indexOf('excellent') >= 0) return 'excellent'
  return 'pass'
}

const ANALYSES: Record<Sample, MyAnalysis> = {
  pass: SAMPLE_PASS,
  fail: SAMPLE_FAIL,
  excellent: SAMPLE_EXCELLENT,
}

const ADVICES: Record<Sample, MyAdvice> = {
  pass: ADVICE_PASS,
  fail: ADVICE_FAIL,
  excellent: ADVICE_EXCELLENT,
}

/** 深拷贝，避免调用方改到固定样本 */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export const mockAnalysisService: AnalysisService = {
  async getMyAnalysis(reportId) {
    return clone(ANALYSES[pick(reportId)])
  },
  async getMyAdvice(reportId) {
    return clone(ADVICES[pick(reportId)])
  },
}
''')

    text = "\n".join(out)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    io.open(args.out, "w", encoding="utf-8", newline="\n").write(text)

    print("√ %s" % args.out)
    print("  %.1f KB" % (len(text.encode("utf-8")) / 1024))
    for name, key in PICKS.items():
        r = recs[key]
        a, adv = r["分析"], r["建议"]
        print("  %-10s %s  总分 %-6s %-5s 短板 %d 计划 %d 周" % (
            name, key.split("|")[1], a["totalScore"], a["grade"],
            len(adv["shorts"]), len(adv["weeks"])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
