# -*- coding: utf-8 -*-
"""LLM 回答层：**代码算数，模型说话**。

================================================================
为什么需要这一层
================================================================
改造前的架构：

    用户话 → 规则/模型挑一个意图编号 → if-else 渲染固定文本 → 打印

实测 15 次提问，15 次都是模板在说话，模型只贡献了一个编号。
用户的原话：「一点都不像一个智能体」。

改造后：

    用户话 → 代码把相关数据算好 → 模型看着数据写回答 → 校验 → 打印

================================================================
三条硬规矩
================================================================
① **模型不许算数**
   它的输出里出现的每个数字，都必须在 facts 里出现过。
   越界就整段作废，回落到模板。
   这是这个项目唯一的护城河 —— 老师敢用，是因为数字可信。

② **模型可以做的事**
   挑重点、给因果、分场景、提建议、说"数据不够回答不了"。
   这些才是模板做不了的。

③ **答不好要能退回**
   模型超时/报错/数字越界/输出空 → 返回 None，
   调用方用原来的模板兜底。**永远不能因为模型坏了就没答案。**

================================================================
为什么不让模型直接看原始数据
================================================================
analysis.json 有 5 MB。全塞进去：
  · token 爆掉
  · 模型抓不住重点，反而爱编
所以每种查询只给一个**紧凑切片**（几百字到几 KB）。
"""

import json
import os
import re

# 走模型的查询类型。
# 纯数字类的（多少人不及格、等级分布、缺测统计）**故意不走模型** ——
# 模板更快更准，模型只会把明确的数字说得更啰嗦。
LLM_KEYS = ("overview", "shortboard", "trend", "risk",
            "leverage", "strength", "plan_sample", "corr",
            "spread", "item_boost")


# ================================================================
#  一、按查询类型拼「数据切片」
# ================================================================
def _grade_dist(students):
    from collections import Counter
    return dict(Counter(s.get("等级") for s in students))


def _item_stats(students):
    """各项目的有效人数 / 不及格人数 / 不及格率，按不及格率降序。"""
    cnt, tot = {}, {}
    for s in students:
        for p, d in (s.get("明细") or {}).items():
            sc = d.get("score")
            if sc is None:
                continue
            tot[p] = tot.get(p, 0) + 1
            if sc < 60:
                cnt[p] = cnt.get(p, 0) + 1
    rows = []
    for p in tot:
        n, t = cnt.get(p, 0), tot[p]
        rows.append({"项目": p, "有效人数": t, "不及格人数": n,
                     "不及格率": round(n * 100.0 / max(1, t), 1)})
    rows.sort(key=lambda x: -x["不及格率"])
    return rows


def _short_count(s):
    return len(s.get("短板") or [])


def _filter(students, filters):
    f = filters or {}
    out = students
    if f.get("gender"):
        sub = [s for s in out if s.get("性别") == f["gender"]]
        if sub:
            out = sub
    return out


def _item_boost_facts(students, plans=None):
    """项目层面的提升建议。

    ★ 这一层和另外两种要严格分开，用户明确抱怨过粒度错配：

        问「怎么提升最差的项目的成绩」  → 项目层面（这个项目整体怎么练）
        问「训练计划呢」              → 个人层面（某个学生练什么）

      原来「怎么提升」被当成 plan 流程的关键词，直接给了一个学生的四周计划 ——
      老师问的是「立定跳远这个项目怎么提高」，答的却是「某某**同学第 1 天做什么」。
      粒度完全不对。

    数据来源：
      · 群体成绩 → 这个项目差在哪、多少人要补
      · 动作库   → 这个项目有哪些通用练法（不分人）
    """
    items = _item_stats(students)
    if not items:
        return None
    worst = items[0]

    # 分性别的最差项目（男女生考的项目不同，同一个"最差"结论不一样）
    by_gender = {}
    for g, label in (("男", "男生"), ("女", "女生")):
        sub = [s for s in students if s.get("性别") == g]
        gi = _item_stats(sub)
        if gi:
            by_gender[label] = {"样本数": len(sub), "最差": gi[0],
                              "次差": gi[1] if len(gi) > 1 else None}

    # 这个项目在动作库里的通用练法
    lib = (plans or {}).get("动作库") or {}
    prog = {}
    tips = ""
    for cand in (worst["项目"],
                 (by_gender.get("男生") or {}).get("最差", {}).get("项目"),
                 (by_gender.get("女生") or {}).get("最差", {}).get("项目")):
        if cand and cand in lib:
            conf = lib[cand]
            prog[cand] = {sev: (conf.get(sev) or [])
                          for sev in ("重度", "中度", "轻度")}
            if conf.get("要点"):
                prog[cand + "_要点"] = conf["要点"]
            if conf.get("方向"):
                prog[cand + "_方向"] = conf["方向"]

    # ★ 故意**不给「全体最差」这个字段**。
    #   因为男女生考的项目不同：800 米只有女生考、引体向上只有男生考。
    #   「全体最差 800 米跑」的有效人数是 1985，正好等于女生人数 ——
    #   也就是说这个「全体」结论其实完全是女生的数据。
    #   给了它，模型就会只说「最差是 800 米跑」，老师按这个去练男生就练错了
    #   （男生最差其实是立定跳远）。
    # 字段名做成"必须覆盖的清单"的口气 —— 只是叫「分性别」，模型常常只说一半。
    must = []
    for label in ("男生", "女生"):
        if label in by_gender:
            x = by_gender[label]["最差"]
            must.append({
                "性别": label,
                "最差项目": x["项目"],
                "不及格率": x["不及格率"],
                "不及格人数": x["不及格人数"],
                "有效人数": x["有效人数"],
            })

    return {
        "必须逐个覆盖（每个性别一段，一个都不能漏）": must,
        "分性别明细": by_gender,
        "这些项目在动作库里的通用练法": prog,
        "说明": [
            "男女生考试项目不同：引体向上只有男生、800米跑只有女生，"
            "所以不能给「全体最差」这种结论",
            "这是**项目层面**的建议（这个项目整体怎么练），不是某个学生的方案",
            "想看某个具体孩子的计划，说「训练计划呢」",
            "动作库里的组数是单次训练量，实际排课要按周分摊",
        ],
    }


