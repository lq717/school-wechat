# -*- coding: utf-8 -*-
"""验证「查询层也走 PostgreSQL」这件事真的成立。

做四件事：
    ① 连得上库吗
    ② 库里存的文档 与 本地文件 是否一致
    ③ fitness_result / fitness_plan 与 analysis / plans 是否对得上
    ④ 真的用 FITNESS_SOURCE=pg + FITNESS_SINK=pg 跑几条查询，看有没有答

用法：
    python tools/verify_pg.py
    python tools/verify_pg.py --dsn "postgresql://user:pass@host:5432/db"

没有 PG 时不报错，只是跳过（返回 0），方便在纯文件环境里跑。
"""

import argparse
import json
import os
import subprocess
import sys

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))
sys.path.insert(0, os.path.join(BASE, "src"))

PY = sys.executable
ROUTER = os.path.join(BASE, "src", "agent0_router.py")

OK = "\u221a"
BAD = "\u00d7"


def title(t):
    print()
    print("=" * 62)
    print(t)
    print("=" * 62)


def grade_dist(students):
    from collections import Counter
    return dict(Counter(s.get("等级") for s in students))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default=os.environ.get("FITNESS_PG_DSN"))
    args = ap.parse_args()
    dsn = args.dsn

    if not dsn:
        print("× 没有 FITNESS_PG_DSN，跳过 PG 验证")
        return 0

    try:
        import psycopg
    except ImportError:
        print("× 没装 psycopg，跳过")
        return 0

    # ── ① 连通性 ──────────────────────────────
    title("① 连接")
    try:
        with psycopg.connect(dsn, connect_timeout=8) as c:
            with c.cursor() as cur:
                cur.execute("SELECT version()")
                print("  %s %s" % (OK, cur.fetchone()[0][:60]))
    except Exception as e:
        print("  %s 连不上：%s" % (BAD, str(e)[:160]))
        print("  先启动 PG：E:\\C++\\pgsql\\bin\\postgres.exe -D E:\\C++\\pgsql\\data "
              "-p 5433 -c listen_addresses=127.0.0.1 "
              "-c max_parallel_workers_per_gather=0")
        return 1

    import datasource

    # ── ② 库内文档 vs 本地文件 ────────────────
    title("② 库内文档 vs 本地文件")
    # ★ 不能直接比 JSON 字符串。
    #   JSONB 会重排键、把 300.0 存成 300、去掉重复键，
    #   而本地文件是带缩进的原始文本 —— 字节级必然不同，但数据是同一份。
    #   所以按**语义**比：记录数、等级分布、计划条数。
    ok_all = True

    def semantic(name, db, fs):
        """比较两份文档的关键指标，返回 (是否一致, 说明)。"""
        if name == "analysis":
            a = (db or {}).get("students") or []
            b = (fs or {}).get("students") or []
            if len(a) != len(b):
                return False, "记录数 %d ≠ %d" % (len(a), len(b))
            if grade_dist(a) != grade_dist(b):
                return False, "等级分布不同"
            return True, "%d 条记录，等级分布一致" % len(a)
        if name in ("plans", "plans_index"):
            key = "plans" if name == "plans" else "students"
            a = (db or {}).get(key) or []
            b = (fs or {}).get(key) or []
            return (len(a) == len(b)), "%d 条" % len(a)
        if name == "trend":
            a = (db or {}).get("details") or []
            b = (fs or {}).get("details") or []
            return (len(a) == len(b)), "%d 组趋势" % len(a)
        # 其它：只比顶层键
        ka, kb = set((db or {}).keys()), set((fs or {}).keys())
        return (ka == kb), "顶层键 %d 个" % len(ka)

    for name in ("analysis", "plans", "trend", "frontend", "plans_index",
                 "exercise_lib", "chart_data"):
        db = datasource.PgResultSource(dsn).get(name)
        fs = datasource.FileResultSource().get(name)
        if db is None:
            print("  %s %-13s 库里没有" % (BAD, name))
            ok_all = False
            continue
        if fs is None:
            print("  ~ %-13s 库里只有（本地无对应文件，正常）" % name)
            continue
        same, note = semantic(name, db, fs)
        kb_db = len(json.dumps(db, ensure_ascii=False)) / 1024
        kb_fs = len(json.dumps(fs, ensure_ascii=False)) / 1024
        print("  %s %-13s %-26s JSONB %.0f KB / 文件 %.0f KB"
              % (OK if same else BAD, name, note, kb_db, kb_fs))
        ok_all &= same

    # ── ③ 结构化表 vs 分析结果 ────────────────
    title("③ 结构化表 vs 分析结果")
    # ★ 这里必须**从 PG 读** analysis，不能用 load_result ——
    #   后者没设 FITNESS_RESULT 时会读本地文件，而本地文件可能已被清空，
    #   那就变成"拿空去比"，看不出问题。
    pg = datasource.PgResultSource(dsn)
    ana = pg.get("analysis")
    plans_doc = pg.get("plans")
    if not ana:
        print("  %s 库里没有 analysis 文档 —— 先跑一次全流程" % BAD)
        return 1

    students = ana.get("students") or []
    want = grade_dist(students)
    with psycopg.connect(dsn, connect_timeout=8) as c:
        with c.cursor() as cur:
            cur.execute("SELECT grade, count(*) FROM fitness_result "
                        "GROUP BY grade")
            got = {g: n for g, n in cur.fetchall()}
            cur.execute("SELECT count(*) FROM fitness_result")
            n_res = cur.fetchone()[0]
            cur.execute("SELECT count(*) FROM fitness_plan")
            n_plan = cur.fetchone()[0]

    print("  analysis 记录 %d 条 / 计划 %d 份"
          % (len(students), len((plans_doc or {}).get("plans") or [])))
    print("  fitness_result %d 行   fitness_plan %d 行" % (n_res, n_plan))

    same_grade = (got == want)
    print("  %s 等级分布 %s" % (OK if same_grade else BAD, want))
    if not same_grade:
        print("     库里是 %s" % got)
    same_plan = (n_plan == len((plans_doc or {}).get("plans") or []))
    print("  %s plans 条数一致" % (OK if same_plan else BAD))

    # 短板视图
    with psycopg.connect(dsn, connect_timeout=8) as c:
        with c.cursor() as cur:
            cur.execute("SELECT item, fail_rate FROM v_shortboard LIMIT 3")
            rows = cur.fetchall()
    print("  %s v_shortboard：%s" % (OK if rows else BAD,
                                     "  ".join("%s %.1f%%" % r for r in rows)))
    ok_all &= same_grade and same_plan

    # ── ④ 真的跑几条查询 ──────────────────────
    title("④ 用 PG 模式跑查询")
    env = dict(os.environ,
               FITNESS_SOURCE="pg", FITNESS_SINK="pg", FITNESS_PG_DSN=dsn,
               FITNESS_NO_COLOR="1", FITNESS_WIDTH="74",
               PYTHONIOENCODING="utf-8")
    env.pop("FITNESS_RAW_DIR", None)

    cases = [
        ("加载",             ["已加载"]),
        ("多少人不及格",      ["等级分布", "不及格"]),
        ("哪个项目最差",      ["短板统计", "最弱"]),
        ("训练计划呢",        ["训练计划", "第 1 周"]),
        ("男女生那个项目最差", ["分性别对比", "结论"]),
    ]
    for q, expects in cases:
        script = ["加载", q] if q != "加载" else ["加载"]
        # ★ 必须带 --keep：这个工具是**验证**用的，不该把用户本地的
        #   分析结果清掉（交互模式退出默认会清空）。
        r = subprocess.run([PY, ROUTER, "--keep"],
                           input=("\n".join(script) + "\nq\n").encode("utf-8"),
                           capture_output=True, env=env, timeout=180)
        out = r.stdout.decode("utf-8", "replace")
        missing = [e for e in expects if e not in out]
        ok = not missing
        print("  %s %-20s %s" % (OK if ok else BAD, q,
                                 "√" if ok else "缺：%s" % missing))
        if not ok:
            tail = out.strip().splitlines()[-6:]
            for ln in tail:
                print("       " + ln)
        ok_all &= ok

    title("结论")
    print("  %s PG 模式可用" % OK if ok_all else "  %s 有问题，见上面" % BAD)
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
