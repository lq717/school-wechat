#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
OpenAPI 契约测试：按 openapi.json 里声明的每个 action 去真实调用 mock 服务，
校验响应信封 + data 是否符合规范里声明的 schema。

这比"接口能通"严格：以后接口改坏了（少字段、类型变了、新增必填项）
这里会直接报出来。

另外测三组负面场景：
  · 不带令牌调受保护接口 → UNAUTHENTICATED
  · 学生调管理端接口 → FORBIDDEN
  · 签到员调免测审核 → FORBIDDEN

用法：python contract_test.py [base_url]
前置：mock 服务已启动（8787）
"""

import json
import os
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"

PASS, FAIL, SKIP = [], [], []
CTX = {}


# ══════════════════════ HTTP ══════════════════════
def call(group, action, args=None, token=None, timeout=20):
    body = json.dumps({"action": action, "args": args or []}).encode("utf-8")
    req = urllib.request.Request(
        BASE + "/" + group, data=body, method="POST",
        headers={"content-type": "application/json",
                 **({"authorization": "Bearer " + token} if token else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, {"_raw": raw[:300]}


# ══════════════════════ JSON Schema 校验 ══════════════════════
class Ref:
    def __init__(self, spec):
        self.spec = spec

    def get(self, ref):
        node = self.spec
        for part in ref[2:].split("/"):
            if not isinstance(node, dict) or part not in node:
                raise KeyError(ref)
            node = node[part]
        return node


def merge_all_of(resolver, schema):
    """把 allOf 合并成单个 schema（够用版）"""
    if "allOf" not in schema:
        return schema
    merged = {"type": "object", "properties": {}, "required": []}
    parts = list(schema["allOf"])
    rest = {k: v for k, v in schema.items() if k != "allOf"}
    if rest:
        parts.append(rest)
    for part in parts:
        if "$ref" in part:
            part = merge_all_of(resolver, resolver.get(part["$ref"]))
        if part.get("type") == "object" or "properties" in part:
            merged["properties"].update(part.get("properties") or {})
            merged["required"] += part.get("required") or []
        else:
            merged.update({k: v for k, v in part.items()
                           if k not in ("properties", "required")})
    merged["required"] = sorted(set(merged["required"]))
    return merged


def validate(value, schema, resolver, path="data"):
    """返回错误列表（空表示通过）"""
    errors = []
    if schema is None:
        return errors
    if "$ref" in schema:
        try:
            return validate(value, resolver.get(schema["$ref"]), resolver, path)
        except KeyError:
            return ["%s: 引用解析失败 %s" % (path, schema["$ref"])]

    if "oneOf" in schema:
        results = [validate(value, s, resolver, path) for s in schema["oneOf"]]
        if any(not r for r in results):
            return []
        return ["%s: 不匹配任何 oneOf 分支（%d 个分支都不通过）"
                % (path, len(schema["oneOf"]))]

    if "allOf" in schema:
        return validate(value, merge_all_of(resolver, schema), resolver, path)

    # type
    t = schema.get("type")
    if t:
        types = t if isinstance(t, list) else [t]
        actual = type_of(value)
        if actual not in types:
            # JSON Schema 里 number 包含 integer，反过来不行
            ok = actual == "integer" and "number" in types
            if not ok:
                return ["%s: 类型应为 %s，实际是 %s" % (path, "/".join(types), actual)]

    if "const" in schema and value != schema["const"]:
        errors.append("%s: 应为常量 %r，实际 %r" % (path, schema["const"], value))

    if "enum" in schema and value not in schema["enum"]:
        errors.append("%s: %r 不在枚举 %s 内" % (path, value, schema["enum"]))

    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append("%s: %r < minimum %r" % (path, value, schema["minimum"]))

    if isinstance(value, dict):
        for req in schema.get("required") or []:
            if req not in value:
                errors.append("%s: 缺必填字段 %r" % (path, req))
        props = schema.get("properties") or {}
        for k, sub in props.items():
            if k in value:
                errors += validate(value[k], sub, resolver, "%s.%s" % (path, k))

    if isinstance(value, list):
        item_schema = schema.get("items")
        if item_schema is not None:
            for i, item in enumerate(value[:500]):
                errors += validate(item, item_schema, resolver, "%s[%d]" % (path, i))
                if len(errors) > 12:
                    errors.append("%s: 错误太多，已截断" % path)
                    break

    return errors


def type_of(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "boolean"
    if isinstance(v, int):
        return "integer"
    if isinstance(v, float):
        return "number"
    if isinstance(v, str):
        return "string"
    if isinstance(v, list):
        return "array"
    if isinstance(v, dict):
        return "object"
    return "unknown"


# ══════════════════════ 准备上下文 ══════════════════════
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


def bootstrap():
    """登录各角色，把常用 id 抓出来供样例参数替换"""
    print("  ▍准备测试上下文")

    st, r = call("auth", "login", ["admin", "admin123"])
    if not r.get("success"):
        print("  × 管理员登录失败:", r)
        return False
    CTX["admin"] = r["data"]["accessToken"]
    CTX["refreshToken"] = r["data"]["refreshToken"]
    print("    管理员登录 √")

    st, r = call("auth", "login", ["super", "super123"])
    CTX["super"] = r["data"]["accessToken"] if r.get("success") else None
    print("    超级管理员登录 %s" % ("√" if CTX.get("super") else "×"))

    st, r = call("auth", "login", ["staff", "staff123"])
    CTX["staff"] = r["data"]["accessToken"] if r.get("success") else None
    print("    签到员登录 %s" % ("√" if CTX.get("staff") else "×"))

    st, r = call("auth", "login", ["student", "student123"])
    CTX["student"] = r["data"]["accessToken"] if r.get("success") else None
    print("    学生登录 %s" % ("√" if CTX.get("student") else "×"))

    A = CTX["admin"]
    S = CTX["student"]

    st, r = call("admin", "getSessions", [], A)
    if r.get("success") and r["data"]:
        CTX["sessionId"] = r["data"][0]["id"]
    st, r = call("admin", "getStudents", [], A)
    if r.get("success") and r["data"]:
        CTX["studentId"] = r["data"][0]["id"]
    st, r = call("admin", "getResultBatches", [], A)
    if r.get("success") and r["data"]:
        b = next((x for x in r["data"] if x.get("published")), r["data"][0])
        CTX["batchId"] = b["id"]
        CTX["batchVersion"] = b["version"]
        if b.get("records"):
            CTX["reportId"] = b["records"][0]["report"]["id"]
    st, r = call("admin", "getRounds", [], A)
    if r.get("success") and r["data"]:
        CTX["roundId"] = r["data"][0]["id"]
    st, r = call("admin", "getExemptionPage", [{"page": 1, "pageSize": 10}], A)
    if r.get("success") and r["data"]["items"]:
        e = r["data"]["items"][0]
        CTX["applicationId"] = e["id"]
        CTX["applicationVersion"] = e["version"]
    st, r = call("admin", "getBookingPage", [{"page": 1, "pageSize": 10}], A)
    if r.get("success") and r["data"]["items"]:
        b = r["data"]["items"][0]
        CTX["bookingId"] = b["id"]
        CTX["bookingVersion"] = b["version"]
        CTX["credential"] = b["credential"]
    st, r = call("auth", "getAccounts", [{"page": 1, "pageSize": 50}], A)
    if r.get("success") and r["data"]["items"]:
        # 挑一个可随便改的账号：优先 disabled（不参与登录），
        # 千万别拿 admin/super/staff/student —— 改密码会让后面的测试登不进来
        SAFE = {"disabled"}
        acc = [x for x in r["data"]["items"] if x["username"] in SAFE]
        if not acc:
            acc = [x for x in r["data"]["items"]
                   if x["username"] not in ("admin", "super", "staff", "student")]
        if acc:
            CTX["accountId"] = acc[0]["id"]
            CTX["accountVersion"] = acc[0]["version"]

    if S:
        st, r = call("appointment", "getSlots", [], S)
        if r.get("success"):
            free = [x for x in r["data"] if x["status"] == "open"]
            if free:
                CTX["slotId"] = free[0]["id"]
        st, r = call("fitness", "getReports", [], S)
        if r.get("success") and r["data"]:
            CTX["myReportId"] = r["data"][0]["id"]
        st, r = call("appointment", "getExemptRounds", [], S)
        if r.get("success") and r["data"]:
            CTX["exemptRoundId"] = r["data"][0]["roundId"]

    # 导入 token
    st, r = call("admin", "previewImport",
                 ["学号,姓名,性别,年级,身高,体重\n%s,测试,female,2,165,55" % (
                     CTX.get("realStudentNo") or "20260101"),
                  {"name": "契约测试导入", "academicYear": "2026—2027",
                   "date": "2026-12-04", "roundId": CTX.get("roundId")}], A)
    if r.get("success"):
        CTX["importToken"] = r["data"]["token"]

    print("    抓到 id: %s" % ", ".join(sorted(k for k in CTX if not k.endswith("Token") and k not in ("admin", "super", "staff", "student"))))
    return True


RELOGIN = {
    "admin": ("admin", "admin123"),
    "super": ("super", "super123"),
    "staff": ("staff", "staff123"),
    "student": ("student", "student123"),
}


def relogin(role):
    """令牌被前面的 logout 弄失效了就重新登录"""
    cred = RELOGIN.get(role)
    if not cred:
        return None
    st, r = call("auth", "login", list(cred))
    if r.get("success"):
        CTX[role] = r["data"]["accessToken"]
        return CTX[role]
    return None


def token_for(role):
    if role in ("public",):
        return None
    if role == "super":
        return CTX.get("super")
    if role == "staff":
        return CTX.get("staff")
    if role == "student":
        return CTX.get("student")
    return CTX.get("admin")


def substitute(value):
    """把样例里的 <xxxId> 占位符换成真实 id"""
    if isinstance(value, str):
        if value.startswith("<") and value.endswith(">"):
            key = value[1:-1]
            if key in CTX:
                return CTX[key]
            if key == "reportId":
                return CTX.get("myReportId") or CTX.get("reportId")
            return value  # 没找到就原样传，接口会报参数错误，也算契约内行为
        return value
    if isinstance(value, list):
        return [substitute(v) for v in value]
    if isinstance(value, dict):
        return {k: substitute(v) for k, v in value.items()}
    return value


# ══════════════════════ 负面测试 ══════════════════════
def negative_tests():
    print()
    print("  ▍负面场景")

    def expect_error(label, group, action, args, token, want):
        st, r = call(group, action, args, token)
        if r.get("success") is False and (r.get("error") or {}).get("code") == want:
            PASS.append(label)
            print("  √ %-46s %s" % (label, want))
        else:
            FAIL.append((label, "期望 %s，实际 %s" % (want, json.dumps(r, ensure_ascii=False)[:120])))
            print("  × %-46s 期望 %s，实际 %s" % (label, want, json.dumps(r, ensure_ascii=False)[:90]))

    expect_error("无令牌调 admin/getSessions", "admin", "getSessions", [], None, "UNAUTHENTICATED")
    expect_error("错令牌调 admin/getSessions", "admin", "getSessions", [], "at_bogus", "UNAUTHENTICATED")
    expect_error("学生调 admin/getStudents", "admin", "getStudents", [], CTX.get("student"), "FORBIDDEN")
    expect_error("签到员调 admin/getExemptionPage", "admin", "getExemptionPage",
                 [{"page": 1, "pageSize": 10}], CTX.get("staff"), "FORBIDDEN")
    expect_error("普通管理员建账号", "auth", "provisionAccount",
                 [{"username": "x1", "password": "123456"}], CTX.get("admin"), "FORBIDDEN")
    expect_error("学生调 fitness/getMyAnalysis 无 reportId 参数",
                 "fitness", "getMyAnalysis", [], CTX.get("student"), "INVALID_ARGUMENT")

    # 版本冲突
    if CTX.get("batchId"):
        st, r = call("admin", "setPublished",
                     [CTX["batchId"], True, 999], CTX["admin"])
        if r.get("success") is False and (r.get("error") or {}).get("code") == "CONFLICT":
            PASS.append("乐观锁：错版本号被拒")
            print("  √ %-46s CONFLICT" % "乐观锁：错版本号被拒")
        else:
            FAIL.append(("乐观锁", json.dumps(r, ensure_ascii=False)[:120]))
            print("  × %-46s 没报 CONFLICT" % "乐观锁：错版本号被拒")


# ══════════════════════ 主流程 ══════════════════════
def main():
    reset_mock()
    print()
    print("════ OpenAPI 契约测试 ════")
    print("  规范: openapi.json")
    print("  服务: %s" % BASE)
    print()

    spec_path = os.path.join(HERE, "openapi.json")
    if not os.path.exists(spec_path):
        print("  × 找不到 openapi.json，先跑 build_spec.py")
        return 1
    spec = json.load(open(spec_path, encoding="utf-8"))
    resolver = Ref(spec)

    if not bootstrap():
        return 1

    print()
    print("  ▍按规范逐个 action 调用并校验 schema")

    # 读操作先跑，写操作后跑；logout 放最后（它会让令牌失效）
    READ_PREFIX = ("get", "find")
    DEFER = {"logout"}
    tasks = []
    for path, item in spec["paths"].items():
        group = path.lstrip("/")
        for a in item["post"]["x-actions"]:
            tasks.append((group, a))
    tasks.sort(key=lambda t: (1 if t[1]["action"] in DEFER else 0,
                              0 if t[1]["action"].startswith(READ_PREFIX) else 1,
                              t[0], t[1]["action"]))

    for group, a in tasks:
        action = a["action"]
        label = "%s/%s" % (group, action)
        role = a.get("role") or "login"
        if role == "login" and token_for(role) is None and not relogin("admin"):
            SKIP.append(label)
            print("  - %-46s 跳过（无 %s 令牌）" % (label, role))
            continue
        if role in RELOGIN and token_for(role) is None and not relogin(role):
            SKIP.append(label)
            print("  - %-46s 跳过（%s 登录失败）" % (label, role))
            continue

        args = substitute(a.get("sample") or [])
        # 样例里还有没替换掉的占位符，说明缺上下文
        leftovers = [x for x in json.dumps(args, ensure_ascii=False).split('"')
                     if x.startswith("<") and x.endswith(">")]

        token = token_for(role)
        for attempt in (1, 2):
            try:
                status, resp = call(group, action, args, token, timeout=30)
            except Exception as e:
                FAIL.append((label, "请求异常: %s" % e))
                print("  × %-46s 请求异常 %s" % (label, e))
                status = None
                break
            # 令牌被前一步弄失效 → 重新登录再试一次
            if (attempt == 1 and isinstance(resp, dict)
                    and (resp.get("error") or {}).get("code") == "UNAUTHENTICATED"
                    and role in RELOGIN):
                token = relogin(role)
                if token:
                    continue
            break

        if status is None:
            continue

        # ① HTTP 恒为 200
        if status != 200:
            FAIL.append((label, "HTTP %s（规范要求恒为 200）" % status))
            print("  × %-46s HTTP %s" % (label, status))
            continue

        # ② 信封
        if not isinstance(resp, dict) or "success" not in resp:
            FAIL.append((label, "响应不是标准信封"))
            print("  × %-46s 不是标准信封" % label)
            continue

        if resp["success"] is not True:
            err = resp.get("error") or {}
            code = err.get("code") or ""
            if not code or not err.get("message"):
                FAIL.append((label, "error 缺 code/message"))
                print("  × %-46s error 缺字段" % label)
                continue
            if code in ("NOT_IMPLEMENTED", "INTERNAL_ERROR"):
                FAIL.append((label, "服务端错误 " + code + "（" + err["message"][:60] + "）"))
                print("  × %-46s 服务端错误 %s" % (label, code))
            elif leftovers:
                FAIL.append((label, "样例参数占位符没替换: " + ",".join(leftovers)))
                print("  × %-46s 占位符没替换 %s" % (label, ", ".join(leftovers)))
            else:
                PASS.append(label)
                print("  √ %-46s 业务拒绝 %s（契约内）" % (label, code))
            continue

        # resetPassword 会改密码，跑完还原成 disabled123，保证可以反复跑
        if group == "auth" and action == "resetPassword" and resp.get("success"):
            call("auth", "resetPassword",
                 [CTX.get("accountId"), "disabled123"], CTX.get("super"))

        # ③ data 按 schema 校验
        ret = a.get("returns")
        if ret is None:
            PASS.append(label)
            print("  √ %-46s 成功（未声明返回结构）" % label)
            continue
        errs = validate(resp.get("data"), ret, resolver, "data")
        if errs:
            FAIL.append((label, "；".join(errs[:4])))
            print("  × %-46s schema 不符" % label)
            for e in errs[:3]:
                print("       " + e)
        else:
            PASS.append(label)
            print("  √ %-46s 成功" % label)

    negative_tests()

    print()
    print("═" * 68)
    print("  通过 %d · 失败 %d · 跳过 %d" % (len(PASS), len(FAIL), len(SKIP)))
    if FAIL:
        print()
        for label, msg in FAIL:
            print("  × %-42s %s" % (label, msg[:100]))
    print("═" * 68)
    return 0 if not FAIL else 1


if __name__ == "__main__":
    sys.exit(main())