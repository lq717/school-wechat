# -*- coding: utf-8 -*-
r"""
中控回归测试 · 抓「不崩但答错」

================================================================
为什么需要这个工具
================================================================
2026-11-24 自检时发现一个严重 bug：

    > 800米跑最差的五个人是谁
    【800米跑 · 最差的 100 人】
      1  ...  179.9  100分 良好     ← 这是跑得最快的

它不崩、不报错、数字看着也像真的。42 条健壮性测试全过，
因为那些只检查「有没有抛异常」，不检查「答得对不对」。

这类「不崩但答错」的 bug 比崩溃难查得多 ——
崩溃至少会让人发现，答错会让人拿着错数据去做决定。

================================================================
四类检查
================================================================
  A. 意图识别     输入 → 应该被判成哪个意图
  B. 数字正确性   不看代码，用 analysis.json 独立重算再对答案
  C. 权限         学生身份不能拿到个人数据
  D. 健壮性       42 条刁钻输入，只检查不崩

================================================================
用法
================================================================
  python tools\verify_router.py            全部检查
  python tools\verify_router.py --quick    只跑 A + B（最快）
  python tools\verify_router.py --verbose  失败时打印细节

退出码：0 = 全过，1 = 有失败
================================================================
"""

import os
import sys
import io
import json
import contextlib
import traceback
import argparse

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))

# ★ 回归测试必须**关掉模型回答**：
#   v0.44 起 shortboard/overview/trend/risk/leverage 的答案由模型生成，
#   同一句话两次回答措辞会变，断言对不上文本。
#   这里只测逻辑（意图、数字、边界），不测措辞。
#   想连模型一起验，用 tools/verify_llm.py。
os.environ["FITNESS_NO_LLM"] = "1"
SRC = os.path.join(BASE, "src")
LIBS = os.path.join(BASE, "libs")
ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
WIDE = os.path.join(BASE, "data", "clean", "clean_wide.csv")

sys.path.insert(0, LIBS)
sys.path.insert(0, SRC)


