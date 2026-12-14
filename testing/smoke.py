#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
mock 后端冒烟测试：把 admin-web 会调的每个接口都打一遍，检查返回结构。

用法：python smoke.py [base_url]
"""

import json
import sys
import time
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"

STATE = {}
PASS = []
FAIL = []


def call(name, action, args=None, token=None):
    body = json.dumps({"action": action, "args": args or []}).encode("utf-8")
    req = urllib.request.Request(
        "%s/%s" % (BASE, name), data=body, method="POST",
        headers={"content-type": "application/json",
                 **({"authorization": "Bearer " + token} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read().decode("utf-8")), r.status
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode("utf-8")), e.code


def ok(label, result, status, check=None):
    if not result.get("success"):
        FAIL.append((label, "%s/%s" % (status, result.get("error", {}).get("code")),
                     result.get("error", {}).get("message")))
        print("  × %-42s %s %s" % (label, result.get("error", {}).get("code"),
                                   result.get("error", {}).get("message", "")[:40]))
        return None
    data = result.get("data")
    if check:
        try:
            check(data)
        except AssertionError as e:
            FAIL.append((label, "结构不符", str(e)))
            print("  × %-42s 结构不符: %s" % (label, e))
            return data
    PASS.append(label)
    print("  √ %-42s" % label)
    return data


def expect(cond, msg):
    assert cond, msg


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
    print()
    print("════ mock 后端冒烟测试 ════")
    print("  地址:", BASE)
    print()

    # ── 认证 ──
    print("  ▍认证")
    r, s = call("auth", "login", ["admin", "admin123"])
    d = ok("auth/login (管理员)", r, s, lambda x: expect("administrator" in x["roles"], "缺 administrator 角色"))
    STATE["admin"] = d["accessToken"] if d else None

    r, s = call("auth", "login", ["super", "super123"])
    d = ok("auth/login (超级管理员)", r, s, lambda x: expect("super_administrator" in x["roles"], "缺超管角色"))
    STATE["super"] = d["accessToken"] if d else None

    r, s = call("auth", "login", ["staff", "staff123"])
    d = ok("auth/login (签到员)", r, s, lambda x: expect("checkin_staff" in x["roles"], "缺签到员角色"))
    STATE["staff"] = d["accessToken"] if d else None

    r, s = call("auth", "login", ["student", "student123"])
    d = ok("auth/login (学生)", r, s)
    STATE["student"] = d["accessToken"] if d else None

    # 负面：错密码
    r, s = call("auth", "login", ["admin", "wrong"])
    if not r.get("success") and r.get("error", {}).get("code") == "UNAUTHENTICATED":
        PASS.append("auth/login 错密码被拒")
        print("  √ %-42s" % "auth/login 错密码被拒")
    else:
        FAIL.append(("auth/login 错密码被拒", "未拒绝", ""))
        print("  × %-42s" % "auth/login 错密码被拒")

    # 负面：停用账号
    r, s = call("auth", "login", ["disabled", "disabled123"])
    if not r.get("success"):
        PASS.append("auth/login 停用账号被拒")
        print("  √ %-42s" % "auth/login 停用账号被拒")
    else:
        FAIL.append(("auth/login 停用账号被拒", "未拒绝", ""))
        print("  × %-42s" % "auth/login 停用账号被拒")

    A = STATE["admin"]
    S = STATE["super"]

    r, s = call("auth", "getSession", [], A)
    ok("auth/getSession", r, s, lambda x: expect("roles" in x, "缺 roles"))

    # 刷新
    r, s = call("auth", "login", ["admin", "admin123"])
    rt = r["data"]["refreshToken"]
    r, s = call("auth", "refresh", [rt])
    ok("auth/refresh", r, s, lambda x: expect(x.get("accessToken"), "缺 accessToken"))

    r, s = call("auth", "logout", [], A)
    ok("auth/logout", r, s)

    # ── 总览 / 场次 ──
    print()
    print("  ▍总览与场次")
    r, s = call("admin", "getOverview", [], A)
    d = ok("admin/getOverview", r, s, lambda x: expect(
        all(k in x for k in ("day", "booked", "signed", "pending", "pendingBatches", "sessions", "colleges")),
        "字段不全"))
    if d:
        STATE["sessionId"] = d["sessions"][0]["id"]

    r, s = call("admin", "getSessions", [], A)
    ok("admin/getSessions", r, s, lambda x: expect(isinstance(x, list) and len(x) > 0, "空列表"))

    r, s = call("admin", "getSession", [STATE["sessionId"]], A)
    d = ok("admin/getSession", r, s)
    ver = d["version"] if d else 1

    r, s = call("admin", "setSessionState", [STATE["sessionId"], "paused", ver], A)
    d = ok("admin/setSessionState", r, s, lambda x: expect(x["state"] == "paused", "状态没变"))
    ver2 = d["version"] if d else ver + 1

    # 乐观锁冲突
    r, s = call("admin", "setSessionState", [STATE["sessionId"], "open", ver], A)
    if not r.get("success") and r.get("error", {}).get("code") == "CONFLICT":
        PASS.append("admin/setSessionState 版本冲突被拒（乐观锁）")
        print("  √ %-42s" % "admin/setSessionState 版本冲突被拒（乐观锁）")
    else:
        FAIL.append(("admin/setSessionState 版本冲突", "没报 CONFLICT", ""))
        print("  × %-42s" % "admin/setSessionState 版本冲突被拒（乐观锁）")

    # 新建场次
    new_session = {
        "title": "mock 新建场次", "date": "2026-12-10",
        "startTime": "09:00", "endTime": "11:00", "location": "测试场地",
        "capacity": 50, "state": "open",
        "bookingDeadline": "2026-12-09", "checkInDeadline": "2026-12-10",
    }
    r, s = call("admin", "saveSession", [new_session], A)
    ok("admin/saveSession (新建)", r, s, lambda x: expect(x["title"] == "mock 新建场次", "标题不对"))

    r, s = call("admin", "getSessionPage", [{"page": 1, "pageSize": 10}], A)
    ok("admin/getSessionPage", r, s, lambda x: expect("total" in x and "items" in x, "缺分页字段"))

    # ── 预约 ──
    print()
    print("  ▍预约与签到")
    r, s = call("admin", "getBookings", [], A)
    ok("admin/getBookings", r, s, lambda x: expect(isinstance(x, list), "不是列表"))

    r, s = call("admin", "getBookingPage", [{"page": 1, "pageSize": 10}], A)
    d = ok("admin/getBookingPage", r, s, lambda x: expect(
        all(k in x for k in ("items", "total", "page", "pageSize")), "缺分页字段"))
    if d and d.get("items"):
        STATE["bookingId"] = d["items"][0]["id"]
        STATE["bookingVer"] = d["items"][0]["version"]
        STATE["credential"] = d["items"][0]["credential"]

    # 签到员查人
    r, s = call("checkin", "findCredential", [STATE.get("credential", "x")], STATE["staff"])
    ok("checkin/findCredential (签到员)", r, s, lambda x: expect("student" in x, "缺 student"))

    # 管理员也能查
    r, s = call("checkin", "findCredential", [STATE.get("credential", "x")], A)
    ok("checkin/findCredential (管理员)", r, s)

    # 学生不能查
    r, s = call("checkin", "findCredential", [STATE.get("credential", "x")], STATE["student"])
    if not r.get("success") and r.get("error", {}).get("code") == "FORBIDDEN":
        PASS.append("checkin/findCredential 学生被拒（越权）")
        print("  √ %-42s" % "checkin/findCredential 学生被拒（越权）")
    else:
        FAIL.append(("checkin/findCredential 越权", "学生竟然能查", ""))
        print("  × %-42s" % "checkin/findCredential 学生被拒（越权）")

    r, s = call("checkin", "changeBooking", [STATE.get("bookingId"), "checkin", STATE.get("bookingVer")], STATE["staff"])
    ok("checkin/changeBooking", r, s, lambda x: expect(x["status"] in ("checked_in", "entered", "completed"), "状态不对"))

    # ── 学生 ──
    print()
    print("  ▍学生管理")
    r, s = call("admin", "getStudents", [], A)
    d = ok("admin/getStudents", r, s, lambda x: expect(len(x) == 40, "学生数不是 40"))
    if d:
        STATE["studentIds"] = [d[0]["id"], d[1]["id"]]
        STATE["realStudentNo"] = d[0]["studentNo"]

    r, s = call("admin", "getStudentPage", [{"page": 1, "pageSize": 5}], A)
    ok("admin/getStudentPage", r, s, lambda x: expect("colleges" in x and "items" in x, "缺 colleges"))

    r, s = call("admin", "updateStudents", [STATE["studentIds"], {"college": "信息学院", "className": "计科2401"}], A)
    ok("admin/updateStudents", r, s, lambda x: expect(len(x) == 2, "返回条数不对"))

    r, s = call("admin", "importStudents", ["学号,姓名\n20269901,新生甲\n20269902,新生乙"], A)
    ok("admin/importStudents", r, s, lambda x: expect(x == 2, "导入数量不对"))

    # ── 成绩批次 ──
    print()
    print("  ▍成绩与导入")
    r, s = call("admin", "getResultBatches", [], A)
    d = ok("admin/getResultBatches", r, s, lambda x: expect(len(x) == 2, "批次不是 2 个"))
    if d:
        STATE["batchId"] = d[0]["id"]
        STATE["batchVer"] = d[0]["version"]
        STATE["reportId"] = d[0]["records"][0]["report"]["id"]

    r, s = call("admin", "getResultBatchPage", [{"page": 1, "pageSize": 10}], A)
    ok("admin/getResultBatchPage", r, s, lambda x: expect("total" in x, "缺 total"))

    r, s = call("admin", "getResultBatch", [STATE["batchId"]], A)
    ok("admin/getResultBatch", r, s, lambda x: expect("records" in x, "缺 records"))

    r, s = call("admin", "setPublished", [STATE["batchId"], False, STATE["batchVer"]], A)
    d = ok("admin/setPublished", r, s, lambda x: expect(x["published"] is False, "没取消发布"))
    # 恢复发布状态：否则后面的学生端测试会看不到成绩
    if d:
        call("admin", "setPublished", [STATE["batchId"], True, d["version"]], A)

    # 用真实存在的学号，否则预览会判「学生不存在」
    real_no = STATE["realStudentNo"]
    csv = "学号,姓名,性别,年级,身高,体重,肺活量,50米,引体,跳远,仰卧,800米\n%s,王佳欣,female,3,175,65,4000,7.5,15,230,10,240" % real_no
    r, s = call("admin", "previewImport", [csv, {"name": "mock 导入", "academicYear": "2026—2027", "date": "2026-12-04"}], A)
    d = ok("admin/previewImport", r, s, lambda x: expect(
        all(k in x for k in ("token", "rows", "valid", "invalid")), "缺字段"))
    import_token = d["token"] if d else None

    if import_token:
        r, s = call("admin", "confirmImport", [import_token], A)
        ok("admin/confirmImport", r, s, lambda x: expect(len(x["records"]) == 1, "记录数不对"))

    # 复核改分
    r, s = call("admin", "reviseReport", [{
        "reportId": STATE["reportId"], "batchVersion": 0, "reason": "mock 复核",
        "items": [{"id": "sprint", "status": "measured", "value": 7.5, "review": {"score": 95, "bonus": 0}}],
    }], A)
    if r.get("success"):
        PASS.append("admin/reviseReport")
        print("  √ %-42s" % "admin/reviseReport")
    else:
        # batchVersion 传 0 应该冲突；用真实版本再试
        r2, _ = call("admin", "getResultBatch", [STATE["batchId"]], A)
        real_ver = r2["data"]["version"] if r2.get("success") else 1
        r, s = call("admin", "reviseReport", [{
            "reportId": STATE["reportId"], "batchVersion": real_ver, "reason": "mock 复核",
            "items": [{"id": "sprint", "status": "measured", "value": 7.5, "review": {"score": 95, "bonus": 0}}],
        }], A)
        ok("admin/reviseReport", r, s)

    r, s = call("admin", "getReportRevisions", [STATE["reportId"]], A)
    ok("admin/getReportRevisions", r, s, lambda x: expect(isinstance(x, list), "不是列表"))

    # ── 轮次 ──
    print()
    print("  ▍轮次与免测")
    r, s = call("admin", "getRounds", [], A)
    ok("admin/getRounds", r, s, lambda x: expect(len(x) >= 2, "轮次少于 2"))

    r, s = call("admin", "createRound", [{"name": "mock 轮次", "academicYear": "2026—2027", "sequence": 1}], A)
    ok("admin/createRound", r, s)

    # 序号非法
    r, s = call("admin", "createRound", [{"name": "非法", "academicYear": "2026—2027", "sequence": 5}], A)
    if not r.get("success"):
        PASS.append("admin/createRound 非法序号被拒")
        print("  √ %-42s" % "admin/createRound 非法序号被拒")
    else:
        FAIL.append(("admin/createRound 非法序号", "没拒绝", ""))
        print("  × %-42s" % "admin/createRound 非法序号被拒")

    r, s = call("admin", "getExemptionPage", [{"page": 1, "pageSize": 10, "status": "pending"}], A)
    d = ok("admin/getExemptionPage", r, s, lambda x: expect("pendingTotal" in x, "缺 pendingTotal"))
    if d and d.get("items"):
        STATE["exemptId"] = d["items"][0]["id"]
        STATE["exemptVer"] = d["items"][0]["version"]

    r, s = call("admin", "getExemptionDetail", [STATE["exemptId"]], A)
    ok("admin/getExemptionDetail", r, s, lambda x: expect("attachments" in x, "缺附件"))

    r, s = call("admin", "reviewExemption", [{
        "id": STATE["exemptId"], "approve": True, "reason": "材料齐全，同意免测",
        "version": STATE["exemptVer"],
    }], A)
    ok("admin/reviewExemption", r, s, lambda x: expect(x["status"] == "approved", "状态没变"))

    # ── 账号 ──
    print()
    print("  ▍账号管理")
    r, s = call("auth", "getAccounts", [{"page": 1, "pageSize": 10}], A)
    ok("auth/getAccounts", r, s, lambda x: expect("total" in x and "items" in x, "缺分页"))

    # 普通管理员不能改账号（只有超管能）
    r, s = call("auth", "provisionAccount", [{"username": "x", "password": "123456"}], A)
    if not r.get("success") and r.get("error", {}).get("code") == "FORBIDDEN":
        PASS.append("auth/provisionAccount 普通管理员被拒")
        print("  √ %-42s" % "auth/provisionAccount 普通管理员被拒")
    else:
        FAIL.append(("auth/provisionAccount 权限", "普通管理员竟然能建号", ""))
        print("  × %-42s" % "auth/provisionAccount 普通管理员被拒")

    # 用户名要唯一：mock 数据在内存里，重复跑或别的测试建过就 CONFLICT
    unique_name = "newstaff_%d" % (int(time.time() * 1000) % 100000)
    r, s = call("auth", "provisionAccount", [{"username": unique_name, "password": "123456", "role": "checkin_staff"}], S)
    d = ok("auth/provisionAccount (超管)", r, s)
    new_id = d["id"] if d else None

    r, s = call("auth", "resetPassword", [new_id, "654321"], S)
    d = ok("auth/resetPassword", r, s)
    new_ver = d["version"] if d else 2

    r, s = call("auth", "setAccountDisabled", [new_id, True, new_ver], S)
    ok("auth/setAccountDisabled", r, s, lambda x: expect(x["disabled"] is True, "没停用"))

    r, s = call("auth", "linkAccount", [{"accountId": new_id, "uid": "mock-uid", "version": new_ver + 1}], S)
    ok("auth/linkAccount", r, s, lambda x: expect(x["uid"] == "mock-uid", "uid 没绑上"))

    # ── 学生端 ──
    print()
    print("  ▍学生端接口")
    ST = STATE["student"]
    r, s = call("fitness", "getReports", [], ST)
    ok("fitness/getReports (学生)", r, s, lambda x: expect(isinstance(x, list), "不是列表"))

    r, s = call("auth", "getStudent", [], ST)
    ok("auth/getStudent (学生)", r, s, lambda x: expect("studentNo" in x, "缺 studentNo"))

    # 学生不能拉管理端数据
    r, s = call("admin", "getStudents", [], ST)
    if not r.get("success") and r.get("error", {}).get("code") == "FORBIDDEN":
        PASS.append("admin/getStudents 学生被拒（越权）")
        print("  √ %-42s" % "admin/getStudents 学生被拒（越权）")
    else:
        FAIL.append(("admin/getStudents 越权", "学生竟然能拉学生名单", ""))
        print("  × %-42s" % "admin/getStudents 学生被拒（越权）")

    r, s = call("admin", "getExemptionPage", [{"page": 1, "pageSize": 10}], STATE["staff"])
    if not r.get("success") and r.get("error", {}).get("code") == "FORBIDDEN":
        PASS.append("admin/getExemptionPage 签到员被拒")
        print("  √ %-42s" % "admin/getExemptionPage 签到员被拒")
    else:
        FAIL.append(("admin/getExemptionPage 越权", "签到员能看免测审核", ""))
        print("  × %-42s" % "admin/getExemptionPage 签到员被拒")

    # ── 汇总 ──
    print()
    print("═" * 62)
    print("  通过 %d 项 · 失败 %d 项" % (len(PASS), len(FAIL)))
    if FAIL:
        print()
        for label, code, msg in FAIL:
            print("  × %-40s %s %s" % (label, code, msg[:50]))
    print("═" * 62)
    return 0 if not FAIL else 1


if __name__ == "__main__":
    sys.exit(main())