# -*- coding: utf-8 -*-
r"""
模型选型对比测试

用同一批学生数据、同一套提示词，跑不同模型，比三件事：
  ① 通过率  —— 生成的 JSON 能否过校验（结构/长度/禁止数字/禁止库外动作）
  ② 速度    —— 每次调用耗时
  ③ 质量    —— 输出实际长什么样（人工看）

用法：
  python tools\benchmark_models.py                    # 只测本地模型
  python tools\benchmark_models.py --with-api         # 加测 DeepSeek API
  python tools\benchmark_models.py --models qwen3:8b  # 指定模型

注意：--with-api 会把提示词发给 DeepSeek 官方服务。
      提示词里只有定性描述（"800米跑重度短板"），不含姓名/学号/具体成绩。
"""

import os
import sys
import json
import time
import argparse
import urllib.request

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
PLANS = os.path.join(BASE, "data", "plans", "plans.json")
ENV_FILE = r"D:\Langchain学习\.env"


def load_deepseek_key():
    """从 langchain 项目的 .env 读 key（如果有）"""
    if os.environ.get("DEEPSEEK_API_KEY"):
        return os.environ["DEEPSEEK_API_KEY"]
    if not os.path.exists(ENV_FILE):
        return ""
    for line in open(ENV_FILE, encoding="utf-8", errors="replace"):
        line = line.strip()
        if line.startswith("LLM_API_KEY="):
            k = line.split("=", 1)[1].strip()
            if k and "在这里填" not in k:
                return k
    return ""


def pick_samples(n=5):
    """挑 N 个不同类型的样本：等级 + 短板组合尽量分散"""
    ana = json.load(open(ANALYSIS, encoding="utf-8"))
    plans = json.load(open(PLANS, encoding="utf-8"))["plans"]
    idx = {(s["学号"], s.get("测试日期", "")): s for s in ana["students"]}

    seen = set()
    out = []
    # 先按"等级 + 短板数量"去重，拿到不同类型的
    for p in plans:
        stu = idx.get((p["学号"], p.get("测试日期", "")), p)
        key = (p.get("等级"), len(p.get("短板清单") or []),
               tuple(p.get("重点提升") or [])[:2])
        if key in seen:
            continue
        seen.add(key)
        out.append((stu, p))
        if len(out) >= n:
            break
    return out


