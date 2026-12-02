# -*- coding: utf-8 -*-
r"""
导出前端数据 · 只给数据，不画图

================================================================
为什么有这个工具
================================================================
分工调整：图表由前端（队友）渲染，我们只提供数据。

原来是 tools/make_charts.py 把数据渲染成 PNG（占 1.5 秒 + 8 张图），
但那些图最终是给公众号/小程序用的 —— 那部分不归我们做。

我们该做的只有一件事：**把算好的数字整理成前端能直接用的结构。**

================================================================
v0.51：加厚
================================================================
前端同学问了一句很关键的话：

    「你的数据分析有没有提供前端简单统计无法完成的能力？
      如果是单纯的普通数据，直接渲染。」

原来的 frontend.json 只有「整体统计 + 项目统计 + 短板排行」，
**确实就是普通数据** —— 前端拿到原始分数自己也能算。这句话质疑能成立。

所以这一版补上**只有做了国标评分和规则引擎才有的东西**：

  ① 国标分数线   —— 这个项目拿 60 分 / 90 分需要什么成绩（查国标附表）
  ② 档位分布     —— 每个项目优秀/良好/及格/不及格各多少人（要先评分才能分档）
  ③ 适用性别     —— 引体向上只有男生、800米跑只有女生，混着画图会错
  ④ 无法评定原因 —— 251 人评不出等级不是体质差，是已测权重不足
  ⑤ 短板分级     —— 重度/中度/轻度（按偏离程度分，不是简单 <60）
  ⑥ 群体基准     —— 同性别同项目的分位数，前端算排名用这个，不出个人名次
  ⑦ 训练方案摘要 —— 规则引擎生成的方案覆盖情况
  ⑧ 数据缺口     —— 哪些项目压根没数据（不是没这项，是有记录没成绩）

================================================================
两个输出
================================================================
  data/export/frontend.json      只含聚合数据（默认，可给任何人）
  data/export/frontend_full.json 含每个学生的分数（需显式 --with-students）

默认不给个人数据 —— 前端如果只是展示"整体情况"，聚合数据就够了。
需要做"学生查自己"时才加 --with-students，且必须配服务端身份过滤。

================================================================
用法
================================================================
  python tools\export_frontend.py                 聚合版
  python tools\export_frontend.py --with-students 附带个人数据
"""

import json
import os
import sys
from collections import Counter, defaultdict

# 依赖装在项目内的 libs/ 目录，不污染系统环境
sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
ANALYSIS = os.path.join(BASE, "data", "analysis", "analysis.json")
PLANS = os.path.join(BASE, "data", "plans", "plans.json")
STANDARDS = os.path.join(BASE, "data", "standards.json")
OUT_DIR = os.path.join(BASE, "data", "export")

GRADE_ORDER = ["优秀", "良好", "及格", "不及格", "无法评定"]

# ★ 五个体质维度 —— 小程序要画雷达图（参考稿里的「身体素质维度」）
#   每个维度由若干单项得分平均而来，权重相同。
#   这是**派生指标**，不做等级判定，只用于展示"哪方面强哪方面弱"。
DIMENSIONS = {
    "速度": ["50米跑"],
    "力量": ["立定跳远", "引体向上", "一分钟仰卧起坐"],
    "耐力": ["800米跑", "1000米跑"],
    "柔韧": ["坐位体前屈"],
    "心肺": ["肺活量"],
}


def dimension_scores(detail):
    """从明细算五个维度分（没测的维度不出现）。"""
    out = {}
    for dim, items in DIMENSIONS.items():
        vals = [detail[p]["score"] for p in items
                if p in detail and detail[p].get("score") is not None]
        if vals:
            out[dim] = round(sum(vals) / len(vals), 1)
    return out
# 单项档位（不含「无法评定」—— 单项只要有成绩就有分）
ITEM_TIERS = ["优秀", "良好", "及格", "不及格"]