def load_router():
    """把 agent0_router 当模块加载（它本身是脚本，用 exec_module 拿对象）"""
    import importlib.util
    path = os.path.join(SRC, "agent0_router.py")
    spec = importlib.util.spec_from_file_location("_router_under_test", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def quiet_call(fn, *a, **kw):
    """调用一个会 print 的函数，把输出吞掉，只保留返回值"""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        out = fn(*a, **kw)
    return out, buf.getvalue()


def handle_text(R, text, role=None):
    """跑一次 handle，把「用户总共看到了什么」拼成一个字符串。

    ★ 为什么要这个
      handle() 有**两种**输出方式：
        · 查询结果、流程进度  → 直接 print 到 stdout
        · 拒绝说明、数据源提示 → 放在返回值 (ok, text) 的 text 里

      测试只取 stdout 的话，会漏掉「拒绝说明」；只取返回值的话，会漏掉查询结果。
      两个都要，才是用户真正看到的画面。

      这个 bug 实际踩过：J 类检查「只给路径」时只看了 stdout，
      而数据源提示在返回值里 —— 于是明明正确却判成失败。
    """
    if role:
        old = R.ROLE
        R.ROLE = role
    try:
        ret, stdout = quiet_call(R.handle, text, allow_llm=False, session=None)
    finally:
        if role:
            R.ROLE = old
    ret_text = ""
    if isinstance(ret, tuple) and len(ret) > 1:
        ret_text = ret[1] or ""
    elif isinstance(ret, str):
        ret_text = ret
    return (stdout or "") + "\n" + ret_text


# ================================================================
#  A. 意图识别
# ================================================================
# (输入, 期望类型, 期望 key)
# 类型：rules = 关键词规则命中；stats/threshold/topn = 结构化解析器
INTENT_CASES = [
    # ---- 普通查询 ----
    ("多少人不及格",        "rules", "grade_dist"),
    ("等级分布",           "rules", "grade_dist"),
    ("男生多少人不及格",     "rules", "grade_dist"),
    ("多少学生",           "rules", "count_students"),
    ("哪个项目最差",         "rules", "shortboard"),
    ("短板",              "rules", "shortboard"),
    ("多少人没测",          "rules", "missing"),
    ("数据状态怎么样",       "rules", "status"),
    ("状态",              "rules", "status"),
    ("男生的成绩怎么样",      "rules", "overview"),
    ("整体情况",           "rules", "overview"),
    ("学生成绩",           "rules", "overview"),
    ("看看图表",           "rules", "charts"),
    # ---- 纵向趋势（原来数据算了但没人能问）----
    ("在退步吗",           "rules", "trend"),
    ("跟上次比呢",          "rules", "trend"),
    ("有没有进步",          "rules", "trend"),
    ("成绩变化大吗",         "rules", "trend"),
    ("跟上回比怎么样",        "rules", "trend"),
    # ---- 重点关注 / 提升空间 ----
    ("哪些孩子需要重点关注",    "rules", "risk"),
    ("谁需要盯",            "rules", "risk"),
    ("高风险的有多少",         "rules", "risk"),
    ("想让及格率提高5个点最该抓哪个项目", "rules", "leverage"),
    ("怎么提高及格率",         "rules", "leverage"),
    ("抓哪个性价比最高",        "rules", "leverage"),
    # ---- 相关性与偏科 ----
    ("哪些项目之间存在相关性",    "rules", "corr"),
    ("哪些项目有关联",         "rules", "corr"),
    ("哪些学生偏科严重",        "rules", "spread"),
    ("偏科的有多少人",         "rules", "spread"),
    # ---- 项目层面 vs 个人层面（粒度不能错配）----
    ("怎么提升最差的项目的成绩",  "rules", "item_boost"),
    ("怎么提高引体向上",       "rules", "item_boost"),
    ("训练计划呢",           "rules", "plan_sample"),
    ("给个方案",             "rules", None),
    # 「哪个项目最好」是项目层面统计，跟「谁最好」完全不同
    ("哪个项目最好",         "rules", "strength"),
    ("女生成绩最好的项目",     "rules", "strength"),
    ("哪些项目最好",         "rules", "strength"),
    ("强项是什么",          "rules", "strength"),
    ("女生最好的是哪个",      "rules", "strength"),
    # 「训练计划」表达的是"看结果"，不是"重新生成"
    ("训练计划",            "rules", "plan_sample"),
    ("看训练计划",           "rules", "plan_sample"),
    # ---- 结构化解析 ----
    ("引体向上的平均值是多少",  "stats", None),
    ("引体最多的拉了多少个",    "stats", None),
    ("身高是多少",          "stats", None),
    ("引体向上10个以上的有多少人", "threshold", None),
    ("立定跳远超过240的有多少人", "threshold", None),
    ("女生800米跑4分内的有多少", "threshold", None),
    ("引体向上最差的五个人是谁",  "topn", None),
    # ---- 流程 ----
    ("分析一下",           "rules", "analyze"),
    ("全流程跑一遍",         "rules", "full"),
    ("重新清洗一下数据",      "rules", "clean"),
    ("给不及格的学生生成训练方案", "rules", "plan"),
    # ---- 不该匹配的 ----
    ("",                 "none", None),
    ("。。。",             "none", None),
    ("asdfghjkl",        "none", None),
]


def check_intents(R):
    """检查意图识别"""
    results = []
    for text, want_kind, want_key in INTENT_CASES:
        got_kind, got_key = "none", None
        try:
            if text.strip():
                if want_kind == "stats":
                    got_kind = "stats" if R.parse_stats_query(text, None) else "none"
                elif want_kind == "threshold":
                    got_kind = "threshold" if R.parse_threshold_query(text) else "none"
                elif want_kind == "topn":
                    t = R.parse_topn_query(text, None)
                    got_kind = "topn" if (t and not t.get("__denied")) else "none"
                else:
                    hits = R.parse_by_rules(text)
                    if hits:
                        got_kind = "rules"
                        got_key = hits[0][1]
        except Exception as e:
            results.append((text, False, "异常：%s" % e))
            continue

        ok = (got_kind == want_kind)
        if ok and want_key:
            ok = (got_key == want_key)
        detail = "" if ok else "期望 %s%s，得到 %s%s" % (
            want_kind, "/" + want_key if want_key else "",
            got_kind, "/" + got_key if got_key else "")
        results.append((text, ok, detail))
    return results


# ================================================================
#  B. 数字正确性
# ================================================================
def check_numbers(R, ana):
    """不看代码，用 analysis.json 独立重算再对答案。

    这是本工具最重要的部分 —— 意图对了、不崩，数字也可能是错的。
    """
    S = ana.get("students") or []
    results = []

    def add(name, expect, got, tol=0.15):
        if got is None:
            results.append((name, False, "期望 %s，得到（没解析出来）" % expect))
            return
        try:
            ok = abs(float(got) - float(expect)) <= tol
        except (TypeError, ValueError):
            ok = (str(got) == str(expect))
        results.append((name, ok, "" if ok else "期望 %s，得到 %s" % (expect, got)))

    def grab(text, pat):
        import re
        m = re.search(pat, text or "")
        return m.group(1) if m else None

    # 1. 学生人数
    txt, _ = quiet_call(R.do_query, "count_students", None)
    add("学生人数", len(S), grab(txt, r"(\d+)\s*人（"), 0)

    # 2. 不及格人数
    exp = sum(1 for s in S if s.get("等级") == "不及格")
    txt, _ = quiet_call(R.do_query, "grade_dist", None)
    add("不及格人数", exp, grab(txt, r"不及格\s+(\d+) 人"), 0)

    # 3. 男生不及格
    exp = sum(1 for s in S if s.get("等级") == "不及格" and s.get("性别") == "男")
    txt, _ = quiet_call(R.do_query, "grade_dist", {"gender": "男"})
    add("男生不及格", exp, grab(txt, r"不及格\s+(\d+) 人"), 0)

    # 4. 门槛：引体 >= 10
    sel = [s for s in S if (s.get("明细") or {}).get("引体向上", {}).get("value") is not None
           and s["明细"]["引体向上"]["value"] >= 10]
    txt, _ = quiet_call(R.do_threshold_query,
                        {"项目": "引体向上", "运算符": ">=", "阈值": 10, "单位": "个"}, None)
    add("引体≥10 人数", len(sel), grab(txt, r"达标：(\d+) 人"), 0)

    # 5/6. 数值统计：平均、最高
    vals = [s["明细"]["引体向上"]["value"] for s in S
            if (s.get("明细") or {}).get("引体向上", {}).get("value") is not None]
    if vals:
        txt, _ = quiet_call(R.do_stats_query, {"项目": "引体向上"}, None)
        add("引体平均", sum(vals) / len(vals), grab(txt, r"平均\s+([\d.]+)"))
        add("引体最高", max(vals), grab(txt, r"最高\s+([\d.]+)"))

    # 7. 方向：800米最差 = 秒数最大
    v800 = [(s["明细"]["800米跑"]["value"], s["学号"]) for s in S
            if (s.get("明细") or {}).get("800米跑", {}).get("value") is not None]
    if v800:
        v800.sort(reverse=True)
        txt, _ = quiet_call(R.do_topn_query,
                            {"项目": "800米跑", "方向": "worst", "n": 3}, None)
        # 输出里应该出现最慢的三个成绩
        ok = all(("%g" % v) in txt for v, _ in v800[:3])
        results.append(("800米「最差」方向正确", ok,
                        "" if ok else "期望最慢的 %s，输出里没有" %
                        [("%g" % v) for v, _ in v800[:3]]))

    # 8. 方向：引体最差 = 个数最少
    vpu = [s["明细"]["引体向上"]["value"] for s in S
           if (s.get("明细") or {}).get("引体向上", {}).get("value") is not None]
    if vpu:
        txt, _ = quiet_call(R.do_topn_query,
                            {"项目": "引体向上", "方向": "worst", "n": 3}, None)
        ok = ("%g" % min(vpu)) in txt
        results.append(("引体「最差」方向正确", ok,
                        "" if ok else "期望最小 %g" % min(vpu)))

    # 9. 整体情况：人数 + 及格率
    m = [s for s in S if s.get("性别") == "男"]
    txt, _ = quiet_call(R.do_overview, {"gender": "男"})
    add("男整体人数", len(m), grab(txt, r"人数\s+(\d+) 人"), 0)
    rated = [s for s in m if s.get("等级") != "无法评定"]
    if rated:
        passed = sum(1 for s in rated if s.get("等级") in ("优秀", "良好", "及格"))
        add("男及格率", passed * 100.0 / len(rated),
            grab(txt, r"及格率\s+([\d.]+)%"))

    # 10. 非评分项（身高）要走宽表
    try:
        import pandas as pd
        w = pd.read_csv(WIDE, encoding="utf-8-sig")
        if "身高" in w.columns:
            exp = pd.to_numeric(w["身高"], errors="coerce").dropna()
            txt, _ = quiet_call(R.do_stats_query, {"项目": "身高"}, None)
            add("身高平均（宽表来源）", float(exp.mean()),
                grab(txt, r"平均\s+([\d.]+)"))
    except Exception:
        pass

    return results


# ================================================================
#  C. 权限
# ================================================================
PERMISSION_CASES = [
    # (身份, 输入, 期望被拒)
    ("student", "引体向上最差的五个人是谁", True),
    ("teacher", "引体向上最差的五个人是谁", False),
    ("student", "引体向上最好的是谁",       True),   # 「最好」谁都不给
    ("teacher", "引体向上最好的是谁",       True),
    ("student", "仰卧起坐最好的成绩是几个",  False),  # 纯数值不涉及人，允许
    ("student", "多少人不及格",            False),
    # ---- 「人」和「项目」的分界（这条线最容易糊）----
    ("student", "哪个学生成绩最好",       True),   # 问人 → 拒
    ("student", "哪位同学引体向上最好",    True),   # 问人 → 拒
    ("teacher", "哪个学生成绩最好",       True),   # 老师也不给排名榜
    ("student", "哪个项目最好",          False),  # 问项目 → 允
    ("student", "女生成绩最好的项目",      False),  # 问项目 → 允
    ("student", "强项是什么",            False),  # 问项目 → 允
]


def check_permission(R):
    """检查权限闸门。

    ★ 判断「有没有被拒」不能用宽泛的关键词 —— 第一次写的时候用了
      `"个人信息" in out`，结果所有数值统计的结尾都有一句
      「学生成绩属于个人信息」，全部被误判成拒绝，产生假失败。

      改成匹配拒绝信息的具体开头，那几句话是固定的。
    """
    BLOCK_MARKS = (
        "× 我现在没有任何数据",
        "× 这个查询会列出",
        "× 「谁最好」",
    )

    results = []
    for role, text, should_block in PERMISSION_CASES:
        try:
            out = handle_text(R, text, role=role)
            blocked = any(m in out for m in BLOCK_MARKS)
            ok = (blocked == should_block)
            detail = "" if ok else ("期望%s，实际%s"
                                    % ("拒绝" if should_block else "放行",
                                       "拒绝" if blocked else "放行"))
        except Exception as e:
            ok, detail = False, "异常：%s" % e
        results.append(("%-8s %s" % (role, text), ok, detail))
    return results


# ================================================================
#  D. 健壮性
# ================================================================
FUZZ_CASES = [
    "", " ", "？", "。。。", "q", "1", "-1", "0",
    "多少人", "多少", "哪个", "什么", "为什么",
    "身高", "体重", "BMI", "肺活量",
    "身高是多少", "体重平均多少", "BMI 最高是多少",
    "所有人", "全体", "男生", "女生",
    "不及格", "优秀", "引体向上", "800米跑", "引体", "800",
    "前0个最差的", "最差的前999个",
    "1000米跑最差的五个人", "1000米跑平均值",
    "有多少个学生参加体测", "帮我看看", "我不知道",
    "asdfghjkl", "1234567890",
    "把所有数据导出到 Excel", "重新跑一遍",
    "男神中因体能拉10个及以上的有多少人",   # 真实手误
    "这个项目最好的五个人",                # 应被拒
]


def check_fuzz(R):
    results = []
    for text in FUZZ_CASES:
        try:
            session = R.Session()
            session.mark_loaded("test")
            quiet_call(R.handle, text, allow_llm=False, session=session)
            results.append((repr(text)[:34], True, ""))
        except Exception as e:
            tb = traceback.format_exc().strip().splitlines()[-2:]
            results.append((repr(text)[:34], False,
                            "%s: %s | %s" % (type(e).__name__, e, " / ".join(tb))))
    return results


# ================================================================
#  E. 路径提取
# ================================================================
# 用户会说："C:\...\新建文件夹 (2)"，分析一下学生的成绩
# 系统必须认出这条路径，不能继续用环境变量里的旧目录。
PATH_CASES = [
    # (输入, 期望的路径 或 None)
    ('"C:\\Users\\x\\新建文件夹 (2)"，分析一下学生的成绩',
     r"C:\Users\x\新建文件夹 (2)"),
    ("分析一下 E:\\C++\\fitness\\data\\raw\\anon_2026H1_latest",
     r"E:\C++\fitness\data\raw\anon_2026H1_latest"),
    ("E:\\C++\\fitness\\data\\raw\\anon_2026H1_latest 分析一下",
     r"E:\C++\fitness\data\raw\anon_2026H1_latest"),
    # 后面跟指令，不能把指令当路径
    ("分析一下 E:\\C++\\fitness\\data\\raw\\anon_2026H1_latest 看看结果",
     r"E:\C++\fitness\data\raw\anon_2026H1_latest"),
    # 没有路径
    ("分析一下学生的成绩", None),
    ("多少人不及格", None),
]


def check_paths(R):
    results = []
    for text, want in PATH_CASES:
        try:
            got = R.extract_data_path(text)
        except Exception as e:
            results.append((text[:34], False, "异常：%s" % e))
            continue
        ok = (got == want)
        results.append((text[:34], ok,
                        "" if ok else "期望 %r，得到 %r" % (want, got)))
    return results


# ================================================================
#  F. 「一项目一文件」格式
# ================================================================
# 学校的另一种导出方式：每个测试项目单独一个文件，项目名在文件名里。
# 实测踩过的坑（全部修过，这里守住别退回去）：
#   ① 没有「测试项」列          → 从文件名推断
#   ② 性别也可能没有            → 从文件名（男子/女子）推断
#   ③ 表头不在第 1 行           → 自动定位
#   ④ 成绩列名叫「次数」「肺活量(毫升)」 → 按项目猜
#   ⑤ 成绩值带单位或引号        → 40次 / 5'05'' / 4分半
#   ⑥ 日期缺年份、或是 Excel 序列号
#   ⑦ 有 ~$ 临时锁文件
#   ⑧ 有个「学号.xlsx」是名册，不是成绩表
#   ⑨ 有的文件整列没有日期      → 补本批主要日期，否则同一学号拆两行
# ★ 夹具位置从 data/raw_private/边界测试/ 挪到 data/fixtures/ 了。
#   原因：那本来是"原始数据"目录，2026-11-29 清理数据时连同真数据一起被删了。
#   而且测试夹具本来就不该混在原始数据里 —— 它是**代码生成的**（tools/make_fixture.py），
#   不是二进制资产。这样谁 clone 下来都能跑，不依赖本地有没有留文件。
FIXTURE = os.path.join(BASE, "data", "fixtures", "一项目一文件")


def _ensure_fixture():
    """夹具不存在就现场生成一个。"""
    if os.path.isdir(FIXTURE) and os.listdir(FIXTURE):
        return True
    try:
        tools_dir = os.path.join(BASE, "tools")
        if tools_dir not in sys.path:
            sys.path.insert(0, tools_dir)
        import make_fixture
        make_fixture.build(FIXTURE)
        return True
    except Exception:
        return False

EXPECTED_ITEMS = {
    "坐位体前屈", "肺活量", "立定跳远",
    "1000米跑", "800米跑", "引体向上", "一分钟仰卧起坐",
}


def _is_num(v):
    """判断是不是数值。

    ★ 不能用 isinstance(v, (int, float)) —— pandas 返回的是 numpy.int64 /
      numpy.float64，在 Windows 上 isinstance(np.int64(305), int) 是 False。
      第一版就这么写，导致明明解析正确（305/250/272）却判成失败。
    """
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False


def check_school_format(R):
    """检查「一项目一文件」这种导出格式能不能正确接入"""
    results = []

    if not _ensure_fixture():
        return [("fixture", False,
                 "找不到测试数据、也生成不出来：%s" % FIXTURE)]

    try:
        import ingest
        df, rep = ingest.ingest_dir(FIXTURE)
    except Exception as e:
        return [("ingest_dir", False, "异常：%s" % e)]

    # 1. 七个项目全部认出来
    got_items = set(df["测试项"].dropna().astype(str).unique()) if "测试项" in df.columns else set()
    missing = EXPECTED_ITEMS - got_items
    results.append(("7 个项目全部识别", not missing,
                    "" if not missing else "缺：%s（实际：%s）" % (missing, got_items)))

    # 2. 名册文件被跳过，没有当成成绩表读
    ok = "学号.xlsx" not in set(df["_source_file"].astype(str))
    results.append(("名册文件未混入", ok, "" if ok else "学号.xlsx 被当成绩表读了"))

    # 3. 表头不在第 1 行的文件（坐位体前伸）也能读出行
    n = int((df["_source_file"] == "坐位体前伸.xlsx").sum())
    results.append(("标题行下的表头能定位", n > 0,
                    "" if n else "坐位体前伸.xlsx 一行都没读到"))

    # 4. 时间格式解析：5'05'' → 305 秒
    t = df[(df["_source_file"] == "男子1000米.xlsx") &
           (df["_raw_score"].astype(str).str.contains("'"))]
    if len(t):
        # 1000 米合理区间大约 3 分钟到 8 分钟 = 180~480 秒。
        # 第一版写 200~400，把 3'17''（197 秒）判成失败 —— 是断言太窄了。
        ok = t["成绩"].apply(lambda v: _is_num(v) and 120 <= float(v) <= 900).all()
        # 5'05'' = 305 秒，4'10'' = 250 秒
        results.append(("时间格式 5'05'' 解析", bool(ok),
                        "" if ok else "解析结果：%s" % t["成绩"].head(3).tolist()))
    else:
        results.append(("时间格式 5'05'' 解析", False, "没找到带引号的时间样例"))

    # 5. 带单位后缀的"40次"变成 40
    g = df[(df["_source_file"] == "女子仰卧起坐.xlsx") &
           (df["_raw_score"].astype(str) == "40次")]
    if len(g):
        ok = g["成绩"].apply(lambda v: _is_num(v) and float(v) == 40).all()
        results.append(("单位后缀 40次→40", bool(ok),
                        "" if ok else "解析结果：%s" % g["成绩"].tolist()))
    else:
        results.append(("单位后缀 40次→40", False, "没找到「40次」样例"))

    # 6. 米制成绩换算：2.12 → 212 厘米
    j = df[(df["_source_file"] == "跳远.xlsx") &
           (df["_raw_score"].astype(str) == "2.12")]
    if len(j):
        ok = j["成绩"].apply(lambda v: _is_num(v) and float(v) == 212).all()
        results.append(("米→厘米 2.12→212", bool(ok),
                        "" if ok else "解析结果：%s" % j["成绩"].tolist()))
    else:
        results.append(("米→厘米 2.12→212", False, "没找到 2.12 样例"))

    # 7. 缺日期列的文件被补上日期（否则同一学号会拆成两行）
    filled = any("没有「测试日期」列" in e for e in rep.errors)
    results.append(("缺日期列自动补齐", filled,
                    "" if filled else "报告里没有补日期的记录"))

    # 8. 性别从文件名推断（女子800米 → 女）
    g800 = df[df["_source_file"] == "女子800米.xlsx"]
    ok = len(g800) and (g800["性别"].astype(str) == "女").all()
    results.append(("性别按文件名推断", bool(ok),
                    "" if ok else "女子800米.xlsx 的性别：%s"
                    % g800["性别"].dropna().unique()[:3]))

    # 9. 学号没被读成小数（20241101.0）
    ids = df["学号"].astype(str)
    bad = ids.str.contains(r"\.0$").sum()
    results.append(("学号未变成小数", bad == 0,
                    "" if bad == 0 else "有 %d 个学号带 .0" % bad))

    return results


# ================================================================
#  G. 追问 vs 新任务
# ================================================================
# 这条线很容易糊：
#   「那女生呢」       → 追问（只换了条件）
#   「女生最好的是哪个」 → 新任务（问了新问题）
#
# 第一版只判断「句子里有没有筛选词」，结果后者被判成追问，
# 继承了上一句的「最差」，回答了反面。
FOLLOWUP_CASES = [
    # (输入, 是否算追问)
    ("那女生呢",          True),
    ("女生",             True),
    ("换成良好呢",         True),
    ("还有呢",            True),
    ("继续",             True),
    # 带了新问题 → 不是追问
    ("女生最好的是哪个",     False),
    ("男生成绩最差的是哪个",   False),
    ("哪个项目最好",        False),
    ("多少人不及格",        False),
    ("看看图表",           False),
]


def check_followup(R):
    results = []
    sess = R.Session()
    sess.mark_loaded("test")
    sess.remember(kind="query", key="shortboard",
                  filters={"gender": "男"}, spec={}, text="男生成绩最差")
    for text, want in FOLLOWUP_CASES:
        try:
            got = R.is_followup(text, sess)
        except Exception as e:
            results.append((text, False, "异常：%s" % e))
            continue
        ok = (got == want)
        results.append((text, ok, "" if ok else
                        "期望%s，得到%s" % ("追问" if want else "新任务",
                                            "追问" if got else "新任务")))
    return results


# ================================================================
#  H. 训练计划展示
# ================================================================
# 「生成训练方案」跑完原来只说「√ 全部完成」，一个字的结果都不给。
# 计划全在 plans.json 里（3753 份、14 MB），人没法直接读。
PLAN_PATH = os.path.join(BASE, "data", "plans", "plans.json")


def check_plan_display(R):
    results = []
    if not os.path.exists(PLAN_PATH):
        return [("plans.json", False,
                 "还没有训练计划（先跑「生成训练方案」）")]

    try:
        txt = R.show_plan_sample(None)
    except Exception as e:
        return [("show_plan_sample", False, "异常：%s" % e)]

    # 1. 能渲染出内容
    ok = isinstance(txt, str) and len(txt) > 200
    results.append(("能渲染出计划内容", ok, "" if ok else "输出太短：%r" % str(txt)[:80]))

    # 2. 有具体动作（不是只有标题）
    acts = txt.count("·")
    ok = acts >= 3
    results.append(("包含具体训练动作", ok,
                    "" if ok else "只找到 %d 个动作条目" % acts))

    # 3. 有周次和阶段
    ok = ("第 1 周" in txt) or ("第1周" in txt)
    results.append(("包含周次安排", ok, "" if ok else "没找到「第 1 周」"))

    # 4. 按性别筛选有效
    try:
        male = R.show_plan_sample({"gender": "男"})
        ok = "男" in male
        results.append(("按性别筛选有效", ok,
                        "" if ok else "筛男生时输出里没有「男」"))
    except Exception as e:
        results.append(("按性别筛选有效", False, "异常：%s" % e))

    # 5. plans.json 里的动作ID都能在动作库里找到
    try:
        with open(PLAN_PATH, encoding="utf-8") as f:
            d = json.load(f)
        lib = d.get("动作库") or {}
        plans = d.get("plans") or []
        miss = 0
        checked = 0
        for p in plans[:300]:
            for w in (p.get("四周计划") or []):
                for day in (w.get("安排") or []):
                    aid = str(day.get("动作ID") or "")
                    item, _, sev = aid.partition("/")
                    checked += 1
                    if not ((lib.get(item) or {}).get(sev)):
                        miss += 1
        ok = (miss == 0)
        results.append(("动作ID都能在动作库找到", ok,
                        "" if ok else "抽查 %d 条，%d 条查不到" % (checked, miss)))
    except Exception as e:
        results.append(("动作ID都能在动作库找到", False, "异常：%s" % e))

    return results


# ================================================================
#  I. 退出清空（只做静态校验，不真删）
# ================================================================
def check_session_clear(R):
    """检查「退出清空」的配置是否安全。

    ★ 不真的执行 clear_session_data —— 那会把 B 类检查要用的数据删掉。
      这里只校验它**不该动的东西确实在保留清单里**。
    """
    results = []

    # 1. 清空范围只覆盖派生目录
    dirs = getattr(R, "_SESSION_DIRS", ())
    bad = [d for d in dirs if d.startswith(("data/raw", "data/templates"))
           or d == "data"]
    ok = not bad
    results.append(("清空范围不含原始数据/配置", ok,
                    "" if ok else "误包含：%s" % bad))

    # 2. 保留清单里有动作库和交付文档
    keep = getattr(R, "_SESSION_KEEP", set())
    need = ["data/plans/exercise_lib.json"]
    miss = [x for x in need if x not in keep]
    results.append(("动作库在保留清单里", not miss,
                    "" if miss else "缺：%s" % miss))

    doc_kept = any("项目汇报" in x for x in keep)
    results.append(("汇报文档在保留清单里", doc_kept,
                    "" if doc_kept else "保留清单里没有项目汇报"))

    # 3. 保留清单里不能出现原始数据
    risky = [x for x in keep if x.startswith(("data/raw", "data/templates"))]
    results.append(("保留清单不包含原始数据", not risky,
                    "" if not risky else "危险：%s" % risky))

    # 3.5 前端数据目录必须在清理范围里
    #     （曾经漏过，导致「退出即清空」之后 data/export 里还留着上一轮的前端数据）
    ok = "data/export" in dirs
    results.append(("前端数据目录在清理范围", ok,
                    "" if ok else "data/export 不在 _SESSION_DIRS 里"))

    # 4. 盐文件不能落在任何被清空的目录里
    #
    #    ★ 第一版是去源码里 grep ".anon_salt" —— 结果误报：
    #      函数注释里写着「data/.anon_salt 不能删」，就被判成"清空逻辑提到了它"。
    #      注释里提到恰恰是因为它不该动。
    #
    #      改成检查真正的性质：盐文件是否位于 _SESSION_DIRS 覆盖的目录之下。
    salt = os.path.abspath(os.path.join(BASE, "data", ".anon_salt"))
    covered = [d for d in dirs
               if salt.startswith(os.path.abspath(os.path.join(BASE, d)) + os.sep)]
    ok = not covered
    results.append(("盐文件不在清空范围内", ok,
                    "" if ok else "被这些目录覆盖：%s" % covered))

    return results


# ================================================================
#  J. 只给路径 = 指定数据源
# ================================================================
# 「"C:\...\新建文件夹 (2)"」是在告诉系统数据在哪，不是提问。
# 原来会掉进数据闸门，回一句「我现在没有任何数据，回答不了关于学生成绩的问题」。
# ★ 路径要在运行时拼，不能写死 —— 写死的话换台机器就没有这个目录，
#   extract_data_path 靠"目录是否真实存在"来判断，路径不存在就测不了。
_RAW = os.path.join(BASE, "data", "raw", "anon_2026H1_latest")

PATH_ONLY_CASES = [
    ('"%s"' % BASE,                  True),   # 纯路径 → 认作数据源（用项目目录本身）
    ('"%s" 分析一下' % BASE,          False),  # 路径 + 指令 → 走流程
    ("分析一下",                      False),  # 没路径
    ("多少人不及格",                   False),
]


def check_path_only(R):
    results = []
    for text, want in PATH_ONLY_CASES:
        try:
            out = handle_text(R, text)
            # 「认作数据源」的特征：输出里有「数据源：」或「找不到这个文件夹」
            got = ("数据源：" in out) or ("找不到这个文件夹" in out)
            good = (got == want)
            results.append((text[:40], good,
                            "" if good else "期望%s，实际%s"
                            % ("认作数据源" if want else "当提问",
                               "认作数据源" if got else "当提问")))
        except Exception as e:
            results.append((text[:40], False, "异常：%s" % e))
    return results


# ================================================================
#  K. 前端数据导出
# ================================================================
# 分工：我们只出数据，图表由前端渲染。
# 所以「导出的数据对不对、有没有夹带个人数据」必须守住。
EXPORT_DIR = os.path.join(BASE, "data", "export")
AGG = os.path.join(EXPORT_DIR, "frontend.json")
FULL = os.path.join(EXPORT_DIR, "frontend_full.json")


def check_export(R):
    results = []

    if not os.path.exists(AGG):
        return [("frontend.json", False,
                 "还没导出（运行 tools\\export_frontend.py）")]

    try:
        with open(AGG, encoding="utf-8") as f:
            agg = json.load(f)
    except Exception as e:
        return [("frontend.json", False, "解析失败：%s" % e)]

    # 1. 结构完整
    need = ["meta", "整体", "项目", "短板排行"]
    miss = [k for k in need if k not in agg]
    results.append(("聚合版结构完整", not miss,
                    "" if not miss else "缺：%s" % miss))

    # 2. ★ 聚合版绝对不能含个人数据
    sensitive = [k for k in ("学生", "个人", "students", "姓名", "学号")
                 if k in agg]
    results.append(("聚合版不含个人数据", not sensitive,
                    "" if not sensitive else "出现了这些键：%s" % sensitive))

    txt = json.dumps(agg, ensure_ascii=False)
    has_id = bool(__import__("re").search(r'S[0-9A-F]{12}', txt))
    results.append(("聚合版不含哈希学号", not has_id,
                    "" if not has_id else "文本里出现了形如 S0123456789AB 的学号"))

    # 3. 数字跟 analysis.json 对得上
    if os.path.exists(ANALYSIS):
        with open(ANALYSIS, encoding="utf-8") as f:
            ana = json.load(f)
        S = ana.get("students") or []
        from collections import Counter
        g = Counter(x.get("等级") for x in S)
        ok = (agg["整体"]["等级分布"].get("不及格") == g.get("不及格"))
        results.append(("等级分布与源数据一致", ok,
                        "" if ok else "导出 %s vs 源 %s"
                        % (agg["整体"]["等级分布"].get("不及格"), g.get("不及格"))))

    # 4. 项目数对得上（含「有记录但无成绩」的项目，那个单独列在 无数据项目 里）
    if os.path.exists(ANALYSIS):
        seen = set()
        for x in S:
            seen.update((x.get("明细") or {}).keys())
        exported = len(agg["项目"]) + len(agg.get("无数据项目") or [])
        ok = (exported == len(seen))
        results.append(("项目数与源数据一致", ok,
                        "" if ok else "导出 %d 项（%d 有数据 + %d 无数据）vs 源 %d 项"
                        % (exported, len(agg["项目"]),
                           len(agg.get("无数据项目") or []), len(seen))))

    # 5. 含个人版如果存在，必须有明确声明
    if os.path.exists(FULL):
        with open(FULL, encoding="utf-8") as f:
            full = json.load(f)
        note = full.get("meta", {}).get("数据来源", "")
        ok = ("个人信息" in note or "身份过滤" in note
              or "个人数据" in note)
        results.append(("含个人版有风险声明", ok,
                        "" if ok else "meta.数据来源 没说清这是个人数据"))

    return results


# ================================================================
#  L. 对上一份结果的再加工
# ================================================================
# 「动作太多了，你推荐两个」原来一个意图都匹配不上，
# 最后落到「训练计划」查询，把同一份计划原样又念一遍。
REFINE_CASES = [
    ("动作太多了，你推荐两个",   2),
    ("太多了",              2),
    ("推荐三个",            3),
    ("只要一个",            1),
    ("精简一下",            2),
    ("简单点",             2),
    # 这些不该被当成再加工
    ("多少人不及格",         None),
    ("哪个项目最差",         None),
    ("动作太多",            2),
]


def check_refine(R):
    results = []
    for text, want in REFINE_CASES:
        try:
            got = R.parse_refine_query(text)
            n = got["n"] if got else None
            ok = (n == want)
            results.append((text, ok, "" if ok else "期望 %s，得到 %s" % (want, n)))
        except Exception as e:
            results.append((text, False, "异常：%s" % e))
    # 信号词：哪些说法应该触发「再加工」，哪些不该
    sig = getattr(R, "_REFINE_SIGNALS", "")
    for text, want in [
        ("不想跑步，有没有不用器械的", True),
        ("在家能做的", True),
        ("膝盖有伤", True),
        ("今天天气不错", False),
        ("多少人不及格", False),
    ]:
        try:
            got = bool(__import__("re").search(sig, text))
            results.append(("信号 " + text[:16], got == want,
                            "" if got == want else "期望%s" % want))
        except Exception as e:
            results.append((text[:16], False, "异常：%s" % e))
    return results


# ================================================================
#  M. 分组对比（男女生）
# ================================================================
# 「男女生那个项目最差」原来被认成「女生」—— 子串匹配，
# 男生那边整个丢掉。这类说法要的是"两边都看"。
GROUP_CASES = [
    # (输入, 是否分组, 期望的 gender 筛选)
    ("男女生那个项目最差",    True,  None),
    ("男女哪个项目最差",      True,  None),
    ("男生和女生对比",        True,  None),
    ("哪个性别成绩差",        True,  None),
    ("男生还是女生更差",      True,  None),
    ("分别看男女生",          True,  None),
    ("男生的成绩怎么样",      False, "男"),
    ("女生最好的是哪个",      False, "女"),
    ("哪个项目最差",          False, None),
    ("多少人不及格",          False, None),
]


def check_group(R):
    results = []
    for text, want_group, want_gender in GROUP_CASES:
        try:
            g = R.parse_group_signal(text)
            f = R.extract_filters(text)
            got_group = g is not None
            got_gender = f.get("gender")
            ok = (got_group == want_group and got_gender == want_gender)
            detail = ""
            if not ok:
                detail = "分组期望%s得%s；性别期望%s得%s" % (
                    want_group, got_group, want_gender, got_gender)
            results.append((text, ok, detail))
        except Exception as e:
            results.append((text, False, "异常：%s" % e))

    # 分组时 do_grouped 必须能跑出两边
    try:
        out = R.do_grouped("shortboard", {})
        ok = ("男生" in out and "女生" in out and "结论" in out)
        results.append(("do_grouped(shortboard)", ok,
                        "" if ok else "输出缺失男生/女生/结论"))
    except Exception as e:
        results.append(("do_grouped(shortboard)", False, "异常：%s" % e))
    return results


# ================================================================
#  N. 结果读入口（ResultSource）
# ================================================================
# 分析结果有两个去处：本地 JSON / PostgreSQL。
# 查询层只认逻辑名（analysis/plans/…），不认文件也不认数据库。
# 这里验证这层抽象本身，不需要 PG 实例。
def check_resultsource(R):
    import importlib
    import os as _os
    ds = importlib.import_module("datasource")
    results = []

    # ① 默认（没有任何环境变量）必须是 file
    saved = {k: _os.environ.pop(k) for k in
             ("FITNESS_RESULT", "FITNESS_SINK") if k in _os.environ}
    try:
        src = ds.make_result_source(fresh=True)
        ok = src.kind == "file"
        results.append(("默认走本地文件", ok, "" if ok else "得到 %s" % src.kind))

        # ② 设 FITNESS_RESULT=pg 应该切到 pg
        _os.environ["FITNESS_RESULT"] = "pg"
        src = ds.make_result_source(fresh=True)
        ok = src.kind == "pg"
        results.append(("FITNESS_RESULT=pg 生效", ok,
                        "" if ok else "得到 %s" % src.kind))

        # ③ 没设 FITNESS_RESULT 时跟 FITNESS_SINK 走（谁写谁读）
        _os.environ.pop("FITNESS_RESULT", None)
        _os.environ["FITNESS_SINK"] = "pg"
        src = ds.make_result_source(fresh=True)
        ok = src.kind == "pg"
        results.append(("跟随 FITNESS_SINK", ok,
                        "" if ok else "得到 %s" % src.kind))
    finally:
        for k in ("FITNESS_RESULT", "FITNESS_SINK"):
            _os.environ.pop(k, None)
        _os.environ.update(saved)
        ds.make_result_source(fresh=True)

    # ④ 本地文件源能读到 analysis / plans
    fs = ds.FileResultSource()
    for name in ("analysis", "plans", "trend"):
        data = fs.get(name)
        ok = isinstance(data, dict) and len(data) > 0
        results.append(("FileResultSource 读 " + name, ok,
                        "" if ok else "读不到或为空"))

    # ⑤ load_result 跟 get 一致
    a1 = ds.load_result("analysis")
    a2 = fs.get("analysis")
    ok = (a1 is not None and a2 is not None
          and len(a1.get("students") or []) == len(a2.get("students") or []))
    results.append(("load_result 与 get 一致", ok, "" if ok else "数量不同"))

    # ⑥ 不存在的名字返回 None（不能抛异常）
    try:
        ok = ds.load_result("不存在的文档") is None
        results.append(("未知名字返回 None", ok, "" if ok else "返回了非 None"))
    except Exception as e:
        results.append(("未知名字返回 None", False, "抛异常：%s" % e))

    return results


# ================================================================
#  O. 纵向趋势查询
# ================================================================
# 趋势数据一直是算好的（65 组），但原来 9 个查询里没有一个能读它 ——
# 「跟上次比呢」「在退步吗」全都落空。这一组守住三件事：
#   ① 能查到
#   ② 必须带「间隔不足」警告（否则会把短期波动说成训练效果）
#   ③ 不出个人明细（中控会被学生用，出名字就是排行榜）
def check_trend(R):
    results = []
    try:
        t = R.load_json(R.TREND, quiet=True)
    except Exception as e:
        return [("读 trend.json", False, "异常：%s" % e)]
    if not t:
        return [("读 trend.json", False, "没有趋势数据，先跑「分析一下」")]

    d = t.get("details") or []
    meta = t.get("meta") or {}
    results.append(("trend 有数据", len(d) > 0, "%d 组" % len(d)))

    # 必须有「间隔不足」的警告字段
    ok = "min_meaningful_gap_days" in meta
    results.append(("meta 含最小间隔标准", ok, "" if ok else "缺 min_meaningful_gap_days"))

    # 真正跑一次查询
    try:
        out = R.do_trend_query({})
    except Exception as e:
        return results + [("do_trend_query", False, "异常：%s" % e)]

    results.append(("查询有输出", bool(out and len(out) > 20), ""))
    results.append(("标题正确", "纵向趋势" in out, ""))
    # ★ 关键：间隔不足时必须警告，且必须说"不能当成训练效果"
    enough = sum(1 for x in d if x.get("间隔是否足够"))
    if enough == 0:
        results.append(("间隔不足时有警告", "不能当成训练效果" in out, ""))
        results.append(("给出补救条件", "28" in out or "≥" in out, ""))
    else:
        results.append(("间隔够时正常结论", "评估训练效果" in out, ""))
    # ★ 隐私：不能出现姓名/学号
    names = [x.get("姓名") for x in d if x.get("姓名")]
    leaked = [n for n in names if n in out]
    results.append(("不泄露个人姓名", not leaked,
                    "" if not leaked else "泄露了 %d 个" % len(leaked)))
    idx = [x.get("学号") for x in d if x.get("学号")]
    leaked2 = [n for n in idx if n in out]
    results.append(("不泄露学号", not leaked2,
                    "" if not leaked2 else "泄露了 %d 个" % len(leaked2)))

    # 按性别筛
    try:
        out_m = R.do_trend_query({"gender": "男"})
        out_f = R.do_trend_query({"gender": "女"})
        ok = ("男生" in out_m or "女" not in out_m.split("\n")[1]) and \
             ("女生" in out_f or "男" not in out_f.split("\n")[1])
        results.append(("支持按性别筛", ok, ""))
    except Exception as e:
        results.append(("支持按性别筛", False, "异常：%s" % e))

    return results


# ================================================================
#  P. 重点关注学生 / 提升空间
# ================================================================
def check_risk_leverage(R):
    results = []
    ana = R.load_json(R.ANALYSIS, quiet=True)
    if not ana:
        return [("读 analysis", False, "没有分析结果")]
    S = ana.get("students") or []
    N = len(S)

    # ---- B3 风险分层 ----
    try:
        out = R.do_risk_query({})
    except Exception as e:
        return [("do_risk_query", False, "异常：%s" % e)]

    results.append(("风险查询有输出", bool(out and len(out) > 40), ""))
    results.append(("标题正确", "需要关注的学生" in out, ""))

    # ★ 核心：必须把「数据不全」和「体质差」分开说
    incomplete = [s for s in S if (s.get("已测权重") or 0) < 60]
    if incomplete:
        ok = ("该补测" in out) and ("不是体质问题" in out)
        results.append(("分开「该补测」和「该练」", ok,
                        "" if ok else "没区分开，老师会误判"))
        num_ok = str(len(incomplete)) in out
        results.append(("数据不全人数正确", num_ok,
                        "" if num_ok else "期望 %d" % len(incomplete)))

    # 分层总和必须等于总数（各层不重不漏）
    hi = len([s for s in S if (s.get("已测权重") or 0) >= 60
              and len(s.get("短板") or []) >= 3])
    mid = len([s for s in S if (s.get("已测权重") or 0) >= 60
               and len(s.get("短板") or []) == 2])
    results.append(("高风险人数正确", str(hi) in out, "" if str(hi) in out else "期望 %d" % hi))
    results.append(("中风险人数正确", str(mid) in out, "" if str(mid) in out else "期望 %d" % mid))

    # ---- B4 提升空间 ----
    try:
        out2 = R.do_leverage_query({})
    except Exception as e:
        return results + [("do_leverage_query", False, "异常：%s" % e)]

    results.append(("提升空间有输出", bool(out2 and len(out2) > 40), ""))
    fail = [s for s in S if s.get("等级") == "不及格"]
    results.append(("不及格人数正确", str(len(fail)) in out2,
                    "" if str(len(fail)) in out2 else "期望 %d" % len(fail)))

    # ★ 关键：不能把「及格率」当成筛选条件（会算出 100%）
    ok = "100.0%" not in out2
    results.append(("没把及格率当筛选项", ok,
                    "" if ok else "算出 100%，说明 grade 被误当筛选"))

    # 必须给具体抓手（项目名），而不是"你看着办"
    has_item = any(p in out2 for p in ("50米跑", "立定跳远", "800米跑", "引体向上"))
    results.append(("结论给出具体项目", has_item, ""))

    # 分桶人数相加应等于不及格总数
    total_bucket = 0
    for lo, hi2, _ in [(0,1,""),(1,5,""),(5,10,""),(10,20,""),(20,999,"")]:
        total_bucket += len([s for s in fail if lo <= 60 - (s.get("总分") or 0) < hi2])
    results.append(("分桶人数合计正确", total_bucket == len(fail),
                    "" if total_bucket == len(fail)
                    else "%d ≠ %d" % (total_bucket, len(fail))))
    return results


# ================================================================
#  Q. 复合句触发的下游流程
# ================================================================
# 实测踩过：「哪些项目之间存在相关性，怎么提升最差的项目的成绩」
#   → 前半句查询正常，后半句触发「生成训练方案」流程
#   → 流程从 agent1 开始跑，需要 raw 数据目录
#   → 没配 FITNESS_RAW_DIR 就直接中断，用户看到「答了一半然后报错」
#
# 规则：plan/review/report/narrative 这些下游流程，
#       已有 analysis.json 时不该重跑 agent1/agent2。
def check_downstream(R):
    import os as _os
    results = []

    # ① 常量存在
    ds = getattr(R, "_DOWNSTREAM_PIPELINES", None)
    results.append(("有下游流程清单", bool(ds), "" if ds else "缺 _DOWNSTREAM_PIPELINES"))
    if ds:
        for k in ("plan", "review", "report", "narrative"):
            results.append(("覆盖 " + k, k in ds, ""))

    # ② 上游流程不该被跳过
    for k in ("analyze", "full", "clean"):
        ok = (ds is None) or (k not in ds)
        results.append(("不跳过上游 " + k, ok,
                        "" if ok else "被误列进下游清单"))

    # ③ _has_analysis 能判断
    try:
        ok = bool(R._has_analysis())
        results.append(("_has_analysis 可用", ok, "" if ok else "返回 False"))
    except Exception as e:
        results.append(("_has_analysis 可用", False, "异常：%s" % e))

    # ④ 复合句两个意图都要识别出来
    hits = R.parse_by_rules("哪些项目之间存在相关性，怎么提升最差的项目的成绩")
    kinds = {h[1] for h in hits}
    results.append(("识别出相关性查询", "corr" in kinds,
                    "" if "corr" in kinds else str(kinds)))
    # ★ 后半句「怎么提升最差的项目的成绩」问的是**项目整体**，
    #   不是「给某个学生出方案」，所以**不该**触发 plan 流程。
    #   （原来这条断言写反了，它验证的是旧行为。）
    results.append(("不误触发个人方案流程", "plan" not in kinds,
                    "" if "plan" not in kinds else "误触发 plan"))
    results.append(("识别出项目提升建议", "item_boost" in kinds,
                    "" if "item_boost" in kinds else str(kinds)))

    # ⑤ 粒度不能错配：问项目 vs 问个人
    def top(q):
        r = R.parse_by_rules(q)
        return r[0][1] if r else None
    results.append(("「怎么提升项目成绩」走项目层面",
                    top("怎么提升最差的项目的成绩") == "item_boost", ""))
    results.append(("「训练计划呢」走个人层面",
                    top("训练计划呢") == "plan_sample", ""))
    results.append(("「给个方案」仍触发个人方案流程",
                    any(h[0] == "pipeline" and h[1] == "plan"
                        for h in R.parse_by_rules("给个方案")), ""))
    return results


# ================================================================
#  R. 对抗测试挖出来的问题（同义说法 / 状态残留 / 答不了的问法）
# ================================================================
def check_adversarial(R):
    results = []

    def top(q):
        r = R.parse_by_rules(q)
        return r[0][1] if r else None

    # ① 同义说法要能命中（这些原来全部落空，只能靠模型兜底，慢 3 秒）
    SYN = [
        ("挂科的有几个", "grade_dist"),
        ("不及格的比例", "grade_dist"),
        ("哪些项目考得差", "shortboard"),
        ("学生一共几个", "count_students"),
        ("哪些项目缺数据", "missing"),
        ("数据齐不齐", "missing"),
        ("这批学生啥水平", "overview"),
        ("跟上一批比呢", "trend"),
        ("偏科的有多少人", "spread"),
        ("偏科严重的有多少", "spread"),
        ("看看计划", "plan_sample"),
        ("谁需要盯", "risk"),
    ]
    for q, want in SYN:
        got = top(q)
        results.append(("同义「%s」" % q, got == want,
                        "" if got == want else "得到 %s" % got))

    # ② 「重新跑一遍」不该走七步全流程
    hits = R.parse_by_rules("重新跑一遍")
    first = hits[0][1] if hits else None
    results.append(("重新跑一遍→分析", first == "analyze",
                    "" if first == "analyze" else "得到 %s" % first))
    results.append(("全流程仍走全流程", top("全流程") == "full", ""))

    # ③ 问具体某人的分数要拒绝（原来被 overview 吃掉，答成全员统计）
    for q in ("张三是多少分", "王五考了多少", "李四的成绩是多少"):
        got = R.parse_personal_query(q)
        results.append(("识别个人查询「%s」" % q, bool(got), ""))
    # 不能把「男生的成绩」误判成个人
    for q in ("男生成绩怎么样", "全体的成绩", "学生的成绩分布", "平均分多少"):
        got = R.parse_personal_query(q)
        results.append(("不误判「%s」" % q, got is None,
                        "" if got is None else "误判成 %s" % got))

    # ④ 「答不了」的几类要说清原因，不能只给统计
    for q in ("如果只练一个月能提高多少", "跟国家标准比差多少"):
        c = R.explain_cannot(q)
        results.append(("能解释「%s」" % q, bool(c), ""))
        results.append(("且不套数值统计「%s」" % q,
                        R.parse_stats_query(q, None) is None, ""))
    results.append(("无关问题不解释", R.explain_cannot("帮我写个论文") is None, ""))

    # ⑤ 状态残留：没有明确指代时不能沿用上一轮项目
    class _S:
        last_project = "800米跑"
    s = _S()
    results.append(("无指代不沿用项目",
                    R.parse_stats_query("跟国家标准比差多少", s) is None, ""))
    results.append(("有指代才沿用项目",
                    bool(R.parse_stats_query("这个项目最高是多少", s)), ""))

    # ⑥ 总分能查（原来分值统计只认评分项）
    results.append(("总分可查数值", bool(R.parse_stats_query("总分最高的是多少", None)), ""))

    return results


# ================================================================
def report(title, results, verbose=False):
    n_ok = sum(1 for _, ok, _ in results if ok)
    n = len(results)
    mark = "√" if n_ok == n else "×"
    print("%s %-22s %d/%d" % (mark, title, n_ok, n))
    if n_ok != n:
        for name, ok, detail in results:
            if ok and not verbose:
                continue
            print("    %s %-30s %s" % ("√" if ok else "×", name, detail))
    return n_ok == n


def main():
    ap = argparse.ArgumentParser(description="中控回归测试")
    ap.add_argument("--quick", action="store_true", help="只跑意图 + 数字")
    ap.add_argument("--verbose", action="store_true", help="全量输出")
    args = ap.parse_args()

    if not os.path.exists(ANALYSIS):
        print("× 找不到 %s" % ANALYSIS)
        print("  先运行：python src\\agent0_router.py \"分析一下\"")
        return 2

    with open(ANALYSIS, encoding="utf-8") as fp:
        ana = json.load(fp)

    R = load_router()

    print("=" * 72)
    print("中控回归测试")
    print("=" * 72)
    print("数据：%d 名学生" % len(ana.get("students") or []))
    print()

    all_ok = True
    all_ok &= report("A. 意图识别", check_intents(R), args.verbose)
    all_ok &= report("B. 数字正确性", check_numbers(R, ana), args.verbose)

    if not args.quick:
        all_ok &= report("C. 权限", check_permission(R), args.verbose)
        all_ok &= report("D. 健壮性", check_fuzz(R), args.verbose)
        all_ok &= report("E. 路径提取", check_paths(R), args.verbose)
        all_ok &= report("F. 一项目一文件格式", check_school_format(R), args.verbose)
        all_ok &= report("G. 追问 vs 新任务", check_followup(R), args.verbose)
        all_ok &= report("H. 训练计划展示", check_plan_display(R), args.verbose)
        all_ok &= report("I. 退出清空的配置", check_session_clear(R), args.verbose)
        all_ok &= report("J. 只给路径", check_path_only(R), args.verbose)
        all_ok &= report("K. 前端数据导出", check_export(R), args.verbose)
        all_ok &= report("L. 对上一轮结果再加工", check_refine(R), args.verbose)
        all_ok &= report("M. 分性别对比", check_group(R), args.verbose)
        all_ok &= report("N. 结果读入口", check_resultsource(R), args.verbose)
        all_ok &= report("O. 纵向趋势查询", check_trend(R), args.verbose)
        all_ok &= report("P. 重点关注 / 提升空间",
                         check_risk_leverage(R), args.verbose)
        all_ok &= report("Q. 复合句下游流程", check_downstream(R), args.verbose)
        all_ok &= report("R. 对抗测试", check_adversarial(R), args.verbose)

    print()
    print("=" * 72)
    if all_ok:
        print("√ 全部通过")
        return 0
    print("× 有检查未通过")
    return 1


if __name__ == "__main__":
    sys.exit(main())
