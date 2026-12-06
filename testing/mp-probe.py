#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""小程序端接口抽测：验证学生端能拿到成绩、分析、建议、预约、免测。"""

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
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8"))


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
    f = 0

    print("════ 小程序端接口抽测 ════")
    print()

    # ---- 学生 ----
    r = call("auth", "login", ["student", "student123"])
    tk = r["data"]["accessToken"]
    print("  ✓ 学生登录")

    r = call("auth", "getStudent", [], tk)
    st = r["data"]
    print("  ✓ getStudent: %s / %s" % (st["name"], st["studentNo"]))

    r = call("fitness", "getReports", [], tk)
    reports = r["data"]
    print("  %s getReports: %d 份" % ("✓" if reports else "×", len(reports)))
    if not reports:
        f += 1

    if reports:
        rep = reports[0]
        print("     总分 %s · 等级 %s · 项目 %d · 批次 %s"
              % (rep["totalScore"], rep["grade"], len(rep["items"]), rep.get("batch")))

        r = call("fitness", "getReport", [rep["id"]], tk)
        print("  %s getReport" % ("✓" if r.get("success") else "× " + str(r.get("error"))))

        r = call("fitness", "getMyAnalysis", [rep["id"]], tk)
        if r.get("success") and r["data"]:
            d = r["data"]
            print("  ✓ getMyAnalysis: 维度 %d · 项目 %d · 历史 %d · beatPercent %s"
                  % (len(d.get("dimensions") or []), len(d.get("items") or []),
                     len(d.get("history") or []), d.get("beatPercent")))
            # 结构校验
            need = ["totalScore", "grade", "dimensions", "items", "history", "itemTrends"]
            miss = [k for k in need if k not in d]
            if miss:
                print("  × getMyAnalysis 缺字段: %s" % miss)
                f += 1
        else:
            print("  × getMyAnalysis: %s" % r.get("error"))
            f += 1

        r = call("fitness", "getMyAdvice", [rep["id"]], tk)
        if r.get("success") and r["data"]:
            a = r["data"]
            print("  ✓ getMyAdvice: status=%s · 重点 %d · 短板 %d · 周数 %d"
                  % (a.get("status"), len(a.get("focus") or []),
                     len(a.get("shorts") or []), len(a.get("weeks") or [])))
            if a.get("weeks"):
                w = a["weeks"][0]
                print("     第 %s 周「%s」%d 天" % (w.get("week"), w.get("stage"), len(w.get("days") or [])))
        else:
            print("  × getMyAdvice: %s" % r.get("error"))
            f += 1

    # ---- 预约 ----
    r = call("appointment", "getSlots", [], tk)
    slots = r["data"]
    print("  ✓ getSlots: %d 个（可约 %d）"
          % (len(slots), len([s for s in slots if s["status"] == "open"])))

    r = call("appointment", "getBookings", [], tk)
    print("  ✓ getBookings: %d 条" % len(r["data"]))

    if slots:
        s = slots[0]
        r = call("appointment", "getSlot", [s["id"]], tk)
        print("  %s getSlot: %s / %s / 余 %d"
              % ("✓" if r.get("success") else "×", s["date"], s["time"], s["remaining"]))

    # 挑一个没约过的可约场次下单
    booked_slot_ids = {b["slotId"] for b in call("appointment", "getBookings", [], tk)["data"]
                       if b["status"] in ("reserved", "checked_in")}
    free = [s for s in slots if s["status"] == "open" and s["id"] not in booked_slot_ids]
    if free:
        r = call("appointment", "createBooking",
                 [{"slotId": free[0]["id"], "requestId": "probe-1"}], tk)
        if r.get("success"):
            bid = r["data"]["id"]
            print("  ✓ createBooking: %s" % r["data"]["statusText"])
            r = call("appointment", "cancelBooking", [bid, {"requestId": "probe-2"}], tk)
            print("  %s cancelBooking: %s" % ("✓" if r.get("success") else "×",
                                              r["data"]["statusText"] if r.get("success") else r.get("error")))
        else:
            print("  × createBooking: %s %s" % (r["error"]["code"], r["error"]["message"]))
            f += 1
    else:
        print("  - createBooking 跳过（没有空闲可约场次）")

    # ---- 免测 ----
    r = call("appointment", "getExemptRounds", [], tk)
    print("  ✓ getExemptRounds: %d 个轮次" % len(r["data"]))
    r = call("appointment", "getMyExemptions", [], tk)
    print("  ✓ getMyExemptions: %d 条" % len(r["data"]))

    # ---- 联系方式 ----
    r = call("auth", "getAdminContact", [], tk)
    if r.get("success"):
        print("  ✓ getAdminContact: %s" % r["data"]["name"])

    # ---- 超管代入 ----
    print()
    r = call("auth", "login", ["super", "super123"])
    stk = r["data"]["accessToken"]
    r = call("auth", "getAccounts", [{"page": 1, "pageSize": 10}], stk)
    print("  ✓ 超管 getAccounts: %d 个账号" % r["data"]["total"])
    accs = [a for a in r["data"]["items"] if a["username"] != "super"]
    if accs:
        r = call("auth", "startImpersonation", [accs[0]["id"]], stk)
        if r.get("success"):
            print("  ✓ startImpersonation → %s（角色 %s）"
                  % (r["data"]["username"], ",".join(r["data"]["roles"]) or "学生"))
        else:
            print("  × startImpersonation: %s" % r.get("error"))
            f += 1

    # ---- 签到员 ----
    print()
    r = call("auth", "login", ["staff", "staff123"])
    ctk = r["data"]["accessToken"]
    r = call("admin", "getBookings", [], ctk)
    if r.get("success") and r["data"]:
        target = r["data"][0]
        r2 = call("checkin", "findCredential", [target["credential"]], ctk)
        print("  %s checkin/findCredential: %s"
              % ("✓" if r2.get("success") else "× " + str(r2.get("error")),
                 r2["data"]["student"]["name"] if r2.get("success") else ""))
    else:
        print("  - 签到员抽测跳过（没有预约记录）")

    print()
    print("═" * 56)
    print("  失败 %d 项" % f)
    print("═" * 56)
    return 0 if f == 0 else 1


if __name__ == "__main__":
    sys.exit(main())