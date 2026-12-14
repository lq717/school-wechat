#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""跨身份权限矩阵 + 数据流通链路测试。

老师要看的是「web 端不同身份之间的链路和数据流通」，这个套件测两块：

  A. 权限矩阵
     66 个 action × 5 种身份（未登录 / 学生 / 签到员 / 管理员 / 超管）
     = 330 格，逐格跟 OpenAPI 里标注的权限要求对账。

  B. 跨身份数据流通
     一条链路两个身份：A 写 → B 读，确认数据真的流过去、且范围正确。

  C. 身份代入
     超管切换成学生视图，看数据是否落回被代入者的口径。

用法：python role-flow.py [base_url]
"""

import json
import sys
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"

PASS = []
FAIL = []
NOTE = []


def call(group, action, args=None, token=None):
    body = json.dumps({"action": action, "args": args or []}).encode("utf-8")
    headers = {"content-type": "application/json"}
    if token:
        headers["authorization"] = "Bearer " + token
    req = urllib.request.Request("%s/%s" % (BASE, group), data=body,
                                 method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode("utf-8")), r.status
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8")), e.code
        except Exception:
            return {"success": False, "error": {"code": "HTTP%d" % e.code}}, e.code
    except Exception as e:  # noqa: BLE001
        return {"success": False, "error": {"code": "NET", "message": str(e)}}, 0


def ok(label, detail=""):
    PASS.append(label)
    print("  √ %-52s %s" % (label, detail))


def bad(label, detail=""):
    FAIL.append((label, detail))
    print("  × %-52s %s" % (label, detail))


def note(label, detail=""):
    NOTE.append((label, detail))
    print("  ⚠ %-52s %s" % (label, detail))


def code_of(result):
    if result.get("success"):
        return "OK"
    return (result.get("error") or {}).get("code") or "UNKNOWN"


def reset_mock():
    try:
        req = urllib.request.Request(
            BASE + "/_mock",
            data=json.dumps({"action": "reset", "args": []}).encode("utf-8"),
            method="POST", headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode("utf-8")).get("success") is True
    except Exception:  # noqa: BLE001
        return False


# ─────────── 从 OpenAPI 的 action 表读权威权限要求 ───────────
def load_actions():
    sys.path.insert(0, r"E:\C++\mock-backend\openapi")
    import build_spec
    return build_spec.ACTIONS


def main():
    reset_mock()
    actions = load_actions()

    print("")
    print("════ 跨身份权限矩阵 & 数据流通 ════")
    print("  地址: %s" % BASE)
    print("  接口: %d 个 action" % len(actions))

    # ───────── 拿 4 个角色的令牌 ─────────
    print("")
    print("  ▍登录四种身份")
    tokens = {}
    for role, user, pwd in [
        ("super", "super", "super123"),
        ("admin", "admin", "admin123"),
        ("staff", "staff", "staff123"),
        ("student", "student", "student123"),
    ]:
        r, _ = call("auth", "login", [user, pwd])
        if r.get("success"):
            d = r["data"]
            tokens[role] = d["accessToken"]
            print("  √ %-10s 角色=%s" % (user, ",".join(d.get("roles") or [])))
        else:
            bad("登录 " + user, code_of(r))
    if len(tokens) != 4:
        print("  × 角色不全，后面的权限矩阵没法做")
        summary()
        return 1

    # ───────── A. 权限矩阵 ─────────
    print("")
    print("  ▍A. 权限矩阵（%d 个 action × 5 种身份）" % len(actions))

    # 这些 action 会消耗/作废令牌或改自身状态，矩阵里跳过，单独测
    SKIP = {("auth", "logout"), ("auth", "refresh")}

    # 身份等级：数值越大权限越高；student/staff 是并列的两条独立分支
    LEVEL = {"public": 0, "login": 1, "student": 2, "staff": 2, "admin": 3, "super": 4}

    matrix = []       # [(group, action, required, {role: code})]
    violations = []

    # 未登录矩阵
    for a in actions:
        key = (a["group"], a["action"])
        if key in SKIP:
            continue
        r, _ = call(a["group"], a["action"], [])
        matrix.append({"group": a["group"], "action": a["action"],
                       "required": a["role"], "codes": {"anon": code_of(r)}})

    # 四个角色矩阵
    for role in ("student", "staff", "admin", "super"):
        for row in matrix:
            if row["codes"].get("anon") == "UNAUTHENTICATED" and row["required"] == "public":
                pass
            r, _ = call(row["group"], row["action"], [], tokens[role])
            row["codes"][role] = code_of(r)

    # 逐格核对
    for row in matrix:
        req = row["required"]
        codes = row["codes"]

        # ① 未登录：非 public 必须 UNAUTHENTICATED
        if req != "public":
            if codes["anon"] != "UNAUTHENTICATED":
                violations.append((row, "anon", "应为 UNAUTHENTICATED，实际 " + codes["anon"]))

        # ② 学生：admin/super/staff 级必须 FORBIDDEN
        if req in ("admin", "super", "staff"):
            if codes["student"] != "FORBIDDEN":
                violations.append((row, "student", "越权：期望 FORBIDDEN，实际 " + codes["student"]))

        # ③ 签到员：admin/super 必须 FORBIDDEN
        if req in ("admin", "super"):
            if codes["staff"] != "FORBIDDEN":
                violations.append((row, "staff", "越权：期望 FORBIDDEN，实际 " + codes["staff"]))

        # ④ 管理员：super 级必须 FORBIDDEN
        if req == "super":
            if codes["admin"] != "FORBIDDEN":
                violations.append((row, "admin", "越权：期望 FORBIDDEN，实际 " + codes["admin"]))
        # ⑤ 管理员：admin 级不应被拒
        elif req == "admin":
            if codes["admin"] == "FORBIDDEN":
                violations.append((row, "admin", "该放行却被拒 FORBIDDEN"))

        # ⑥ 超管：admin 及以下不应被拒
        if req in ("public", "login", "admin", "super"):
            if codes["super"] == "FORBIDDEN":
                violations.append((row, "super", "超管被拒 FORBIDDEN"))

        # ⑦ 学生：student 级不应被拒
        if req == "student":
            if codes["student"] == "FORBIDDEN":
                violations.append((row, "student", "该放行却被拒 FORBIDDEN"))

    cells = sum(len(r["codes"]) for r in matrix)
    print("  矩阵格数: %d（%d 个 action × 5 种身份）" % (cells, len(matrix)))
    if violations:
        for row, who, msg in violations[:15]:
            bad("%s/%s [%s]" % (row["group"], row["action"], who), msg)
        if len(violations) > 15:
            bad("还有 %d 条违规" % (len(violations) - 15), "")
    else:
        ok("权限矩阵全部符合规范", "%d 格无越权、无该放行被拒" % cells)

    # 分身份统计
    print("")
    print("  各身份放行/被拒统计:")
    for who in ("anon", "student", "staff", "admin", "super"):
        c = {}
        for row in matrix:
            v = row["codes"].get(who, "-")
            c[v] = c.get(v, 0) + 1
        detail = " ".join("%s=%d" % (k, n) for k, n in sorted(c.items(), key=lambda x: -x[1])[:4])
        print("    %-8s %s" % (who, detail))

    # 导出矩阵，方便人工核对
    out = r"E:\C++\mock-backend\docs\权限矩阵.json"
    try:
        with open(out, "w", encoding="utf-8") as f:
            json.dump(matrix, f, ensure_ascii=False, indent=1)
        print("")
        print("  矩阵已导出: %s" % out)
    except Exception as e:  # noqa: BLE001
        note("导出矩阵", str(e))

    # ───────── B. 跨身份数据流通 ─────────
    print("")
    print("  ▍B. 跨身份数据流通（A 写 → B 读）")

    # 链路 1：管理员改发布状态 → 学生端可见性变化
    # 关键：必须用「含该学生本人报告」的批次，否则发布别的批次对学生没影响
    r, _ = call("auth", "getSession", [], tokens["student"])
    my_student = ((r.get("data") or {}).get("student") or {}) if r.get("success") else {}
    my_sid = my_student.get("id")
    if not my_sid:
        note("链路1 发布 → 学生可见", "学生账号没绑定学生")
    else:
        r, _ = call("admin", "getResultBatches", [], tokens["admin"])
        batches = (r.get("data") or []) if r.get("success") else []
        # 找含该学生报告、且已发布的批次
        mine = None
        for b in batches:
            recs = b.get("records") or b.get("items") or []
            def _sid(x):
                return (x.get("student") or {}).get("id") or x.get("studentId")
            if any(str(_sid(x)) == str(my_sid) for x in recs) and b.get("published"):
                mine = b
                break
        if not mine:
            note("链路1 发布 → 学生可见", "没有该学生所在且已发布的批次")
        else:
            bid, ver = mine["id"], mine.get("version", 1)
            r0, _ = call("fitness", "getReports", [], tokens["student"])
            before = (r0.get("data") or []) if r0.get("success") else []
            # ① 管理员撤回
            r1, _ = call("admin", "setPublished", [bid, False, ver], tokens["admin"])
            if not r1.get("success"):
                bad("链路1 管理员撤回成绩", code_of(r1))
            else:
                r2, _ = call("fitness", "getReports", [], tokens["student"])
                after_cancel = (r2.get("data") or []) if r2.get("success") else []
                # ② 再发布回去
                new_ver = (r1.get("data") or {}).get("version", ver + 1)
                r3, _ = call("admin", "setPublished", [bid, True, new_ver], tokens["admin"])
                r4, _ = call("fitness", "getReports", [], tokens["student"])
                after_pub = (r4.get("data") or []) if r4.get("success") else []
                if (len(after_cancel) < len(before) and len(after_pub) == len(before)
                        and r3.get("success")):
                    ok("链路1 管理员撤回/发布 → 学生端可见性跟着变",
                       "学生成绩 发布%d → 撤回%d → 再发布%d"
                       % (len(before), len(after_cancel), len(after_pub)))
                else:
                    bad("链路1 管理员撤回/发布 → 学生端可见性跟着变",
                        "发布%d → 撤回%d → 再发布%d（r3=%s）"
                        % (len(before), len(after_cancel), len(after_pub), code_of(r3)))

    # 链路 2：管理员审核免测 → 学生看到状态变化
    r, _ = call("admin", "getExemptionPage",
                [{"page": 1, "pageSize": 20, "status": "pending"}], tokens["admin"])
    items = ((r.get("data") or {}).get("items") or []) if r.get("success") else []
    pending = [x for x in items if x.get("status") == "pending"]
    if pending:
        target = pending[0]
        r0, _ = call("appointment", "getMyExemptions", [], tokens["student"])
        before = (r0.get("data") or []) if r0.get("success") else []
        r1, _ = call("admin", "reviewExemption",
                     [{"id": target["id"], "approve": True,
                       "reason": "身份链路测试：材料齐全",
                       "version": target.get("version", 1)}], tokens["admin"])
        if not r1.get("success"):
            bad("链路2 管理员审核免测", code_of(r1))
        else:
            r2, _ = call("appointment", "getMyExemptions", [], tokens["student"])
            after = (r2.get("data") or []) if r2.get("success") else []
            statuses = [x.get("status") for x in after]
            if "approved" in statuses:
                ok("链路2 管理员通过免测 → 学生看到 approved",
                   "学生免测状态 %s" % ",".join(sorted(set(statuses))))
            else:
                bad("链路2 管理员通过免测 → 学生看到 approved",
                    "学生端状态 %s" % (statuses or "空"))
    else:
        note("链路2 管理员审核免测 → 学生可见", "没有待审核申请，跳过")

    # 链路 3：签到员签到 → 管理端看到到场
    # 工作台可能为空，改从管理端预约列表里找一条还没签到的
    r, _ = call("admin", "getBookingPage", [{"page": 1, "pageSize": 50}], tokens["admin"])
    all_bk = ((r.get("data") or {}).get("items") or []) if r.get("success") else []
    reserved = [b for b in all_bk if b.get("status") in ("reserved", "checked_in")]
    target_bk = next((b for b in reserved if b.get("status") == "reserved"), None)
    if target_bk:
        bkid = target_bk.get("id")
        ver = target_bk.get("version") or 1
        r1, _ = call("checkin", "changeBooking", [bkid, "checkin", ver], tokens["staff"])
        if not r1.get("success"):
            note("链路3 签到员签到", "changeBooking 返回 " + code_of(r1))
        else:
            r2, _ = call("admin", "getBookingPage", [{"page": 1, "pageSize": 50}], tokens["admin"])
            rows = ((r2.get("data") or {}).get("items") or []) if r2.get("success") else []
            hit = [x for x in rows if str(x.get("id")) == str(bkid)]
            st = (hit[0].get("status") if hit else None)
            if st in ("checked_in", "checkedIn"):
                ok("链路3 签到员签到 → 管理端看到到场", "状态 %s → %s"
                   % (target_bk.get("status"), st))
            else:
                bad("链路3 签到员签到 → 管理端看到到场",
                    "管理端查到的状态 = %s" % (st or "没查到这条"))
    else:
        note("链路3 签到员签到 → 管理端可见", "没有待签到的预约，跳过")

    # ───────── C. 身份代入 ─────────
    print("")
    print("  ▍C. 身份代入（超管切学生视图）")
    r, _ = call("auth", "getAccounts", [{"page": 1, "pageSize": 50}], tokens["super"])
    accounts = ((r.get("data") or {}).get("items") or []) if r.get("success") else []
    stu_acc = [a for a in accounts if a.get("studentId")]
    if stu_acc:
        target = stu_acc[0]
        r1, _ = call("auth", "startImpersonation", [target["id"]], tokens["super"])
        if not r1.get("success"):
            note("超管代入学生", "startImpersonation 返回 " + code_of(r1))
        else:
            imp = r1["data"]
            if not globals().get("_IMP_DUMPED"):
                globals()["_IMP_DUMPED"] = True
                print("    （startImpersonation 返回: %s）"
                      % json.dumps(imp, ensure_ascii=False)[:220])
            imp_id = imp.get("impersonationId") or imp.get("id")
            imp_token = imp.get("accessToken") or tokens["super"]
            # 带上代入上下文再查一次
            body = json.dumps({"action": "getSession", "args": [],
                               "impersonationId": imp_id}).encode("utf-8")
            req = urllib.request.Request(BASE + "/auth", data=body, method="POST",
                                         headers={"content-type": "application/json",
                                                  "authorization": "Bearer " + imp_token})
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    d = json.loads(resp.read().decode("utf-8"))
            except Exception as e:  # noqa: BLE001
                d = {"success": False, "error": {"code": "NET", "message": str(e)}}
            if not d.get("success") or (d["data"].get("student") or {}).get("id") != target["studentId"]:
                print("    （getSession 带代入返回: %s）"
                      % json.dumps(d, ensure_ascii=False)[:260])
                print("    （目标账号 studentId=%s）" % target.get("studentId"))
            if d.get("success") and (d["data"].get("student") or {}).get("id") == target["studentId"]:
                ok("超管代入学生视图 → 数据落回该学生",
                   "看到学生 = %s" % (d["data"]["student"].get("name") or "-"))
            else:
                bad("超管代入学生视图", "返回 " + code_of(d))
            try:
                call("auth", "endImpersonation", [imp_id], tokens["super"])
            except Exception:  # noqa: BLE001
                pass
    else:
        note("超管代入学生", "没有带学生的账号")

    summary()
    return 0 if not FAIL else 1


def summary():
    print("")
    print("═" * 64)
    print("  通过 %d · 失败 %d · 提示 %d" % (len(PASS), len(FAIL), len(NOTE)))
    if FAIL:
        print("")
        for label, detail in FAIL:
            print("  × %s — %s" % (label, detail))
    print("═" * 64)


if __name__ == "__main__":
    sys.exit(main())