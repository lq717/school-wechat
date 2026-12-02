# -*- coding: utf-8 -*-
r"""
数据源 / 输出适配器

================================================================
为什么有这一层
================================================================
现在的链路是硬连的：

    agent1  →  ingest.ingest_dir(本地目录)
    export  →  open(本地 json, "w")

服务器买回来之后，链路要变成：

    agent1  →  从 PostgreSQL 读
    export  →  写回 PostgreSQL

如果把「读」和「算」继续混在一起，到时候要改遍所有文件。

所以先把「数据从哪来」「结果往哪去」抽成两层接口：

    DataSource   读：目录 / 数据库
    DataSink     写：文件 / 数据库

分析逻辑只认接口，不认具体实现。

================================================================
现在实现了什么
================================================================
  DirectorySource   ✅ 能用（本地 Excel 目录，就是现在的做法）
  PgSource          ⬜ 占位（等表结构确定）
  FileSink          ✅ 能用
  PgSink            ⬜ 占位

PgSource / PgSink 现在调用会抛 NotImplementedError，并说明还缺什么。
这样"没做完"是显式的，不会让人以为能用。

================================================================
接 PostgreSQL 时要补什么
================================================================
1. 表结构：
   源数据表 —— 字段名、类型，跟 ingest 的标准字段怎么对应
   结果表   —— 分析结果写哪张表，一个学生一行还是长表

2. 连接方式：
   DSN 从哪来（环境变量 / 配置文件），要不要 SSL

3. 增量还是全量：
   每次全量覆盖，还是按「批次」/「测试日期」增量追加

4. 依赖：
   psycopg[binary] 或 asyncpg —— 要能装到服务器上
"""

import os

# 项目根目录：优先读环境变量，否则从本文件位置推导
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))


# ================================================================
#  读：DataSource
# ================================================================
class DataSource:
    """数据源接口。load() 返回 (长表 DataFrame, IngestReport)。"""

    kind = "?"

    def describe(self):
        return self.kind

    def load(self, tpl):
        raise NotImplementedError

    # 给上层判断"要不要校验本地目录存在"
    def check(self):
        return True, ""


class DirectorySource(DataSource):
    """从本地目录读 Excel/CSV。

    这是现在的做法：一个目录下若干 Excel，ingest 负责合并成一张长表。
    """

    kind = "dir"

    def __init__(self, path):
        self.path = path

    def describe(self):
        return "本地目录 %s" % self.path

    def check(self):
        # path 可能是 None（没设 FITNESS_RAW_DIR），先挡住再 isdir
        if not self.path or not os.path.isdir(self.path):
            return False, ("没有指定数据目录%s\n"
                           "  三种指定方式：\n"
                           "    1) 环境变量   $env:FITNESS_RAW_DIR = \"D:\\数据\\9月体测\"\n"
                           "    2) 中控里说   \"D:\\数据\\9月体测\"，分析一下\n"
                           "    3) 命令行参数 python src\\agent1.py --dir \"D:\\数据\\9月体测\""
                           % (("：" + self.path) if self.path else ""))
        return True, ""

    def load(self, tpl):
        import ingest
        return ingest.ingest_dir(self.path, tpl)


