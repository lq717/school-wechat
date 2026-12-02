# -*- coding: utf-8 -*-
r"""
边界压测 · 一键跑完所有极端数据

配合 tools\make_edge_cases.py 生成的 10 组数据使用。

为什么要专门做这个
================================================================
正常数据跑一百遍也发现不了的问题，极端数据跑一次就暴露。
本项目实测过的教训：

  · pandas 3.0 改了 astype(str) 的行为（NaN 不再变成 "nan"）
    → 整个项目的字符串处理全受影响，正常数据里因为极少有空值，
      从来没暴露过。

  · 空 DataFrame 上 df.apply(axis=1) 返回的是 DataFrame 不是 Series
    → export_review 在「0 条异常记录」时崩，而正常数据永远有异常记录。

  · 0 行 CSV 读回来 is_valid 是 object 类型
    → df[object_series] 被当成「选列」而不是布尔筛选，
      得到 0 列的 DataFrame，后续访问任何列都 KeyError。

  · make_charts 在数据全为 0 时抛 ValueError: All wedge sizes are zero
    → 而这本来是「今天这批数据全判无效」的正常情况，不是错误。

这四类问题全都是「真实数据不会触发、但换个场景一定触发」的。
所以这个压测要定期跑。

用法：
  python tools\make_edge_cases.py      # 先生成数据（只需一次）
  python tools\stress_test.py          # 跑全部用例
  python tools\stress_test.py --only 01_只有表头
"""

import os
import sys
import time
import shutil
import argparse
import subprocess

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "src")
CASES = os.path.join(BASE, "data", "raw_private", "边界测试")
ROUTER = os.path.join(SRC, "agent0_router.py")

# 每组用例「应该」的表现。写在这里，跑的时候自动对照。
EXPECT = {
    "01_只有表头":  "不崩，产出一份说明「没有数据」",
    "02_一个学生":  "不崩，出 1 个学生的结果",
    "03_只测一项":  "不崩，全部判「无法评定」（权重不足）",
    "04_一种项目":  "不崩，同上",
    "05_学号重复":  "不崩，识别为同一个人",
    "06_没有日期":  "不崩，日期缺失不致命",
    "07_GBK编码":   "不崩，GBK 的 CSV 也能读",
    "08_全零成绩":  "不崩，0 分记录被判无效",
    "09_大量重复":  "不崩，200 条重复自动去重",
    "10_未知项目":  "不崩，全判无效，不画图",
}


def run_case(path, timeout=180):
    """跑一组用例，返回 (成功, 耗时, 失败环节, 输出尾)"""
    env = {**os.environ,
           "PYTHONIOENCODING": "utf-8",
           "FITNESS_RAW_DIR": path}
    t0 = time.perf_counter()
    try:
        r = subprocess.run([sys.executable, ROUTER, "全流程跑一遍"],
                           capture_output=True, text=True,
                           encoding="utf-8", errors="replace",
                           env=env, timeout=timeout)
        dt = time.perf_counter() - t0
        out = (r.stdout or "") + (r.stderr or "")
        if r.returncode == 0:
            return True, dt, "", out

        # 从输出里找是哪一步挂的
        fail_at = ""
        for line in out.splitlines():
            s = line.strip()
            if s.startswith("运行 ") and ("×" in s or "x " in s):
                fail_at = s.split()[1] if len(s.split()) > 1 else s
                break
        return False, dt, fail_at, out
    except subprocess.TimeoutExpired:
        return False, timeout, "超时", "超过 %d 秒未完成" % timeout


def main():
    ap = argparse.ArgumentParser(description="边界数据压测")
    ap.add_argument("--only", help="只跑名字包含这个字符串的用例")
    ap.add_argument("--timeout", type=int, default=180)
    ap.add_argument("--verbose", action="store_true", help="失败时打印完整输出")
    args = ap.parse_args()

    if not os.path.isdir(CASES):
        print("找不到用例目录：%s" % CASES)
        print("先运行：python tools\\make_edge_cases.py")
        return 2

    dirs = sorted(d for d in os.listdir(CASES)
                  if os.path.isdir(os.path.join(CASES, d)))
    if args.only:
        dirs = [d for d in dirs if args.only in d]

    if not dirs:
        print("没有匹配的用例")
        return 2

    print("=" * 74)
    print("边界数据压测  ·  %d 组用例" % len(dirs))
    print("=" * 74)
    print()

    results = []
    for d in dirs:
        p = os.path.join(CASES, d)
        ok, dt, fail_at, out = run_case(p, args.timeout)
        results.append((d, ok, dt, fail_at, out))
        mark = "√" if ok else "×"
        extra = "" if ok else "  ← %s" % (fail_at or "未知环节")
        print("  %s %-16s %5.1f 秒%s" % (mark, d, dt, extra))

    n_ok = sum(1 for r in results if r[1])
    n = len(results)

    print()
    print("=" * 74)
    if n_ok == n:
        print("√ 全部 %d 组通过" % n)
    else:
        print("× %d / %d 通过，%d 组失败" % (n_ok, n, n - n_ok))
        print()
        for d, ok, dt, fail_at, out in results:
            if ok:
                continue
            print("─" * 74)
            print("失败用例：%s（卡在 %s）" % (d, fail_at or "?"))
            print("预期表现：%s" % EXPECT.get(d, "（未登记）"))
            print()
            tail = [l for l in out.strip().splitlines() if l.strip()][-12:]
            for line in tail:
                print("  " + line)
            print()

    # 恢复真实数据（压测会把 output 覆盖成边界数据的结果）
    real = os.path.join(BASE, "data", "raw", "anon_2026H1_latest")
    if os.path.isdir(real):
        print("=" * 74)
        print("压测结束，恢复真实数据的分析结果 ……")
        env = {**os.environ, "PYTHONIOENCODING": "utf-8",
               "FITNESS_RAW_DIR": real}
        r = subprocess.run([sys.executable, ROUTER, "全流程跑一遍"],
                           capture_output=True, text=True,
                           encoding="utf-8", errors="replace", env=env)
        print("  %s" % ("√ 已恢复" if r.returncode == 0 else "× 恢复失败，请手动重跑"))
    else:
        print()
        print("[!] 找不到真实数据目录，output 里现在是边界测试的结果。")
        print("    请手动重跑：$env:FITNESS_RAW_DIR = \"...\"; agent0_router.py \"全流程跑一遍\"")

    return 0 if n_ok == n else 1


if __name__ == "__main__":
    sys.exit(main())