def _spread_facts(students):
    """偏科识别。

    ★ 定义改过三次，前两次都不对：
      ① 极差（最高分-最低分）：58% 的学生都"严重偏科" ——
         因为得分是 10/20/…/100 的档位，极差天然大，没有区分度。
      ② 标准差：同样偏。
      ③ 现在用「有好有差」：至少一项 ≥80 且 至少一项 <60。
         但还是 46%，因为 6~7 项里撞上这种组合太容易。

      **真正可干预的是「整体及格、却被单项拖住」那批**：
      总分够，等级是及格/良好，但某一项不及格。
      这批人只要补一项就能上一个台阶，是性价比最高的人群。
      所以答案重点放在这里。

    另外排除 BMI：它的评分区间很宽，几乎所有正常体型都能拿高分，
    算进「强项」里会让每个人都显得"有强项"。
    """
    SKIP = {"BMI"}
    N = len(students)

    buckets = {"拖累型": [], "全弱型": [], "整体不及格": [],
               "无不及格项": [], "项数不足": []}
    for s in students:
        sc = [(p, d["score"]) for p, d in (s.get("明细") or {}).items()
              if isinstance(d, dict) and d.get("score") is not None
              and p not in SKIP]
        if len(sc) < 4:
            buckets["项数不足"].append((s, [], []))
            continue
        good = [p for p, v in sc if v >= 80]
        bad = [p for p, v in sc if v < 60]
        grade = s.get("等级")
        if grade in ("及格", "良好", "优秀") and bad:
            buckets["拖累型"].append((s, good, bad))
        elif grade == "不及格" and bad and not good:
            buckets["全弱型"].append((s, good, bad))
        elif grade == "不及格":
            buckets["整体不及格"].append((s, good, bad))
        elif not bad:
            buckets["无不及格项"].append((s, good, bad))
        else:
            buckets["项数不足"].append((s, good, bad))

    from collections import Counter
    drag = buckets["拖累型"]
    c = Counter()
    for s, g, b in drag:
        for p in b:
            c[p] += 1

    def pct(n):
        return round(n * 100.0 / max(1, N), 1)

    sample = [{"姓名": s.get("姓名"), "性别": s.get("性别"),
               "等级": s.get("等级"), "总分": s.get("总分"),
               "短板项目": b}
              for s, g, b in sorted(drag, key=lambda x: -(x[0].get("总分") or 0))[:6]]

    return {
        "总人数": N,
        "分类": {
            "整体及格但有单项不及格（被单项拖累）": {"人数": len(drag), "占比": pct(len(drag))},
            "整体不及格": {"人数": len(buckets["整体不及格"]),
                        "占比": pct(len(buckets["整体不及格"]))},
            "全弱（无强项且有不及格）": {"人数": len(buckets["全弱型"]),
                                   "占比": pct(len(buckets["全弱型"]))},
            "无不及格项": {"人数": len(buckets["无不及格项"]),
                        "占比": pct(len(buckets["无不及格项"]))},
            "可评项目不足 4 项": {"人数": len(buckets["项数不足"]),
                              "占比": pct(len(buckets["项数不足"]))},
        },
        "被拖累群体的短板集中情况": [{"项目": p, "人数": n, "占该批比例": pct2}
                              for p, n in c.most_common(5)
                              for pct2 in [round(n * 100.0 / max(1, len(drag)), 1)]],
        "被拖累群体样例_按总分从高到低": sample,
        "口径说明": [
            "「强项」= 单项得分 ≥80（良好以上），「短板」= 单项得分 <60",
            "BMI 已排除：评分区间宽，几乎所有正常体型都能拿高分，算进来会失真",
            "只统计可评项目 ≥4 项的学生",
        ],
    }


