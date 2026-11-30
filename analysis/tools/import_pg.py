# -*- coding: utf-8 -*-
"""把本地 Excel 目录导入 PostgreSQL 的 fitness_raw。

用法：
    python tools/import_pg.py "数据目录"
    python tools/import_pg.py "数据目录" --dsn "postgresql://..."

做什么：
    ① 用 ingest 读目录（字段映射/单位换算/时间解析都交给它，别重写）
    ② 按测试时间自动建月分区
    ③ 写 fitness_batch + fitness_raw
    ④ 打印统计

★ 为什么先 ingest 再写库
   ingest 已经做过单位统一和历史格式兼容，
   写库时再归一化一遍就会有两套口径，迟早对不上。
"""

import argparse
import os
import sys

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))
sys.path.insert(0, os.path.join(BASE, "src"))

import pandas as pd
import psycopg

import ingest

COLS = ["_batch", "记录号", "学号", "姓名", "性别", "测试项",
        "成绩", "_raw_score", "_conv_note", "_suspect_note",
        "_source_file", "_source_row", "测试时间"]


def to_py(v):
    if v is None:
        return None
    if isinstance(v, float) and pd.isna(v):
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    return v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", help="数据目录")
    ap.add_argument("--dsn", default=os.environ.get("FITNESS_PG_DSN"))
    ap.add_argument("--batch", help="批次名（默认取文件名前缀）")
    ap.add_argument("--replace", action="store_true",
                    help="导入前清空 fitness_raw")
    args = ap.parse_args()

    if not args.dsn:
        print("× 需要 --dsn 或环境变量 FITNESS_PG_DSN")
        return 1
    if not os.path.isdir(args.src):
        print("× 目录不存在：%s" % args.src)
        return 1

    print("[1/4] 读取 %s" % args.src)
    tpl = ingest.load_templates()
    df, rep = ingest.ingest_dir(args.src, tpl)
    print("      %d 行 × %d 列   缺失字段：%s"
          % (len(df), len(df.columns), rep.missing_fields or "无"))
    if rep.missing_fields:
        print("× 缺必需字段，停止")
        return 1

    # 时间统一成 datetime
    df = df.copy()
    df["测试时间"] = pd.to_datetime(df["测试时间"], errors="coerce")
    bad_time = df["测试时间"].isna().sum()
    if bad_time:
        print("      [!] %d 行测试时间解析失败，已跳过" % bad_time)
        df = df[df["测试时间"].notna()]

    print("[2/4] 建月分区")
    months = sorted({(t.year, t.month) for t in df["测试时间"]})
    with psycopg.connect(args.dsn, connect_timeout=15) as conn:
        with conn.cursor() as cur:
            for y, m in months:
                cur.execute("SELECT ensure_month_partition(%s)",
                            ("%04d-%02d-01" % (y, m),))
                print("      %s" % cur.fetchone()[0])
        conn.commit()

    print("[3/4] 写入 fitness_raw")
    # ★ 不能用 itertuples：pandas 会把**下划线开头**的列名（_batch/_raw_score）
    #   改成 _1/_9 这种位置名，取 d.get("_batch") 永远是 None。
    #   实测踩过：batch_name 全变 NULL，插入直接炸。
    rows = []
    for d in df.to_dict("records"):
        rows.append((
            to_py(d.get("_batch")),
            int(d["记录号"]) if to_py(d.get("记录号")) is not None else None,
            str(d.get("学号") or ""),
            to_py(d.get("姓名")),
            to_py(d.get("性别")),
            to_py(d.get("测试项")),
            to_py(d.get("成绩")),
            to_py(d.get("_raw_score")),
            to_py(d.get("_conv_note")),
            to_py(d.get("_suspect_note")),
            to_py(d.get("_source_file")),
            int(d["_source_row"]) if to_py(d.get("_source_row")) is not None else None,
            d.get("测试时间").to_pydatetime(),
        ))

    with psycopg.connect(args.dsn, connect_timeout=15) as conn:
        with conn.cursor() as cur:
            if args.replace:
                cur.execute("TRUNCATE fitness_raw")
                cur.execute("TRUNCATE fitness_batch CASCADE")
                print("      已清空原表")
            cur.executemany("""
                INSERT INTO fitness_raw
                    (batch_name, record_no, student_id, name, gender,
                     item, score, raw_score, conv_note, suspect_note,
                     source_file, source_row, test_time)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT DO NOTHING
            """, rows)

            # 批次登记
            for b in sorted({r[0] for r in rows if r[0]}):
                cur.execute("""
                    INSERT INTO fitness_batch (batch_name, row_count)
                    VALUES (
                        %s,
                        (SELECT count(*) FROM fitness_raw WHERE batch_name = %s)
                    )
                    ON CONFLICT (batch_name) DO UPDATE
                       SET row_count = EXCLUDED.row_count,
                           imported_at = now()
                """, (b, b))
        conn.commit()

    print("[4/4] 验证")
    with psycopg.connect(args.dsn, connect_timeout=15) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*), count(DISTINCT student_id) "
                        "FROM fitness_raw")
            n, stu = cur.fetchone()
            print("      库内 %d 行 / %d 名学生" % (n, stu))
            cur.execute("""
                SELECT c.relname, pg_get_expr(c.relpartbound, c.oid)
                  FROM pg_class c JOIN pg_inherits i ON i.inhrelid = c.oid
                  JOIN pg_class p ON p.oid = i.inhparent
                 WHERE p.relname = 'fitness_raw' ORDER BY c.relname
            """)
            print("      分区：")
            for name, bound in cur.fetchall():
                print("        · %-24s %s" % (name, bound))

    print("\n√ 导入完成")
    return 0


if __name__ == "__main__":
    sys.exit(main())