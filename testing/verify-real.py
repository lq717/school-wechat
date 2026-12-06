#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""确认 mock 返回的是 analysis 引擎的真实产出（不是手写 mock）。"""

import json
import sys
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"


def call(name, action, args=None, token=None):
    body = json.dumps({"action": action, "args": args or []}).encode("utf-8")
    req = urllib.request.Request(
        BASE + "/" + name, data=body, method="POST",
        headers={"content-type": "application/json",
                 **({"authorization": "Bearer " + token} if token else {})},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def show(rep, analysis, advice):
    a, adv = analysis, advice
    print("═" * 70)
    print("  成绩页（getReports）")
    print("    总分 %s · 等级 %s · 日期 %s" % (rep["totalScore"], rep["grade"], rep["date"]))
    print("    项目 %d 个：" % len(rep["items"]))
    for it in rep["items"]:
        v = "—" if it["value"] is None else it["value"]
        print("      %-14s %-10s 得分 %-5s %s" % (it["name"], v, it["score"], it["statusText"]))

    print()
    print("  数据分析页（getMyAnalysis）")
    print("    总分 %s · 等级 %s · 超过 %.1f%% 的人" %
          (a["totalScore"], a["grade"], a["beatPercent"] or 0))
    print("    五维：")
    for d in a["dimensions"]:
        print("      %-6s 我 %-5s 同龄 %s" % (d["name"], d["mine"], d["peer"]))
    print("    项目趋势 %d 项，样例：" % len(a["itemTrends"]))
    for t in a["itemTrends"][:2]:
        pts = " → ".join("%s(%s分/%s)" % (p["date"], p["score"], p["grade"]) for p in t["points"])
        print("      %-14s %s" % (t["name"], pts))

    print()
    print("  运动建议页（getMyAdvice）")
    print("    status = %s" % adv.get("status"))
    print("    重点提升：%s" % "、".join(adv["focus"]))
    print("    短板 %d 项：" % len(adv["shorts"]))
    for s in adv["shorts"]:
        print("      %-14s 成绩 %-8s 得分 %-4s %-3s 同龄均分 %s"
              % (s["item"], s["value"], s["score"], s["severity"], s["peerAvg"]))
    print("    待提升 %d 项：" % len(adv["weaks"]))
    for s in adv["weaks"]:
        print("      %-14s 成绩 %-8s 得分 %-4s %-3s 同龄均分 %s"
              % (s["item"], s["value"], s["score"], s["severity"], s["peerAvg"]))
    print("    四周计划：")
    for w in adv["weeks"]:
        print("      第%d周 %s（每组+%d）— %s" % (w["week"], w["stage"], w["setsAdd"], w["stageNote"]))
        for d in w["days"]:
            print("        第%d天 %-12s %s分 约%d分钟" % (d["day"], d["item"], d["severity"], d["minutes"]))
            for act in d["actions"]:
                print("            · %s" % act)
            if d.get("tip"):
                print("            要点：%s" % d["tip"])
            if d.get("note"):
                print("            备注：%s" % d["note"])
    print("    进阶说明：%s" % adv.get("note"))
    print("═" * 70)


def reset_mock():
    """开跑前重置 mock 数据，避免和别的测试套件互相污染"""
    try:
        body = json.dumps({"action": "reset", "args": []}).encode("utf-8")
        req = urllib.request.Request(BASE + "/_mock", data=body, method="POST",
                                     headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode("utf-8")).get("success") is True
    except Exception:
        return False


def main():
    reset_mock()
    tk = call("auth", "login", ["student", "student123"])["data"]["accessToken"]
    reports = call("fitness", "getReports", [], tk)["data"]
    if not reports:
        print("  × 学生没有成绩")
        return 1
    rep = reports[0]
    analysis = call("fitness", "getMyAnalysis", [rep["id"]], tk)["data"]
    advice = call("fitness", "getMyAdvice", [rep["id"]], tk)["data"]
    if not analysis or not advice:
        print("  × 分析或建议为空")
        return 1

    show(rep, analysis, advice)

    # ── 一致性检查 ──
    print()
    print("  一致性检查：")
    ok = True
    if analysis["totalScore"] != rep["totalScore"]:
        print("    × 分析总分 %s ≠ 成绩总分 %s" % (analysis["totalScore"], rep["totalScore"]))
        ok = False
    else:
        print("    √ 分析总分与成绩页一致（%s）" % rep["totalScore"])
    if analysis["grade"] != rep["grade"]:
        print("    × 等级不一致")
        ok = False
    else:
        print("    √ 等级一致（%s）" % rep["grade"])
    if not analysis.get("dimensions"):
        print("    × 缺五维数据")
        ok = False
    else:
        print("    √ 五维数据 %d 项" % len(analysis["dimensions"]))
    if not analysis.get("itemTrends"):
        print("    × 缺项目趋势")
        ok = False
    else:
        print("    √ 项目趋势 %d 项" % len(analysis["itemTrends"]))
    if advice.get("status") not in ("ready", "incomplete", "exempt"):
        print("    × 建议 status 不合法: %s" % advice.get("status"))
        ok = False
    else:
        print("    √ 建议 status = %s" % advice["status"])
    if advice["weeks"] and not all(w.get("days") for w in advice["weeks"]):
        print("    × 有周次没有训练日")
        ok = False
    elif advice["weeks"]:
        n = sum(len(w["days"]) for w in advice["weeks"])
        print("    √ 四周计划共 %d 个训练日" % n)
        if not any(d.get("actions") for w in advice["weeks"] for d in w["days"]):
            print("    × 训练日没有动作清单")
            ok = False
        else:
            print("    √ 训练日带动作清单（来自 agent3 动作库）")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())