def run_ollama(model, messages, timeout=180):
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
        "think": False,
        "options": {"temperature": 0.3, "num_predict": 1200},
    }
    req = urllib.request.Request(
        "http://127.0.0.1:11434/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        d = json.loads(r.read().decode("utf-8"))
    return (d.get("message") or {}).get("content", ""), time.perf_counter() - t0, \
        d.get("eval_count")


def run_api(model, messages, key, timeout=180):
    payload = {"model": model, "messages": messages,
               "temperature": 0.3, "max_tokens": 1200, "stream": False}
    req = urllib.request.Request(
        "https://api.deepseek.com/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json",
                 "Authorization": "Bearer " + key}, method="POST")
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        d = json.loads(r.read().decode("utf-8"))
    txt = ((d.get("choices") or [{}])[0].get("message") or {}).get("content", "")
    usage = d.get("usage") or {}
    return txt, time.perf_counter() - t0, usage.get("completion_tokens")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="qwen3:8b,deepseek-r1:7b",
                    help="本地模型，逗号分隔")
    ap.add_argument("--with-api", action="store_true", help="加测 DeepSeek API")
    ap.add_argument("--samples", type=int, default=5)
    ap.add_argument("--show", type=int, default=1, help="每个模型展示几条原文")
    args = ap.parse_args()

    # 这两个模块要用项目里的逻辑，保证提示词和校验规则与正式流程完全一致
    import llm
    import agent4_narrative as a4

    samples = pick_samples(args.samples)
    print("=" * 78)
    print("模型选型对比")
    print("=" * 78)
    print("样本数：%d 个（不同类型的学生）" % len(samples))
    for stu, p in samples:
        print("  · %-4s %-6s 短板%s"
              % (p.get("性别"), p.get("等级"),
                 "、".join(x["项目"] for x in (p.get("短板清单") or [])) or "无"))
    print()

    # 组装任务清单
    tasks = [(m, "ollama") for m in [x.strip() for x in args.models.split(",") if x.strip()]]
    if args.with_api:
        key = load_deepseek_key()
        if key:
            tasks.append(("deepseek-chat", "api"))
            print("已加载 DeepSeek API key（%s...%s）" % (key[:6], key[-4:]))
        else:
            print("[!] 没找到 DeepSeek key，跳过 API")

    print()
    summary = []

    for model, kind in tasks:
        print("─" * 78)
        print("测试模型：%s（%s）" % (model, kind))
        print("─" * 78)

        ok_cnt = 0
        times = []
        fails = []
        shown = 0

        for i, (stu, plan) in enumerate(samples, 1):
            msgs = a4.build_messages(stu, plan)
            try:
                if kind == "ollama":
                    txt, dt, out_tok = run_ollama(model, msgs)
                else:
                    txt, dt, out_tok = run_api(model, msgs, key)
            except Exception as e:
                print("  [%d/%d] 调用失败：%s" % (i, len(samples), e))
                fails.append("调用失败 %s" % e)
                continue

            times.append(dt)
            obj = llm.extract_json(txt)
            if obj is None:
                passed, problems = False, ["不是合法 JSON"]
            else:
                passed, problems = a4.validate(obj)

            if passed:
                ok_cnt += 1
                status = "√"
            else:
                status = "×"
                fails.append("；".join(problems[:2]))

            print("  [%d/%d] %s %5.1f 秒  输出 %s tokens"
                  % (i, len(samples), status, dt, out_tok))

            if not passed:
                for pb in problems[:3]:
                    print("        \u2514 %s" % pb)

            if shown < args.show and passed:
                shown += 1
                print("        ┌ 总体评价：%s" % obj.get("总体评价", ""))
                print("        ├ 短板解读：%s" % obj.get("短板解读", ""))
                print("        └ 整体评价：%s" % obj.get("训练重点", ""))

        n = max(1, len(samples))
        summary.append({
            "模型": model,
            "类型": kind,
            "通过率": "%.0f%%" % (ok_cnt * 100.0 / n),
            "平均耗时": "%.1f 秒" % (sum(times) / len(times)) if times else "—",
            "成功数": "%d/%d" % (ok_cnt, len(samples)),
            "_fails": fails,
            "_ok": ok_cnt,
            "_avg": (sum(times) / len(times)) if times else 999,
        })
        print()

    # ---- 汇总 ----
    print("=" * 78)
    print("汇总")
    print("=" * 78)
    print("%-22s %-8s %-8s %-10s %s" % ("模型", "类型", "通过率", "平均耗时", "成功/总数"))
    print("-" * 78)
    for s in summary:
        print("%-22s %-8s %-8s %-10s %s"
              % (s["模型"], s["类型"], s["通过率"], s["平均耗时"], s["成功数"]))
    print()

    # 建议
    good = [s for s in summary if s["_ok"] == len(samples)]
    if not good:
        print("[!] 没有模型做到 100% 通过。按通过率排序，建议选：")
        best = sorted(summary, key=lambda x: (-x["_ok"], x["_avg"]))[0]
        print("   %s（通过率 %s，平均 %s）" % (best["模型"], best["通过率"], best["平均耗时"]))
    else:
        fastest = sorted(good, key=lambda x: x["_avg"])[0]
        print("√ 满分通过的模型：%s" % "、".join(s["模型"] for s in good))
        print("  其中最快的是 %s（平均 %.1f 秒）" % (fastest["模型"], fastest["_avg"]))

    print()
    print("典型失败原因（说明校验在起作用）：")
    for s in summary:
        if s["_fails"]:
            print("  %s：" % s["模型"])
            for f in s["_fails"][:3]:
                print("    · %s" % f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
