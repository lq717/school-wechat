#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从 cloudfunctions 源码里抽出 group → action 全集，作为 OpenAPI 的事实来源。"""

import io
import json
import os
import re

ROOT = r"E:\C++\school-wechat\cloudfunctions"


def read(*parts):
    return io.open(os.path.join(ROOT, *parts), encoding="utf-8").read()


def main():
    src = read("backend", "index.ts")
    admin_src = read("backend", "admin.ts")
    exempt_src = read("backend", "exemptions.ts")
    auth_src = read("backend", "auth.ts")
    pages_src = read("backend", "query-pages.ts")
    imp_src = read("backend", "impersonation.ts")
    analysis_src = read("backend", "analysis.ts")

    out = {}

    # ── auth：index.ts 里 switch(action) 的 case ──
    m = re.search(r"if\(group==='auth'\)\{(.*?)\}else if", src, re.S)
    auth_block = m.group(1) if m else ""
    auth_actions = re.findall(r"case '(\w+)'", auth_block)
    # login/refresh/logout 在最前面单独处理
    head = src[:src.find("if(group==='auth'&&action==='login')") + 800]
    for a in ("login", "refresh", "logout", "startImpersonation", "endImpersonation"):
        if a not in auth_actions:
            auth_actions.append(a)
    out["auth"] = sorted(set(auth_actions))

    # ── admin / checkin：admin.dispatch + exemptions + query-pages ──
    admin_actions = [
        "getSessions", "getSession", "saveSession", "setSessionState",
        "getBookings", "getBookingPage", "getStudents", "updateStudents",
        "importStudents", "getResultBatches", "setPublished",
        "previewImport", "confirmImport", "reviseReport", "getReportRevisions",
        "getOverview", "getStudentPage", "getSessionPage", "getResultBatchPage",
        "getResultBatch", "getRounds", "createRound", "cleanupExpired",
    ]
    exempt_actions = sorted(set(re.findall(r"case '(\w+)'", exempt_src)))
    out["admin"] = sorted(set(admin_actions) | set(exempt_actions) | {
        "getSessionOptionPage", "getWorkbenchPage",
    })
    out["checkin"] = ["findCredential", "changeBooking", "getSessions", "getBookingPage"]

    # ── appointment ──
    appt = re.search(r"else if\(group==='appointment'\)\{(.*?)\}else if", src, re.S)
    appt_block = appt.group(1) if appt else ""
    out["appointment"] = sorted(set(re.findall(r"'([a-zA-Z]\w+)'", appt_block)))

    # ── fitness ──
    fit = src[src.find("group==='fitness'"):]
    out["fitness"] = sorted(set(re.findall(r"action==='(\w+)'", fit[:3000])))

    # 打印
    total = 0
    for g in ("auth", "admin", "checkin", "appointment", "fitness"):
        acts = out[g]
        total += len(acts)
        print("  %-12s %2d 个" % (g, len(acts)))
        for i in range(0, len(acts), 4):
            print("     " + ", ".join(acts[i:i + 4]))
    print()
    print("  合计 %d 个 action" % total)

    with io.open(os.path.join(os.path.dirname(__file__), "actions.json"), "w",
                 encoding="utf-8", newline="\n") as fp:
        json.dump(out, fp, ensure_ascii=False, indent=2)
    print("  已写出 actions.json")


if __name__ == "__main__":
    main()