# ================================================================
#  国标表读取
# ================================================================
def load_standards():
    if not os.path.exists(STANDARDS):
        return None
    try:
        with open(STANDARDS, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def tier_of_score(score):
    """单项得分 → 档位。"""
    if score is None:
        return None
    if score >= 90:
        return "优秀"
    if score >= 80:
        return "良好"
    if score >= 60:
        return "及格"
    return "不及格"


def standard_line(std, item, gender, grade_group, target_score=60):
    """查国标表：这个项目拿 target_score 分，需要什么成绩。

    ★ 这是前端**做不了**的事：原始数据只有「281 秒」，
      要说清「281 秒=62 分」必须查这张表。
      表按 性别 × 年级组 分，而且方向不同：
        跑步类（lower_is_better）数值越小越好
        力量/跳跃类（higher_is_better）数值越大越好

    返回 (数值, 单位) 或 (None, None)。
    """
    if not std or item not in std:
        return None, None
    conf = std[item]
    key = "male" if gender == "男" else ("female" if gender == "女" else None)
    if not key:
        return None, None
    table = (conf.get(key) or {}).get(grade_group) or {}
    if not table:
        return None, None
    # 直接有这一档就用；否则取最接近的一档
    if str(target_score) in table:
        return table[str(target_score)], conf.get("unit")
    try:
        want = int(target_score)
        best = min(table, key=lambda k: abs(int(k) - want))
        return table[best], conf.get("unit")
    except (ValueError, TypeError):
        return None, None


def item_applies_to(std, item, S):
    """这个项目哪些性别在考。

    ★ 引体向上只有男生、800米跑只有女生。
      前端如果不知道这件事，画「各项目不及格率」时会拿
      女生的人数去对男生的分母，图是错的。
    """
    g = Counter()
    for s in S:
        d = (s.get("明细") or {}).get(item)
        if d and d.get("score") is not None:
            g[s.get("性别")] += 1
    has_m = g.get("男", 0) > 0
    has_f = g.get("女", 0) > 0
    if has_m and has_f:
        return "男女都有"
    if has_m:
        return "只有男生"
    if has_f:
        return "只有女生"
    return "无有效成绩"


def pct(values, p):
    """简单分位数（不需要 numpy）。"""
    if not values:
        return None
    v = sorted(values)
    if len(v) == 1:
        return v[0]
    k = (len(v) - 1) * p / 100.0
    lo, hi = int(k), min(int(k) + 1, len(v) - 1)
    return round(v[lo] + (v[hi] - v[lo]) * (k - lo), 1)


# ================================================================
#  聚合部分
# ================================================================
def build_aggregate(S, ana, std, plans):
    """聚合部分：不涉及任何个人。"""
    n = len(S)
    ids = {s.get("学号") for s in S}
    dates = {s.get("测试日期") for s in S if s.get("测试日期")}
    grades = Counter(s.get("等级") for s in S)
    genders = Counter(s.get("性别") for s in S)

    # ---- 各项目统计 ----
    #
    # seen 记「明细里出现过这个项目」（不管有没有分数），
    # tot  只记「有有效分数」的。
    # 两者一减，就是「有记录但一条成绩都没有」的项目。
    tot, ssum, bad, seen = Counter(), Counter(), Counter(), set()
    tier_dist = defaultdict(Counter)
    score_by_gender = defaultdict(lambda: defaultdict(list))
    for s in S:
        sex = s.get("性别")
        for proj, d in (s.get("明细") or {}).items():
            seen.add(proj)
            sc = d.get("score")
            if sc is None:
                continue
            tot[proj] += 1
            ssum[proj] += float(sc)
            if sc < 60:
                bad[proj] += 1
            t = tier_of_score(sc)
            if t:
                tier_dist[proj][t] += 1
            if sex in ("男", "女"):
                score_by_gender[proj][sex].append(float(sc))

    items = []
    for p in sorted(tot, key=lambda x: -tot[x]):
        base = max(1, tot[p])
        applies = item_applies_to(std, p, S)
        # 国标线：按主要适用性别查（男女都考的项目两个都查）
        lines = {}
        groups = sorted({s.get("年级组") or "g12" for s in S})
        for gg in groups:
            group_lines = {}
            for sex in ("男", "女"):
                for target in (60, 90):
                    v, unit = standard_line(std, p, sex, gg, target)
                    if v is not None:
                        group_lines["%s%d分线" % (sex, target)] = v
                        group_lines["单位"] = unit
            lines[gg] = group_lines
        # 单一年级组保持原有字段，混合年级只提供明确分组的门槛。
        flat_lines = lines.get(groups[0], {}) if len(groups) == 1 else {}
        items.append({
            "名称": p,
            "有效人数": tot[p],
            "平均分": round(ssum[p] / base, 1),
            "不及格人数": bad.get(p, 0),
            "不及格率": round(bad.get(p, 0) * 100.0 / base, 1),
            "及格率": round((base - bad.get(p, 0)) * 100.0 / base, 1),
            "适用性别": applies,
            "缺失人数": (ana.get("project_stats", {})
                         .get(p, {}).get("缺失")),
            "档位分布": {t: tier_dist[p].get(t, 0) for t in ITEM_TIERS},
            "国标线": flat_lines or None,
            "分年级国标线": lines,
        })

    # ★ 「出现在明细里但一条有效成绩都没有」的项目要单独列出来。
    #   典型例子：1000 米跑 —— 1362 个男生都有这条记录，但成绩全是空的。
    #   这种项目画不出图（全是 0），但**不能默默丢掉** ——
    #   前端需要知道「这个项目没有数据」，这正是要展示的信息之一
    #   （男生耐力项缺失，是个真问题，不是没这项）。
    empty_items = sorted(p for p in seen if tot.get(p, 0) == 0)

    # ---- 及格率（按可评定人数算，剔除"无法评定"）----
    rated = [s for s in S if s.get("等级") != "无法评定"]
    passed = sum(1 for s in rated
                 if s.get("等级") in ("优秀", "良好", "及格"))

    # ---- 无法评定：拆开说清楚为什么 ----
    unrated = [s for s in S if s.get("等级") == "无法评定"]
    unrated_by_items = Counter(s.get("已测项目数") for s in unrated)

    # ---- 按学生去重（每人取最新一次记录）----
    # ★ 为什么两个口径都要给
    #   3753 是「记录数」（一人测两次算两条），3555 是「学生人数」。
    #   等级分布按记录算出来是 3753 条，但学生只有 3555 人 ——
    #   前端如果拿这两个数去画饼图，加起来对不上，而且看不出为什么。
    #   所以两个口径都给，并标清楚哪个是哪个。
    latest = {}
    for s in S:
        sid = s.get("学号")
        d = str(s.get("测试日期") or "")
        if sid not in latest or d > str(latest[sid].get("测试日期") or ""):
            latest[sid] = s
    LS = list(latest.values())
    grades_by_student = Counter(x.get("等级") for x in LS)
    genders_by_student = Counter(x.get("性别") for x in LS)

    # ---- 总分分布 ----
    totals = [s.get("总分") for s in S if s.get("总分") is not None]

    return {
        "整体": {
            "学生数": len(ids),
            "记录数": n,
            "体测次数": len(dates) or 1,
            # ★ 统计单位：默认块按「记录」算（一人多次体测算多条）
            "统计单位": "记录（一条 = 一次体测）。学生数已去重，"
                        "一人测两次时 记录数 > 学生数",
            "性别分布": {k: v for k, v in genders.items() if k},
            "等级分布": {g: grades.get(g, 0) for g in GRADE_ORDER},
            # 按学生去重的版本（每人取最新一次）—— 学生数 与 分布 对得上的那份
            "按学生": {
                "学生数": len(LS),
                "性别分布": {k: v for k, v in genders_by_student.items() if k},
                "等级分布": {g: grades_by_student.get(g, 0) for g in GRADE_ORDER},
                "说明": "每人只取最新一次体测，画「当前情况」类图表用这个",
            },
            "可评定人数": len(rated),
            "及格及以上人数": passed,
            "及格率": round(passed * 100.0 / max(1, len(rated)), 1),
            "平均分": round(sum(totals) / max(1, len(totals)), 1) if totals else None,
            "最高分": max(totals) if totals else None,
            "最低分": min(totals) if totals else None,
            # ★ 前端拿到「无法评定 251 人」会以为是体质差，
            #   这里必须说清是「没测全」。
            "无法评定": {
                "人数": len(unrated),
                "原因": "已测项目权重不足 60%，评不出等级",
                "性质": "不是体质问题，是数据不全 —— 应该安排补测",
                "按已测项目数": {"%s项" % (k if k is not None else "?"): v
                              for k, v in sorted(unrated_by_items.items(),
                                                 key=lambda x: (x[0] is None, x[0]))},
            },
        },
        "项目": items,
        # 按不及格率排序的短板清单，前端做"短板排行"直接用这个
        "短板排行": sorted(items, key=lambda x: -x["不及格率"]),
        # 有记录但无成绩的项目（画不出图，但前端应该显示"暂无数据"）
        "无数据项目": empty_items,
        # 原始数据里缺什么（来自分析阶段的 skip_stats）
        "数据缺口": (ana or {}).get("skip_stats"),
        # 同性别同项目的分位数 —— 前端做「同性别排名」用这个，不要出个人名次
        "群体基准": _build_baseline(score_by_gender, tot),
        # 五维度的群体平均 —— 跟个人雷达图对比用
        "群体维度": _build_dimensions(S),
        # 按批次聚合 —— 画「成绩趋势变化」用
        "历年趋势": _build_yearly(S),
        # 短板分级（来自方案文件，没有方案就不给）
        "短板分级": _build_severity(plans),
        # 训练方案覆盖情况
        "训练方案": _build_plan_summary(plans),
    }


def _build_dimensions(S):
    """五维度的群体平均分（分性别 + 全体）。

    ★ 小程序画雷达图时，个人曲线要和群体平均对比
      （参考稿里就是「我的分数 / 同龄中位数」两条线）。
    """
    from collections import defaultdict
    acc = defaultdict(lambda: defaultdict(list))
    for s in S:
        d = dimension_scores(s.get("明细") or {})
        sex = s.get("性别")
        for dim, v in d.items():
            acc[sex][dim].append(v)
            acc["全体"][dim].append(v)
    out = {"说明": "五个维度的群体平均分，跟个人雷达图对比用"}
    for sex in ("男", "女", "全体"):
        if sex not in acc:
            continue
        out[sex] = {}
        for dim in DIMENSIONS:
            vals = acc[sex].get(dim) or []
            if vals:
                out[sex][dim] = round(sum(vals) / len(vals), 1)
    return out


def _build_yearly(S):
    """按测试日期聚合，用于画成绩趋势。

    ★ 只有一批数据时这个数组只有一条 —— 前端要处理这种退化情况
      （别画成一条孤零零的柱子）。
    """
    from collections import defaultdict
    by_date = defaultdict(list)
    for s in S:
        d = str(s.get("测试日期") or "")[:10]
        if d:
            by_date[d].append(s)
    rows = []
    for d in sorted(by_date):
        grp = by_date[d]
        rated = [x for x in grp if x.get("等级") != "无法评定"]
        passed = sum(1 for x in rated
                     if x.get("等级") in ("优秀", "良好", "及格"))
        tots = [x.get("总分") for x in grp if x.get("总分") is not None]
        grades = Counter(x.get("等级") for x in grp)
        rows.append({
            "测试日期": d,
            "人数": len(grp),
            "可评定人数": len(rated),
            "及格率": round(passed * 100.0 / max(1, len(rated)), 1),
            "平均分": round(sum(tots) / max(1, len(tots)), 1) if tots else None,
            "等级分布": {g: grades.get(g, 0) for g in GRADE_ORDER},
        })
    return {"说明": "按测试日期聚合；只有一批时只有一条", "批次": rows}


def _build_baseline(score_by_gender, tot):
    """同性别同项目的分位数。

    ★ 为什么给分位数而不是榜单
      前端同学表格里写「同年级或同性别群体排名 / 需要群体统计数据」，
      但「排名」有两种做法：
        ① 出个人名次榜 —— 涉及个人信息，而且会变成攀比素材
        ② 出分位数 —— 前端拿学生自己的分数去比，就知道自己在前多少
      给 ② 既能做"超过多少人"的展示，又不泄露别人。
    """
    out = {"说明": "同性别同项目的分数分位数。前端拿学生本人分数比对，"
                  "算出「超过多少人」，不要展示他人名次。",
           "分位数": ["P25", "P50", "P75", "P90"]}
    for sex in ("男", "女"):
        rows = {}
        for proj, by_sex in score_by_gender.items():
            vals = by_sex.get(sex) or []
            if len(vals) < 20:
                continue
            rows[proj] = {
                "有效人数": len(vals),
                "P25": pct(vals, 25), "P50": pct(vals, 50),
                "P75": pct(vals, 75), "P90": pct(vals, 90),
            }
        if rows:
            out[sex] = rows
    # ★ 样本不足时明确说"样本不足"，不要返回空对象让前端画个空白卡片。
    #   实测踩过：10 个学生的测试库，所有项目都不到 20 人，整块图是空的。
    if not any(k in out for k in ("男", "女")):
        out["说明"] = ("本批样本太少（每个性别每个项目至少 20 人才给分位数），"
                    "不做群体基准。换全量批次再试。")
    return out


def _build_severity(plans):
    """短板分级。

    ★ 两个概念必须分开，混在一起会误导：

        短板   —— 低于及格线的项目，是真问题
        待提升 —— 已经及格、但离优秀还远，属于"还能更好"

      第一版把两者都算成"短板"，结果「有短板的学生数」变成 3723 人（99%），
      「轻度」占 70% —— 看起来像"全校都不行"，其实是把"还能提升"也算进去了。

    分级的依据是得分偏离及格线的程度，前端做不了（要先评分再分级）。
    """
    if not plans:
        return None
    rows = plans.get("plans") or []
    if not rows:
        return None

    short_c, weak_c = Counter(), Counter()
    n_short, n_weak = 0, 0
    for p in rows:
        shorts = p.get("短板清单") or []
        weaks = p.get("待提升项") or []
        if shorts:
            n_short += 1
        if weaks:
            n_weak += 1
        for x in shorts:
            if x.get("严重程度"):
                short_c[x["严重程度"]] += 1
        for x in weaks:
            if x.get("严重程度"):
                weak_c[x["严重程度"]] += 1

    st = sum(short_c.values())
    wt = sum(weak_c.values())
    return {
        "短板": {
            "定义": "单项得分低于 60（不及格），是真问题",
            "有短板的学生数": n_short,
            "次数分布": {k: {"次数": short_c.get(k, 0),
                            "占短板总数": round(short_c.get(k, 0) * 100.0
                                            / max(1, st), 1)}
                     for k in ("重度", "中度")},
        },
        "待提升": {
            "定义": "已经及格（≥60），但还有明显提升空间",
            "有待提升项的学生数": n_weak,
            "次数分布": {k: {"次数": weak_c.get(k, 0),
                            "占待提升总数": round(weak_c.get(k, 0) * 100.0
                                             / max(1, wt), 1)}
                     for k in ("轻度",) if weak_c.get(k, 0)},
        },
        "说明": "「短板」和「待提升」不是一回事，画图时请分开，"
                "否则会显示成「全校都不行」",
    }


def _build_plan_summary(plans):
    """训练方案的覆盖情况（不导出每个人的方案，太大）。"""
    if not plans:
        return None
    rows = plans.get("plans") or []
    if not rows:
        return None
    focus = Counter()
    minutes = []
    for p in rows:
        for item in (p.get("重点提升") or []):
            focus[item] += 1
        for w in (p.get("四周计划") or []):
            for d in (w.get("安排") or []):
                m = d.get("预计耗时分钟")
                if m:
                    minutes.append(m)
    return {
        "覆盖人数": len(rows),
        "重点提升项目分布": dict(focus.most_common()),
        "单次训练时长分钟_中位数": (sorted(minutes)[len(minutes) // 2]
                                  if minutes else None),
        "生成方式": "规则引擎（动作库 × 项目 × 严重程度），不是大模型生成",
        "说明": "每个人的完整四周方案太大不导出；需要单个学生的方案请走接口",
    }


# ================================================================
#  个人部分
# ================================================================
def build_students(S, plans):
    """个人部分：只在显式要求时才导出。

    注意：学号是 HMAC 哈希（不可逆），姓名已脱敏成「某某**」形式。
    但每个学生的各项分数仍然属于个人信息 —— 给前端时必须配服务端身份过滤，
    不能做成"输入学号就能查任何人"。
    """
    # 把方案按 (学号, 测试日期) 建索引，补上严重程度
    plan_map = {}
    for p in ((plans or {}).get("plans") or []):
        plan_map[(p.get("学号"), p.get("测试日期"))] = p

    out = []
    for s in S:
        detail = {}
        tiers = {}
        for proj, d in (s.get("明细") or {}).items():
            sc = d.get("score")
            detail[proj] = {"成绩": d.get("value"), "得分": sc,
                            "权重": d.get("weight"), "备注": d.get("note")}
            t = tier_of_score(sc)
            if t:
                tiers[proj] = t

        p = plan_map.get((s.get("学号"), s.get("测试日期"))) or {}
        row = {
            "学号": s.get("学号"),
            "姓名": s.get("姓名"),
            "性别": s.get("性别"),
            "测试日期": s.get("测试日期"),
            "总分": s.get("总分"),
            "等级": s.get("等级"),
            "已测项目数": s.get("已测项目数"),
            "已测权重": s.get("已测权重"),
            "无法评定原因": s.get("无法评定原因"),
            "各项目": detail,
            # ★ 五维得分（雷达图用）
            #   注意：这里要传 analysis 的「明细」（键叫 score），
            #   不是上面拼出来的 detail（键叫「得分」）——
            #   传错了会得到空维度。
            "维度": dimension_scores(s.get("明细") or {}),
            # ★ 单项达标分析：每项落在哪个档
            "单项档位": tiers,
            # 短板（带严重程度）
            # ★ 严重程度只在**方案文件**里（plans.json 的短板清单），
            #   analysis 的短板只有「项目/成绩/得分/差距」。
            #   从 analysis 取会是 null —— 实测就是这样。
            "短板": _short_items(s, p),
        }
        if p:
            row["待提升"] = [{"项目": x.get("项目"), "得分": x.get("得分"),
                              "严重程度": x.get("严重程度")}
                             for x in (p.get("待提升项") or [])]
            row["重点提升"] = p.get("重点提升") or []
        out.append(row)
    return out


def _short_items(s, plan):
    """合并「分析结果里的短板」和「方案里的严重程度」。

    分析结果：{项目, 成绩, 得分, 差距}
    方案文件：{项目, 成绩, 得分, 严重程度, 群体平均分}

    ★ 为什么必须两个文件拼
      analysis.json 的短板**没有严重程度**字段（只有差距描述），
      严重程度是 agent3 生成方案时按规则判的，只存在 plans.json 里。
      只从 analysis 取会是 null —— 实测就是这样。
    """
    plan_shorts = (plan or {}).get("短板清单") or []
    sev = {x.get("项目"): x.get("严重程度") for x in plan_shorts if x.get("项目")}
    avg = {x.get("项目"): x.get("群体平均分") for x in plan_shorts if x.get("项目")}
    out = []
    for x in (s.get("短板") or []):
        item = x.get("项目")
        out.append({
            "项目": item,
            "成绩": x.get("成绩"),
            "得分": x.get("得分"),
            "严重程度": sev.get(item),
            "群体平均分": avg.get(item),
        })
    return out


# ================================================================
#  分析型数据块（给仪表盘用）
# ================================================================
def build_insights(ana, trend, plans):
    """关注分层 / 提升空间 / 批次趋势。

    ★ 直接调 answer.build_facts，不在这里重算 ——
      前端展示和自然语言问答必须用同一份数字，
      各算一遍迟早对不上（这个坑在 v0.43 的 PG 缓存上踩过）。

    ★ 个人名单要剔掉
      risk facts 里有「重点跟进名单」，那是给问答用的（老师点名谈话）。
      导出给前端 / 展示页的是**聚合数据**，不能带姓名。
    """
    import answer
    out = {}
    for key, label in (("risk", "重点关注"), ("leverage", "提升空间")):
        try:
            f = answer.build_facts(key, ana, trend, None, plans)
        except Exception as e:
            out[label + "_错误"] = "%s: %s" % (type(e).__name__, e)
            continue
        if not f:
            continue
        # 剔掉个人信息
        f = {k: v for k, v in f.items() if "名单" not in k}
        out[label] = f

    try:
        t = answer.build_facts("trend", ana, trend, None, plans)
        if t:
            t.pop("按项目", None)   # 明细太长，仪表盘用不上
            out["批次趋势"] = t
    except Exception as e:
        out["批次趋势_错误"] = "%s: %s" % (type(e).__name__, e)
    return out


# ================================================================
def main():
    ap_argv = sys.argv[1:]
    with_students = "--with-students" in ap_argv

    # ★ 不要用 os.path.exists(ANALYSIS) 判断 ——
    #   SINK=pg 时分析结果只进了数据库，本地没有文件，
    #   这里会误报"找不到"，让整条流水线在最后一步断掉。
    #   统一走 datasource.load_result，本地/数据库都能读。
    import datasource
    ana = datasource.load_result("analysis")
    if not ana:
        print("× 找不到分析结果（本地 analysis.json 或数据库 fitness_export 都没有）")
        print("  先运行：python src\\agent0_router.py \"分析一下\"")
        return 2
    S = ana.get("students") or []
    if not S:
        print("× 分析结果里没有学生记录")
        return 2

    std = load_standards()
    plans = datasource.load_result("plans")

    meta = {
        "说明": "本文件由 tools/export_frontend.py 导出，供前端渲染图表使用。",
        "标准": (std or {}).get("_source")
                or "《国家学生体质健康标准（2014年修订）》",
        "年级组": sorted({s.get("年级组") or "g12" for s in S}),
        "评分口径": {
            "单项满分": 100,
            "及格线": 60,
            "等级划分": "优秀≥90 / 良好80-89.9 / 及格60-79.9 / 不及格<60",
            "无法评定": "已测项目权重不足 60% 时不出等级",
            "权重": (std or {}).get("weights"),
        },
        # ★ 口径说明：前端画图前必须知道的几件事，
        #   不知道就会把图做错，而且看不出错。
        "口径说明": {
            "及格率分母": "用「可评定人数」，不含无法评定的那部分",
            "为什么不是全体": "无法评定的人没有总分，放进分母会把及格率算低",
            "男女项目差异": "引体向上只有男生考、800米跑只有女生考；"
                          "混着画横向对比图是错的，请参考每个项目的「适用性别」",
            "单项分数怎么来的": "原始成绩按国标附表查表转成 0-100 分，"
                          "不是线性换算，所以不能用原始成绩直接比",
            "体测间隔": "同一学生的多次记录间隔可能在几天内，"
                      "「进步幅度」类图表需自行标注仅供参考",
        },
        "数据来源": ("聚合数据：不含任何学生个人信息"
                     if not with_students
                     else "含个人数据：需服务端按登录身份过滤后才能返回给前端"),
    }

    data = {"meta": meta}
    data.update(build_aggregate(S, ana, std, plans))
    data.update(build_insights(ana, datasource.load_result("trend"), plans))

    # ★ 通过适配器输出。
    #   本地跑写 JSON 文件；以后服务器上把 FITNESS_SINK 设成 pg 就写数据库，
    #   这里一行都不用改。
    sink = datasource.make_sink(out_dir=OUT_DIR)

    # ① 聚合版（默认，可公开）
    agg_path = sink.write(data, "frontend")
    print("√ %s" % agg_path)
    print("   %d 名学生 · %d 个项目 · 只含聚合数据"
          % (data["整体"]["学生数"], len(data["项目"])))
    print("   新增：国标分数线 / 档位分布 / 适用性别 / 无法评定原因")
    print("         短板分级 / 群体基准 / 训练方案摘要 / 数据缺口")

    # ② 含个人版（显式要求才出）
    if with_students:
        full = dict(data)
        full["meta"] = dict(data["meta"])
        full["meta"]["说明"] = ("本文件含每个学生的成绩，属于个人信息。"
                                "前端必须是「学生查自己」，由服务端按登录身份过滤，"
                                "不能做成输入学号就能查任何人。")
        full["学生"] = build_students(S, plans)
        full_path = sink.write(full, "frontend_full")
        print("√ %s" % full_path)
        print("   %d 条个人记录 —— 注意：这属于个人信息，别直接放公网"
              % len(full["学生"]))

    # 体积对比
    print()
    for name in ("frontend.json", "frontend_full.json"):
        p = os.path.join(OUT_DIR, name)
        if os.path.exists(p):
            print("   %-22s %8.1f KB" % (name, os.path.getsize(p) / 1024.0))
    return 0


if __name__ == "__main__":
    sys.exit(main())