class PgSource(DataSource):
    """从 PostgreSQL 的 fitness_raw 读原始体测数据。

    返回的形状必须和 DirectorySource 一致：
        (长表 DataFrame, IngestReport)

    列名用**中文字段**，因为上层 agent1 是按 ingest 的输出列名写的。
    数据库用英文列名，这里做一次映射 —— 边界清晰：
        数据库：英文 + 类型
        Python：中文列名（沿用现有代码）
    """

    kind = "pg"

    # 数据库列 ←→ ingest 输出列
    COLMAP = {
        "batch_name": "_batch",
        "record_no":  "记录号",
        "student_id": "学号",
        "name":       "姓名",
        "gender":     "性别",
        "item":       "测试项",
        "score":      "成绩",
        "raw_score":  "_raw_score",
        "conv_note":  "_conv_note",
        "suspect_note": "_suspect_note",
        "source_file": "_source_file",
        "source_row":  "_source_row",
        "test_time":  "测试时间",
    }

    def __init__(self, dsn=None, table="fitness_raw"):
        self.dsn = dsn or os.environ.get("FITNESS_PG_DSN")
        self.table = table

    def describe(self):
        # 别把密码打出来
        safe = "（未配置）" if not self.dsn else "（已配置）"
        return "PostgreSQL 表 %s %s" % (self.table, safe)

    def check(self):
        if not self.dsn:
            return False, ("没配 PostgreSQL 连接串。需要设 FITNESS_PG_DSN，"
                           "例如 postgresql://user:pass@host:5432/dbname")
        try:
            import psycopg  # noqa: F401
        except ImportError:
            return False, ("没装 psycopg。装：pip install \"psycopg[binary]\" "
                           "--target libs")
        # 真连一下，别只检查字符串
        try:
            import psycopg
            with psycopg.connect(self.dsn, connect_timeout=8) as c:
                with c.cursor() as cur:
                    cur.execute("SELECT to_regclass(%s) IS NOT NULL",
                                (self.table,))
                    if not cur.fetchone()[0]:
                        return False, ("连上了，但表 %s 不存在。"
                                       "先执行 sql/01_schema.sql" % self.table)
        except Exception as e:
            return False, "连不上 PostgreSQL：%s" % str(e)[:200]
        return True, ""

    def load(self, tpl):
        import pandas as pd
        import psycopg
        from psycopg.rows import dict_row
        import ingest

        cols = ", ".join(self.COLMAP.keys())
        sql = ("SELECT %s FROM %s "
               "ORDER BY test_time, student_id, item" % (cols, self.table))

        with psycopg.connect(self.dsn, connect_timeout=15) as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(sql)
                rows = cur.fetchall()

        df = pd.DataFrame(rows) if rows else pd.DataFrame(columns=list(self.COLMAP))
        # 数据库英文列名 → ingest 的中文列名
        df = df.rename(columns=self.COLMAP)
        # 保证列顺序稳定（和 ingest 输出一致）
        order = ["_batch", "记录号", "学号", "姓名", "性别",
                 "测试项", "成绩", "_raw_score",
                 "_conv_note", "_suspect_note",
                 "_source_file", "_source_row", "测试时间"]
        df = df[[c for c in order if c in df.columns]]

        # 造一份 report，让上层的字段校验逻辑照常工作
        report = ingest.IngestReport()
        report.files = ["pg://%s" % self.table]
        report.rows_in = len(df)
        report.rows_out = len(df)
        req = list(getattr(tpl, "required_fields", None) or [])
        report.missing_fields = [c for c in req if c not in df.columns]
        return df, report

    def load_batches(self):
        """列出库里的批次（导入方用来判断增量）。"""
        import psycopg
        with psycopg.connect(self.dsn, connect_timeout=10) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT batch_name, row_count, imported_at "
                            "FROM fitness_batch ORDER BY imported_at DESC")
                return cur.fetchall()



def make_source(kind=None, **kw):
    """按配置造一个数据源。

    kind 缺省时读环境变量 FITNESS_SOURCE（dir / pg），再缺省就是 dir。
    这样本地开发不用改代码，服务器上改个环境变量就行。
    """
    kind = (kind or os.environ.get("FITNESS_SOURCE") or "dir").lower()
    if kind in ("dir", "directory", "excel", "local"):
        return DirectorySource(kw.get("path") or os.environ.get("FITNESS_RAW_DIR"))
    if kind in ("pg", "postgres", "postgresql", "db"):
        return PgSource(dsn=kw.get("dsn"), table=kw.get("table", "fitness_raw"))
    raise ValueError("未知的数据源类型：%s（支持 dir / pg）" % kind)


# ================================================================
#  写：DataSink
# ================================================================
class DataSink:
    """输出接口。"""

    kind = "?"

    def describe(self):
        return self.kind

    def write(self, data, name, compact=False):
        """data 是可 JSON 序列化的 dict；name 是逻辑名字（如 frontend / analysis）。"""
        raise NotImplementedError


class FileSink(DataSink):
    """写到本地目录下的 JSON 文件。"""

    kind = "file"

    def __init__(self, out_dir):
        self.out_dir = out_dir

    def describe(self):
        return "本地文件 %s" % self.out_dir

    def write(self, data, name, compact=False):
        import json
        os.makedirs(self.out_dir, exist_ok=True)
        path = os.path.join(self.out_dir, "%s.json" % name)
        with open(path, "w", encoding="utf-8") as f:
            if compact:
                # 大文件（plans.json 14 MB）用紧凑格式，省一半体积
                json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            else:
                # 小文件用带缩进的，方便人直接看
                json.dump(data, f, ensure_ascii=False, indent=2)
        return path