def _corr_of(students, min_abs_r=0.2, min_n=100):
    """算项目间相关系数。

    ★ 用「得分」不用「实测成绩」：
      跑步类成绩是越小越好，握力是越大越好，
      混着算相关系数符号会翻来覆去没法定方向。
      得分统一是「越高越好」，正相关就是「两项都强」，好解释。
    """
    try:
        import pandas as pd
    except Exception:
        return None, None

    rows = []
    for s in students:
        r = {}
        for p, d in (s.get("明细") or {}).items():
            if isinstance(d, dict) and d.get("score") is not None:
                r[p] = d["score"]
        if r:
            rows.append(r)
    if len(rows) < 50:
        return None, None

    df = pd.DataFrame(rows)
    items = list(df.columns)
    if len(items) < 2:
        return None, None
    c = df.corr(method="pearson")

    pairs = []
    for i, a in enumerate(items):
        for b in items[i + 1:]:
            v = c.loc[a, b]
            n = int(df[[a, b]].dropna().shape[0])
            if pd.notna(v) and abs(v) >= min_abs_r and n >= min_n:
                pairs.append({"项目A": a, "项目B": b,
                              "相关系数": round(float(v), 2),
                              "配对样本数": n,
                              "强度": "强" if abs(v) >= 0.5 else
                                      ("中" if abs(v) >= 0.35 else "弱")})
    pairs.sort(key=lambda x: -abs(x["相关系数"]))
    return pairs, len(rows)


def _corr_facts(students):
    pairs, n = _corr_of(students)
    if pairs is None:
        return None

    # ★ 这两组相关其实是**同性别内部**的：
    #   800米跑只有女生考、引体向上只有男生考。
    #   不分性别地混在一起算，会让人以为「男生跑得快耐力就好」——
    #   而男生根本不测 800 米。
    by_gender = {}
    for g, label in (("男", "男生"), ("女", "女生")):
        sub = [s for s in students if s.get("性别") == g]
        gp, gn = _corr_of(sub)
        if gp:
            by_gender[label] = {"样本数": gn, "相关项目对": gp[:3]}

    # ★ 哪些项目只有某一个性别考 —— 这决定了「相关性在谁身上成立」。
    #   实测踩过：模型看到「50米跑↔800米跑 r=0.44」就说
    #   「这两个组合在男女生中均有体现」，但男生根本不测 800 米。
    have = {}
    for g in ("男", "女"):
        sub = [s for s in students if s.get("性别") == g]
        st = set()
        for s in sub:
            for p, d in (s.get("明细") or {}).items():
                if isinstance(d, dict) and d.get("score") is not None:
                    st.add(p)
        have[g] = st
    only = {
        "只有男生考的项目": sorted(have["男"] - have["女"]),
        "只有女生考的项目": sorted(have["女"] - have["男"]),
        "男女都考的项目": sorted(have["男"] & have["女"]),
    }

    return {
        "样本学生数": n,
        "相关系数阈值": "只列 |r| ≥ 0.2 且配对样本 ≥ 100 的",
        "项目对": pairs[:8],
        "分性别": by_gender,
        "性别项目差异": only,
        "重要说明": [
            "用的是各项「得分」不是原始成绩，所以正相关 = 两项都强",
            "相关不等于因果 —— 两项同时好，可能是同一个基础能力（力量/心肺）在起作用",
            "男女生考的项目不同：引体向上只有男生、800米跑只有女生，"
            "所以涉及这两个项目的相关性只在该性别内部成立，不能说『男女生都有』",
        ],
    }


