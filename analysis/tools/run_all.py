# -*- coding: utf-8 -*-
r"""
一键跑完整个分析流水线。

用法：
  python tools\run_all.py                       # 用默认目录
  $env:FITNESS_RAW_DIR="..."; python tools\run_all.py
  python tools\run_all.py --skip-agent3         # 跳过训练方案

顺序：
  s0 脱敏 → agent1 清洗 → agent2 评分 → agent2b 趋势 → agent3 方案 → 导出待审核
（s0 只在给了 --raw 原始目录时运行）
"""
import os
import sys, os, subprocess, time, argparse

# 项目根目录：优先读环境变量，否则从本文件位置推导
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
SRC = os.path.join(BASE, "src")

STEPS = [
    ("agent1.py",        "清洗格式化",      True),
    ("agent2.py",        "短板+等级评定",   True),
    ("agent2b_trend.py", "纵向趋势",        False),
    ("export_review.py", "导出待审核清单",  False),
    ("agent3.py",        "训练方案+图表",   False),
]

# 需要额外脚本生成的文件（不在 src 里）
EXTRA_STEPS = [
    ("tools/make_charts.py",         "渲染图表(PNG)", False),
    ("tools/make_quality_report.py", "生成异常校验报告(Word)", False),
]


def run(script, title):
    # script 可能带子目录（如 tools/xxx.py）
    path = os.path.join(BASE, script) if "/" in script else os.path.join(SRC, script)
    if not os.path.exists(path):
        print("  × 找不到 %s" % path)
        return False, 0
    t0 = time.perf_counter()
    r = subprocess.run([PY, path], capture_output=True, text=True,
                       encoding="utf-8", errors="replace",
                       env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    dt = time.perf_counter() - t0
    ok = (r.returncode == 0)
    print("  %s %-22s %-18s %5.2f 秒" % ("√" if ok else "×", script, title, dt))
    if not ok:
        print("    ---- 错误输出 ----")
        tail = (r.stderr or r.stdout or "").strip().splitlines()[-15:]
        for line in tail:
            print("    " + line)
    return ok, dt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-agent3", action="store_true")
    ap.add_argument("--only", default="", help="只跑指定脚本，逗号分隔")
    ap.add_argument("--with-llm", action="store_true",
                    help="额外运行大模型文案生成（慢，20 个组合约 2 分钟）")
    ap.add_argument("--llm-limit", type=int, default=20,
                    help="大模型文案处理多少个学生（默认 20）")
    args = ap.parse_args()

    print("=" * 62)
    print("体测数据分析 · 全流程")
    print("=" * 62)
    print("数据目录: %s" % os.environ.get("FITNESS_RAW_DIR", "(默认)"))
    print()

    total, failed = 0.0, []
    for script, title, required in STEPS:
        if args.skip_agent3 and script == "agent3.py":
            continue
        if args.only:
            allow = [x.strip() for x in args.only.split(",")]
            if script not in allow:
                continue
        ok, dt = run(script, title)
        total += dt
        if not ok:
            failed.append(script)
            if required:
                print("\n× 必需步骤 %s 失败，后续步骤无法继续" % script)
                break

    # 额外产出（Word 报告等），失败不算致命
    if not failed:
        for script, title, required in EXTRA_STEPS:
            if args.only:
                continue
            ok, dt = run(script, title)
            total += dt
            if not ok:
                print("    （这一步失败不影响分析结果，只是没生成该文件）")

    # 大模型文案（默认不跑：慢，且需要模型在线）
    if not failed and args.with_llm:
        script = "agent4_narrative.py"
        path = os.path.join(SRC, script)
        if os.path.exists(path):
            t0 = time.perf_counter()
            r = subprocess.run([PY, path, "--limit", str(args.llm_limit)],
                               capture_output=True, text=True,
                               encoding="utf-8", errors="replace")
            dt = time.perf_counter() - t0
            ok = (r.returncode == 0)
            print("  %s %-22s %-18s %5.2f 秒"
                  % ("√" if ok else "×", script,
                     "大模型文案(限%d人)" % args.llm_limit, dt))
            total += dt
            if not ok:
                print("    （文案生成失败不影响规则方案，plans.json 仍然可用）")
                for line in (r.stderr or "").strip().splitlines()[-8:]:
                    print("    " + line)

    print()
    print("=" * 62)
    print("总耗时 %.2f 秒" % total)
    if failed:
        print("失败模块: %s" % ", ".join(failed))
        return 1
    print("√ 全部完成")
    print()
    print("产出位置：")
    print("  data\\clean\\          清洗结果")
    print("  data\\analysis\\       分析结果 + 趋势")
    print("  data\\plans\\          训练方案 + 图表数据")
    print("  output\\              各模块文本报告 + 待审核 Excel + 异常校验报告.docx")
    return 0


if __name__ == "__main__":
    sys.exit(main())