class PgSink(DataSink):
    """把分析结果写进 PostgreSQL。

    ★ 两种写法，分工明确：

      fitness_export   整份 JSON 文档按名字存（analysis / plans / frontend …）
                       —— 通用、零改动就能跑、前端直接读
      fitness_result   一人一行，拆成真正的列
                       —— 给"按等级筛""按项目统计"这类查询用
      fitness_plan     一人一行

    先用 fitness_export 保证链路通，再往结构化表补 ——
    这样任何一步失败都不会把整条链断掉。
    """

    kind = "pg"

    def __init__(self, dsn=None, table="fitness_export"):
        self.dsn = dsn or os.environ.get("FITNESS_PG_DSN")
        self.table = table

    def describe(self):
        safe = "（未配置）" if not self.dsn else "（已配置）"
        return "PostgreSQL 表 %s %s" % (self.table, safe)

    def write(self, data, name, compact=False):
        import json
        import psycopg

        payload = json.dumps(data, ensure_ascii=False,
                             separators=(",", ":") if compact else None,
                             indent=None if compact else 2)
        size = len(payload.encode("utf-8"))

        with psycopg.connect(self.dsn, connect_timeout=15) as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO fitness_export (name, payload, size_bytes, updated_at)
                    VALUES (%s, %s::jsonb, %s, now())
                    ON CONFLICT (name) DO UPDATE
                       SET payload    = EXCLUDED.payload,
                           size_bytes = EXCLUDED.size_bytes,
                           updated_at = now()
                """, (name, payload, size))
            conn.commit()

        # 顺手把关键结果拆进结构化表，别只留个 JSON 大块
        try:
            if name == "analysis":
                self._write_results(data)
            elif name == "plans":
                self._write_plans(data)
        except Exception as e:
            # 结构化表失败不影响主链路（JSON 已经存好了）
            print("  [pg] 结构化表写入跳过：%s" % str(e)[:120])

        return "pg://fitness_export/%s（%.0f KB）" % (name, size / 1024.0)

    # ---------------- 结构化写入 ----------------

    def _write_results(self, data):
        """analysis.json → fitness_result（**一次测试一行**，一人可能有多次）。

        ★ 两个容易错的地方：
          ① 参数顺序必须和 INSERT 的列顺序一一对应。
             之前把「姓名」放在了 test_date 的位置，类型不匹配；
             异常又被外层 except 吞掉，结果表一直是空的。
          ② analysis 里的字段叫「短板」，不是「短板清单」
             （plans.json 里才叫短板清单）。字段名写错不会报错，
             只会静默存成空数组。
        """
        import json
        import psycopg

        students = (data or {}).get("students") or []
        if not students:
            return

        rows = []
        for s in students:
            short = s.get("短板") or s.get("短板清单") or []
            # 短板可能是一串字符串，也可能是 {项目,严重程度,得分} 的列表
            norm = []
            for x in short:
                if isinstance(x, dict):
                    norm.append({"项目": x.get("项目"),
                                 "严重程度": x.get("严重程度"),
                                 "得分": x.get("得分")})
                else:
                    norm.append({"项目": str(x)})

            rows.append((
                str(s.get("学号") or ""),          # student_id
                s.get("测试日期") or None,          # test_date
                s.get("姓名"),                      # name
                s.get("性别"),                      # gender
                s.get("等级"),                      # grade
                s.get("总分"),                      # total
                json.dumps(s.get("明细") or {}, ensure_ascii=False),
                json.dumps(norm, ensure_ascii=False),
            ))

        with psycopg.connect(self.dsn, connect_timeout=15) as conn:
            with conn.cursor() as cur:
                cur.executemany("""
                    INSERT INTO fitness_result
                        (student_id, test_date, name, gender, grade, total,
                         detail, shortboard, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, now())
                    ON CONFLICT (student_id, test_date) DO UPDATE
                       SET name       = EXCLUDED.name,
                           gender     = EXCLUDED.gender,
                           grade      = EXCLUDED.grade,
                           total      = EXCLUDED.total,
                           detail     = EXCLUDED.detail,
                           shortboard = EXCLUDED.shortboard,
                           updated_at = now()
                """, rows)
            conn.commit()
        print("  [pg] fitness_result 写入 %d 人" % len(rows))

    def _write_plans(self, data):
        """plans.json → fitness_plan + fitness_action_lib。"""
        import json
        import psycopg

        plans = (data or {}).get("plans") or []
        lib = (data or {}).get("动作库") or {}

        with psycopg.connect(self.dsn, connect_timeout=15) as conn:
            # 动作库（配置，先写）
            lib_rows = []
            for item, conf in lib.items():
                if not isinstance(conf, dict):
                    continue
                for sev in ("重度", "中度", "轻度"):
                    acts = conf.get(sev)
                    if acts:
                        lib_rows.append((
                            item, conf.get("方向"), sev,
                            json.dumps(acts, ensure_ascii=False),
                            conf.get("要点"),
                        ))
            with conn.cursor() as cur:
                if lib_rows:
                    cur.executemany("""
                        INSERT INTO fitness_action_lib
                            (item, direction, severity, actions, tips)
                        VALUES (%s, %s, %s, %s::jsonb, %s)
                        ON CONFLICT (item, severity) DO UPDATE
                           SET direction = EXCLUDED.direction,
                               actions   = EXCLUDED.actions,
                               tips      = EXCLUDED.tips
                    """, lib_rows)

                if plans:
                    cur.executemany("""
                        INSERT INTO fitness_plan (student_id, test_date, plan, updated_at)
                        VALUES (%s, %s, %s::jsonb, now())
                        ON CONFLICT (student_id, test_date) DO UPDATE
                           SET plan = EXCLUDED.plan,
                               updated_at = now()
                    """, [(str(p.get("学号") or ""),
                           p.get("测试日期") or None,
                           json.dumps(p, ensure_ascii=False)) for p in plans])
            conn.commit()
        print("  [pg] fitness_plan 写入 %d 份，动作库 %d 条"
              % (len(plans), len(lib_rows)))

    # ---------------- 读回（测试用） ----------------

    def read(self, name):
        import psycopg
        with psycopg.connect(self.dsn, connect_timeout=10) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT payload FROM fitness_export WHERE name=%s",
                            (name,))
                row = cur.fetchone()
                return row[0] if row else None





def make_sink(kind=None, **kw):
    """按配置造一个输出端。

    kind 缺省读环境变量 FITNESS_SINK（file / pg），缺省是 file。
    """
    kind = (kind or os.environ.get("FITNESS_SINK") or "file").lower()
    if kind in ("file", "json", "local"):
        return FileSink(kw.get("out_dir")
                        or os.path.join(os.path.dirname(
                            os.path.dirname(os.path.abspath(__file__))),
                            "data", "export"))
    if kind in ("pg", "postgres", "postgresql", "db"):
        return PgSink(dsn=kw.get("dsn"), table=kw.get("table", "fitness_result"))
    raise ValueError("未知的输出类型：%s（支持 file / pg）" % kind)


def write_json(data, path, compact=False):
    """把 data 写到 path —— 所有模块统一的落盘入口。

    ★ 为什么要这个函数
      原来 agent2/3/4 各自 `with open(...) + json.dump(...)`，
      切数据库时要把每一处都找出来改。

      现在它们都调这一行：
          datasource.write_json(out, OUT_JSON)
      以后接 PostgreSQL，只需要改 make_sink 的默认行为（或设个环境变量），
      调用方一行都不用动。

    参数：
      data    要写的 dict
      path    目标路径（用来推目录和文件名）
      compact 是否紧凑输出（大文件用）
    """
    out_dir = os.path.dirname(os.path.abspath(path)) or "."
    name = os.path.splitext(os.path.basename(path))[0]
    return make_sink(out_dir=out_dir).write(data, name, compact=compact)


def __main_selfcheck():
    for s in (make_source("dir", path=r"E:\C++\fitness\data\raw"),
              make_source("pg")):
        ok, msg = s.check()
        print("%-8s %-52s %s" % (s.kind, s.describe(), "√" if ok else "×"))
    for k in (make_sink("file"), make_sink("pg")):
        print("%-8s %s" % (k.kind, k.describe()))
    for r in (make_result_source("file"), make_result_source("pg")):
        print("%-8s %s" % (r.kind, r.describe()))


# ================================================================
#  读回结果：ResultSource
# ================================================================
# 前两层管"数据怎么进来、结果往哪走"，这一层管"结果怎么读回来"。
#
# ★ 为什么还要一层
#   分析结果有两个去处（本地 JSON / PG），但中控的查询函数原来只会读本地文件：
#       ana = load_json(ANALYSIS)
#   一旦 SINK=pg，本地就不写文件了，查询立刻全废 ——
#   实测现象是「分析跑完了，但问什么都说不清楚」。
#
#   所以把"读结果"也抽成接口。查询层不认识文件、也不认识数据库，
#   只认识逻辑名（analysis / plans / trend / frontend …）。


class ResultSource:
    """读已有分析结果。get(name) 返回 dict，找不到返回 None。"""

    kind = "?"

    def describe(self):
        return self.kind

    def get(self, name):
        raise NotImplementedError

    def exists(self, name):
        return self.get(name) is not None


class FileResultSource(ResultSource):
    """从本地 JSON 文件读。"""

    kind = "file"

    # 逻辑名 → 相对项目根的路径
    FILES = {
        "analysis":     ("data", "analysis", "analysis.json"),
        "trend":        ("data", "analysis", "trend.json"),
        "plans":        ("data", "plans", "plans.json"),
        "plans_index":  ("data", "plans", "plans_index.json"),
        "narrative":    ("data", "plans", "narrative.json"),
        "exercise_lib": ("data", "plans", "exercise_lib.json"),
        "chart_data":   ("data", "plans", "chart_data.json"),
        "frontend":     ("data", "export", "frontend.json"),
        "frontend_full": ("data", "export", "frontend_full.json"),
    }

    def __init__(self, base=None):
        self.base = base or BASE

    def describe(self):
        return "本地 JSON %s" % self.base

    def get(self, name):
        parts = self.FILES.get(name)
        if not parts:
            return None
        path = os.path.join(self.base, *parts)
        if not os.path.exists(path):
            return None
        try:
            import json
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None


class PgResultSource(ResultSource):
    """从 PostgreSQL 的 fitness_export 表读（整份 JSON 文档按 name 存）。

    带进程内缓存：一次交互里 analysis 有 5 MB，没必要读两遍。
    """

    kind = "pg"

    def __init__(self, dsn=None):
        self.dsn = dsn or os.environ.get("FITNESS_PG_DSN")
        self._cache = {}

    def describe(self):
        safe = "（未配置）" if not self.dsn else "（已配置）"
        return "PostgreSQL fitness_export %s" % safe

    def get(self, name):
        if name in self._cache:
            return self._cache[name]
        if not self.dsn:
            return None
        try:
            import psycopg
            with psycopg.connect(self.dsn, connect_timeout=10) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT payload FROM fitness_export WHERE name = %s",
                        (name,))
                    row = cur.fetchone()
            data = row[0] if row else None
        except Exception:
            # 连不上就当没有 —— 调用方会回落到本地文件
            data = None
        self._cache[name] = data
        return data

    def clear_cache(self):
        self._cache.clear()


_RESULT_SRC = None


def make_result_source(kind=None, fresh=False):
    """造一个结果源。

    kind 缺省读 FITNESS_RESULT；没设就跟 FITNESS_SINK 走
    （谁写谁读，避免"写进库里却在本地找不到"）。
    最后兜底 file。
    """
    global _RESULT_SRC
    if _RESULT_SRC is not None and kind is None and not fresh:
        return _RESULT_SRC

    k = (kind or os.environ.get("FITNESS_RESULT")
         or os.environ.get("FITNESS_SINK") or "file").lower()
    if k in ("pg", "postgres", "postgresql", "db"):
        src = PgResultSource()
    else:
        src = FileResultSource()

    if kind is None:
        _RESULT_SRC = src
    return src


def load_result(name, default=None):
    """读取一份分析结果文档。

    ★ 所有模块读结果都走这里，不再直接 open("analysis.json")。
      这样 SINK=pg 时，结果虽然没落到本地文件，也照样读得到。

      参数 name 用逻辑名：
        analysis / trend / plans / plans_index / narrative /
        exercise_lib / chart_data / frontend / frontend_full
    """
    try:
        data = make_result_source().get(name)
    except Exception:
        data = None
    return data if data is not None else default


if __name__ == "__main__":
    __main_selfcheck()