def _plan_facts(plans, filters):
    """训练计划的数据切片。

    ★ 为什么不能把「四周计划」整段丢给模型
      一个学生光第一周就有 4 天安排，四周合计十几条，
      加上动作库文本，一次几 KB。模型拿到会干两件事：
        ① 原样复述 —— 那就跟模板一样了
        ② 抓不住重点，开始编
      所以只给：短板（为什么练这个）+ 四周框架（节奏）+ 动作要点（怎么练），
      具体的组数次数让它自己概括，不要逐条列。
    """
    if not plans:
        return None
    plist = plans.get("plans") or []
    lib = plans.get("动作库") or {}
    if not plist:
        return None

    cand = plist
    f = filters or {}
    if f.get("gender"):
        sub = [x for x in cand if x.get("性别") == f["gender"]]
        if sub:
            cand = sub
    if f.get("grade"):
        sub = [x for x in cand if x.get("等级") == f["grade"]]
        if sub:
            cand = sub
    # 优先挑「有短板」的，否则挑第一个
    rich = [x for x in cand if x.get("短板清单")]
    p = (rich or cand)[0]

    # ★ 字段名必须能一眼分清「实测成绩」和「体测得分」。
    #   实测：叫「得分」+「本人成绩」时，模型把 800 米跑的
    #   360（秒）当成得分说成「得分只有 360 分」—— 实际得分是 10。
    shorts = [{"项目": x.get("项目"),
               "体测得分_满分100": x.get("得分"),
               "严重程度": x.get("严重程度"),
               "群体平均得分": x.get("群体平均分")}
              for x in (p.get("短板清单") or [])]
    weaks = [{"项目": x.get("项目"),
              "体测得分_满分100": x.get("得分"),
              "严重程度": x.get("严重程度")}
             for x in (p.get("待提升项") or [])]

    # 四周框架（只要节奏，不要每天明细）
    weeks = []
    for w in (p.get("四周计划") or []):
        weeks.append({
            "第几周": w.get("第几周"),
            "阶段": w.get("阶段"),
            "组数增量": w.get("组数增量"),
            "本周要点": w.get("本周要点"),
        })

    # ★ 必须把**具体动作**带上。
    #   原来只给了「第几天 · 项目 · 几分钟」，没给动作文本，
    #   模型只能说出「要练 800 米跑的耐力」这种空话 ——
    #   用户反馈「具体计划呢？我就看到一个仰卧起坐」。
    def acts_of(item, sev):
        return list(((lib.get(item) or {}).get(sev) or []))

    first = []
    for w in (p.get("四周计划") or [])[:1]:
        for d in (w.get("安排") or []):
            first.append({"第几天": d.get("日"), "项目": d.get("项目"),
                          "严重程度": d.get("严重程度"),
                          "预计分钟": d.get("预计耗时分钟"),
                          "动作": acts_of(d.get("项目"), d.get("严重程度"))})

    # 各短板项目的完整动作清单（模型从这里挑，不许自己编动作）
    lib_for_student = {}
    for x in (p.get("短板清单") or []) + (p.get("待提升项") or []):
        it, sev = x.get("项目"), x.get("严重程度")
        if it and sev and acts_of(it, sev):
            lib_for_student.setdefault(it, {})[sev] = acts_of(it, sev)

    # 动作要点（每个短板项目一句）
    tips = {}
    for x in (p.get("短板清单") or []) + (p.get("待提升项") or []):
        it = x.get("项目")
        if it and it in lib and lib[it].get("要点"):
            tips[it] = lib[it]["要点"]

    return {
        "学生": {
            "姓名": p.get("姓名"), "性别": p.get("性别"),
            "等级": p.get("等级"), "总分": p.get("总分"),
            "已测项目数": p.get("已测项目数"),
        },
        "最需要补的（不及格）": shorts,
        "还可以提升的": weaks,
        "四周节奏": weeks,
        "第一周实际安排": first,
        "补短板可用的动作（只能从这里挑，不许自创）": lib_for_student,
        "动作要点": tips,
        "可选学生总数": len(plist),
    }


def build_facts(key, analysis, trend=None, filters=None, plans=None):
    """按查询类型取「回答这个问题需要的数据」。

    返回 dict；取不到返回 None。
    """
    # 训练计划只依赖 plans.json，不依赖 analysis
    if key == "plan_sample":
        return _plan_facts(plans, filters)

    if not analysis:
        return None
    students = analysis.get("students") or []
    if not students:
        return None
    students = _filter(students, filters)
    N = len(students)
    if not N:
        return None

    if key == "overview":
        scores = [s.get("总分") for s in students if s.get("总分") is not None]
        scores_sorted = sorted(scores)
        dist = _grade_dist(students)
        passed = sum(v for k, v in dist.items() if k in ("及格", "良好", "优秀"))
        evaluable = N - (dist.get("无法评定") or 0)
        items = _item_stats(students)
        facts = {
            "人数": N,
            "等级分布": dist,
            "及格及以上人数": passed,
            "可评定人数": evaluable,
            "及格率_按可评定口径": round(passed * 100.0 / max(1, evaluable), 1),
            "无法评定人数": dist.get("无法评定") or 0,
            # ★ 把占比直接算好给模型 —— 否则它会自己推，推出「一半」这种错
            "不及格人数": dist.get("不及格") or 0,
            "不及格占全体比例": round((dist.get("不及格") or 0) * 100.0 / N, 1),
            "无法评定占全体比例": round((dist.get("无法评定") or 0) * 100.0 / N, 1),
            "平均分": round(sum(scores) / max(1, len(scores)), 1) if scores else None,
            "最高分": scores_sorted[-1] if scores_sorted else None,
            "最低分": scores_sorted[0] if scores_sorted else None,
            "中位数": scores_sorted[len(scores_sorted) // 2] if scores_sorted else None,
            "项目排行_按不及格率降序": items[:4],
        }
        if items:
            facts["最弱项目"] = items[0]
            facts["最弱项目说明"] = "BMI 之类评分区间很宽的项目，不及格率低不代表一定好"
        return facts

    if key == "shortboard":
        # ★ 用户明确要求：这个要**男女分开**回答。
        #   合在一起算会误导 —— 男生最弱是立定跳远，女生最弱是 800米跑，
        #   混一起说「800米跑最弱」对男生根本不成立。
        out = {"全体": _item_stats(students)[:6]}
        for g, label in (("男", "男生"), ("女", "女生")):
            sub = [s for s in students if s.get("性别") == g]
            if sub:
                out[label] = _item_stats(sub)[:5]
                out[label + "人数"] = len(sub)
        out["说明"] = "不及格率 = 该项目不及格人数 / 该项目有成绩的人数（分母各项目不同）"
        # ★ 老师明确要求过：这个必须男女分开说。
        #   男生最弱是立定跳远，女生最弱是 800 米跑 ——
        #   混在一起说「800 米跑最弱」对男生根本不成立。
        if "男生" in out and "女生" in out:
            out["必须分开说"] = ("男女最弱项目不同，回答时必须分别说男生和女生，"
                             "不能只报全体最弱的那一项")
        return out

    if key == "corr":
        return _corr_facts(students)

    if key == "spread":
        return _spread_facts(students)

    if key == "item_boost":
        return _item_boost_facts(students, plans)

    if key == "strength":
        items = _item_stats(students)
        cand = [x for x in items if x["项目"] != "BMI"]  # BMI 区间宽，不算"最强"
        return {"项目排行_按不及格率降序": items[:6],
                "注意": "BMI 评分区间宽，不及格率低不代表体型一定好",
                "真正的强项候选": cand[-3:] if cand else []}

    if key == "trend":
        if not trend:
            return None
        details = trend.get("details") or []
        meta = trend.get("meta") or {}
        if not details:
            return {"结论": "没有任何学生有两次以上体测记录"}
        from collections import Counter
        gaps = sorted(x.get("间隔天数") or 0 for x in details)
        dist = Counter(x.get("趋势") for x in details)
        by_proj = {}
        for x in details:
            by_proj.setdefault(x.get("项目") or "?", []).append(x.get("趋势"))
        proj_rows = []
        for p, ts in by_proj.items():
            c = Counter(ts)
            proj_rows.append({"项目": p, "组数": len(ts),
                              "进步": c.get("进步", 0),
                              "退步": c.get("退步", 0),
                              "持平": c.get("持平", 0)})
        proj_rows.sort(key=lambda x: -x["组数"])
        return {
            "配对组数": len(details),
            "涉及学生数": meta.get("students"),
            "间隔天数": {"最小": gaps[0], "中位": gaps[len(gaps) // 2],
                       "最大": gaps[-1]},
            "最小有意义间隔": meta.get("min_meaningful_gap_days") or 28,
            "间隔达标组数": sum(1 for x in details if x.get("间隔是否足够")),
            "趋势分布": dict(dist),
            "按项目": proj_rows,
            "重要前提": meta.get("warning"),
        }

    if key == "risk":
        # ★ 判「数据不全」不能只看权重。
        #
        #   我们自己的管线是「权重 ≥60% 就能评级」，所以权重 <60 才叫数据不全。
        #   但队友系统（school-wechat）的规则是「所有计分项都必须测完」，
        #   75% 权重也照样评不出等级。
        #
        #   实测踩过：从他们库导入后，4 个「无法评定」的学生全被漏掉，
        #   因为权重是 75（>60），风险分层里显示「该补测 0 人」。
        #
        #   所以：只要等级是「无法评定」，一律算数据不全。
        incomplete = [s for s in students
                      if s.get("等级") == "无法评定"
                      or (s.get("已测权重") or 0) < 60]
        rest = [s for s in students if (s.get("已测权重") or 0) >= 60]
        hi = [s for s in rest if _short_count(s) >= 3]
        mid = [s for s in rest if _short_count(s) == 2]
        low = [s for s in rest if _short_count(s) == 1]

        # ★ 用户说「这个问题问的是那些孩子，光给统计太笼统」——
        #   所以这里给具体的名单（姓名本来就已脱敏成 王**）。
        def brief(s, n=5):
            return [{"姓名": s.get("姓名"), "性别": s.get("性别"),
                     "等级": s.get("等级"), "总分": s.get("总分"),
                     "短板数": _short_count(s),
                     "短板项目": [x.get("项目") for x in (s.get("短板") or [])]}
                    for s in sorted(hi, key=lambda x: (x.get("总分") or 999))[:n]]

        from collections import Counter
        c = Counter()
        for s in hi:
            for x in (s.get("短板") or []):
                c[x.get("项目")] += 1
        return {
            "总人数": len(students),
            "数据不全_该补测": {
                "人数": len(incomplete),
                "已测项目数分布": dict(Counter(s.get("已测项目数") for s in incomplete)),
                "说明": "已测权重不足 60%，评不出等级，跟体质好坏无关",
            },
            "高风险_3项以上短板": {"人数": len(hi),
                                  "最集中短板": c.most_common(4)},
            "中风险_2项短板": {"人数": len(mid)},
            "需关注_1项短板": {"人数": len(low)},
            # ★ 字段名要显眼：老师说「哪些孩子」，要的是人不是统计
            "重点跟进名单（回答时必须点名）": brief(hi),
            "名单说明": "上面是总分最低的几位高风险学生，姓名已脱敏",
        }

    if key == "leverage":
        fail = [s for s in students if s.get("等级") == "不及格"]
        passed = sum(1 for s in students
                     if s.get("等级") in ("及格", "良好", "优秀"))
        buckets = []
        for lo, hi2, label in [(0, 1, "差0~1分"), (1, 5, "差1~5分"),
                               (5, 10, "差5~10分"), (10, 20, "差10~20分"),
                               (20, 999, "差20分以上")]:
            grp = [s for s in fail if lo <= 60 - (s.get("总分") or 0) < hi2]
            if grp:
                buckets.append({"档次": label, "人数": len(grp)})
        near = [s for s in fail if 1 <= 60 - (s.get("总分") or 0) < 5]
        from collections import Counter
        c = Counter()
        for s in near:
            for x in (s.get("短板") or []):
                c[x.get("项目")] += 1
        return {
            "总人数": N,
            "及格及以上": passed,
            "及格率": round(passed * 100.0 / N, 1),
            "不及格人数": len(fail),
            "按差距分桶": buckets,
            "临界生(差1~5分)": {
                "人数": len(near),
                "占全体比例": round(len(near) * 100.0 / N, 1),
                "占不及格比例": round(len(near) * 100.0 / max(1, len(fail)), 1),
                "最普遍短板": [{"项目": p, "人数": n,
                                "占该批比例": round(n * 100.0 / max(1, len(near)), 0)}
                               for p, n in c.most_common(4)],
            },
            "提高1个百分点需要约": round(N / 100.0),
            # 常见目标的换算直接算好，省得模型自己乘（它乘错过）
            "提高不同点数需要过线人数": {str(k): int(N * k / 100.0)
                                        for k in (1, 2, 3, 5, 8, 10)},
        }

    return None


# ================================================================
#  二、数字校验
# ================================================================
def collect_numbers(obj):
    """把 facts 里出现的所有数字收集成字符串集合。

    模型的回答里只能出现这些数字。
    """
    nums = set()

    def walk(o):
        if isinstance(o, bool):
            return
        if isinstance(o, (int, float)):
            if float(o).is_integer():
                nums.add(str(int(o)))
            nums.add("%.1f" % o)
            nums.add("%g" % o)
        elif isinstance(o, str):
            import re
            for m in re.finditer(r"\d+(?:\.\d+)?", o):
                nums.add(m.group(0))
        elif isinstance(o, dict):
            for k, v in o.items():
                walk(k)
                walk(v)
        elif isinstance(o, list):
            for x in o:
                walk(x)

    walk(obj)
    # 允许一些天然会出现的小数字（条数、天数、序数）
    for i in range(0, 31):
        nums.add(str(i))
    return nums


# ================================================================
#  三、主入口
# ================================================================
SYSTEM_PROMPT = """你是学生体质健康数据分析助手，正在向一位体育老师汇报。

系统已经算好了数据（下面以 JSON 给出）。你的任务是**用自然语言回答老师的问题**。

必须遵守：
1. **只能引用 JSON 里出现过的数字**。一个都不许自己算、估、凑。
   如果需要某个数字而 JSON 里没有，就说"这个数据我这里没有"。
2. 不要罗列原始数据表。像同事汇报那样：先说结论，再给关键依据。
3. 分清主次：老师关心的是「该做什么」，不是「数据长什么样」。
4. 如果数据本身不支持回答（比如间隔太短、样本太小），
   **直接说清楚为什么答不了、还需要什么**，不要硬编一个答案。
5. 不要出现"JSON""字段""数据库""接口"这类词。
6. 不要用 Markdown 标题和星号，纯文本，中文标点。
7. 长度 4~8 行，除非用户明显要细节。

★ 绝对不能做错的两件事：

A. **不许用模糊量词代替数字**。
   「一半」「三成」「过半」「三分之一」「大多数」这类说法一律禁止。
   实测踩过：及格率 72.8%，模型写成「说明有一半学生未达到基本要求」——
   实际是 27%，差了一倍。下面数据里给了百分比就直接说百分比。

B. **数据里给了名单就必须点名**。
   老师说「哪些孩子需要重点关注」，要的是人，不是「581 名学生」这个数。
   如果 JSON 里有「重点跟进名单」之类的字段，把里面的姓名念出来。"""


def answer(question, key, analysis, trend=None, filters=None,
           backend=None, timeout_hint=True, plans=None):
    """让模型基于算好的数据回答。

    返回 (文本, 错误说明)。文本为 None 表示没答成，调用方应回落模板。
    """
    if key not in LLM_KEYS:
        return None, "这类查询不走模型"

    facts = build_facts(key, analysis, trend, filters, plans)
    if not facts:
        return None, "没有可用数据"

    try:
        import llm
    except Exception as e:
        return None, "加载 llm 模块失败：%s" % e

    try:
        ok, msg = llm.health(backend) if backend else llm.health()
        if not ok:
            return None, "模型不可用：%s" % msg
    except Exception as e:
        return None, "模型健康检查失败：%s" % e

    extra = ""
    if key == "item_boost":
        extra = (
            "\n\n【这次问的是「某个项目整体怎么提高」，不是某个学生】\n"
            "· **不要提任何学生的姓名，也不要给「某个孩子的四周计划」** ——\n"
            "  老师问的是这个项目整体该怎么练。想给个人方案要说「训练计划呢」。\n"
            "· 回答结构：\n"
            "  ① 最差的是哪个项目、差到什么程度、涉及多少人（用数据里的数）。\n"
            "  ② 这个项目主要练什么能力（比如 800 米看有氧耐力、立定跳远看下肢爆发力）。\n"
            "  ③ **给具体练法**：从数据里「这些项目在动作库里的通用练法」挑动作，\n"
            "     连组数次数一起说（那是单次训练量）。\n"
            "  ④ 一句排课建议（先练什么、练几周、怎么测）。\n"
            "· **如果男女最差项目不同，必须分开两段说，训练重点不一样。**\n"
            "  实测漏过：只说「全体最差 800 米跑」，但男生最差其实是立定跳远 ——\n"
            "  按 800 米去练男生，练错方向了。\n"
            "· 6~10 行。"
        )
    elif key == "plan_sample":
        extra = (
            "\n\n【这次是训练计划，额外要求】\n"
            "· 你是教练，在给老师说「这个孩子具体该怎么练」。\n"
            "· 回答结构按下面来，不要用 Markdown：\n"
            "  第一段：这个孩子最该补什么（哪个项目、得多少分、群体平均多少、差在哪）。\n"
            "  第二段：**第一周具体怎么练** —— 按「第1天/第2天…」逐天写："
            "练哪个项目、做什么动作（动作名+组数次数+时长，直接引用数据里的文字）。\n"
            "  第三段：第2~4周怎么推进，每阶段一句话说清变化"
            "（加几组/提速/减量），不用再逐天列。\n"
            "  第四段：一句给老师的提示（要不要补测、注意什么）。\n"
            "· **动作必须直接引用数据里「补短板可用的动作」或「第一周实际安排」里的文字**，"
            "不许自己发明动作、不许改组数。\n"
            "· 长度可以到 12 行 —— 具体计划本来就需要篇幅，别为了短而省掉动作。"
        )

    user = ("老师的问题：%s\n\n系统算好的数据（只能引用这里的数字）：\n%s%s"
            % (question, json.dumps(facts, ensure_ascii=False, indent=1), extra))

    text, meta = llm.chat(
        [{"role": "system", "content": SYSTEM_PROMPT},
         {"role": "user", "content": user}],
        backend=backend, temperature=0.4, max_tokens=700)
    if not text:
        return None, "模型没返回内容：%s" % (meta or {}).get("error", "")

    text = text.strip()
    if len(text) < 8:
        return None, "模型回答过短"

    # ---- 数字校验：出现 facts 里没有的数字就作废 ----
    allowed = collect_numbers(facts)
    bad = []
    import re
    for m in re.finditer(r"\d+(?:\.\d+)?", text):
        tok = m.group(0)
        if tok in allowed:
            continue
        # 只容忍小数尾零差异（51.80 ↔ 51.8）。
        # ★ 原来这里对整数也做 rstrip，导致「190」借「19」蒙混过关 ——
        #   而 190 是模型自己算出来的，不该放行。
        if "." in tok and tok.rstrip("0").rstrip(".") in allowed:
            continue
        bad.append(tok)
    if bad:
        # ★ 重试一次。模型偶尔会顺手算一下（把两个数相减、相除），
        #   明确点它一句就能纠正；直接放弃太浪费。
        retry_user = (user + "\n\n【上一次回答被你写错了】\n"
                      "你上一版里出现了这些数据里没有的数字：%s。\n"
                      "这次**只许照抄**数据里的数字，"
                      "不要做任何加减乘除。" % "、".join(bad[:4]))
        text2, _ = llm.chat(
            [{"role": "system", "content": SYSTEM_PROMPT},
             {"role": "user", "content": retry_user}],
            backend=backend, temperature=0.2, max_tokens=700)
        if text2:
            text2 = text2.strip()
            bad2 = [m.group(0) for m in re.finditer(r"\d+(?:\.\d+)?", text2)
                    if m.group(0) not in allowed]
            if not bad2 and len(text2) >= 8:
                return text2, ""
        return None, "模型引用了数据里没有的数字：%s" % "、".join(bad[:4])

    return text, ""


# ================================================================
#  追问解释：「为什么会这样」
# ================================================================
WHY_PROMPT = """你是学生体质健康数据分析助手，体育老师在追问「为什么会这样」。

下面是系统算好的数据，以及你上一轮给老师的结论。

**最重要的一条：分清楚「数据说明的」和「你推测的」。**

这批数据里只有体测成绩（各项得分、等级、薄弱项），
**没有**学生的锻炼习惯、作息、饮食、既往病史、课程安排。
所以绝大多数「为什么」，数据本身是答不了的。

你必须这样组织回答：
1. 先直说：数据能说明什么（哪些数字之间的关系是算出来的，比如相关、差距、分布）。
2. 如果数据确实支持某个解释，就说出来，并指明依据是哪个数。
3. 如果数据说明不了，**明确说「这个数据看不出原因」**，
   然后可以说「可能的几个方向」，但必须用「可能」「推测」这类词，
   并且不要超过三条。
4. 最后给一句：要知道真正原因，需要补什么信息
   （比如训练记录、上学期对比、学生本人反馈）。

禁止：
· 不许编造数据里没有的事实（比如「因为学生不爱运动」这种没有依据的话）。
· 不许把推测说成结论。
· 不许用数字，除非那个数字在上面数据里出现过。
· **不许用 Markdown**：不要 `###`、不要 `---`、不要 `**加粗**`、不要分小节编号。
· **不许复述上一轮的结论** —— 老师已经看过了，直接说"能不能解释、为什么"。
· **不要超过 8 行**。这个数据本来就解释不了原因，说太长反而像在凑字。

输出就按这个形状（不用标题）：

  先说一句「数据能说明什么」。
  再说一句「数据说明不了什么」，并明确点出缺哪些信息。
  然后最多三条「可能的方向」，每条一句话，都用「可能」开头。
  最后一句：要弄清原因还需要补什么。"""


def explain_why(question, prev_answer, facts, backend=None):
    """解释上一轮结果。返回 (文本, 错误)。

    ★ 这个功能的价值不在于"给出原因"，而在于**诚实地区分
      "数据能说什么"和"数据说不了什么"**。
      硬编一个原因（"因为缺乏锻炼"）是最坏的结果。
    """
    if not facts:
        return None, "没有可用的数据"

    try:
        import llm
    except Exception as e:
        return None, "加载 llm 失败：%s" % e
    try:
        ok, msg = llm.health(backend) if backend else llm.health()
        if not ok:
            return None, "模型不可用：%s" % msg
    except Exception as e:
        return None, "模型健康检查失败：%s" % e

    user = ("老师的问题：%s\n\n"
            "你上一轮给出的结论（老师就是针对这个在问）：\n%s\n\n"
            "系统算好的数据：\n%s"
            % (question, (prev_answer or "（无）")[:800],
               json.dumps(facts, ensure_ascii=False, indent=1)))

    text, meta = llm.chat(
        [{"role": "system", "content": WHY_PROMPT},
         {"role": "user", "content": user}],
        backend=backend, temperature=0.4, max_tokens=700)
    if not text:
        return None, "模型没返回：%s" % (meta or {}).get("error", "")
    text = text.strip()
    if len(text) < 8:
        return None, "回答过短"

    # 数字校验（同样不许编）
    allowed = collect_numbers(facts) | collect_numbers(prev_answer or "")
    bad = [m.group(0) for m in re.finditer(r"\d+(?:\.\d+)?", text)
           if m.group(0) not in allowed
           and not ("." in m.group(0)
                    and m.group(0).rstrip("0").rstrip(".") in allowed)]
    if bad:
        return None, "引用了数据里没有的数字：%s" % "、".join(bad[:4])
    return text, ""


def describe():
    """自检用。"""
    import llm
    b = llm.detect_backend()
    ok, msg = llm.health(b)
    return "回答层：%s  %s %s" % (b, "√" if ok else "×", msg)


if __name__ == "__main__":
    print(describe())
