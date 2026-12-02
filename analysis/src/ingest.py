# -*- coding: utf-8 -*-
r"""
ingest · 模板化数据接入层
================================================================
对应《产品规划与技术设计草案》5.2 与 6.2「第二阶段：数据清洗与标准化」：

    「形成统一数据接入模板、字段映射规则、质量校验规则与异常数据处理机制，
      完善导入结果统计和数据处理记录」

本模块负责这条链路的**前三环**（校验在 agent1 里）：

    原始 Excel
       ↓  ① 读取（多种格式、多种编码）
       ↓  ② 字段映射（列名别名 → 标准字段名）
       ↓  ③ 单位转换（米→厘米、斤→千克、3'41"→221秒）
       ↓  ④ 时间解析（Excel 日期 / 文本 / 时间戳 → 统一 datetime）
    统一标准模型（schema.json 定义的字段结构）

================================================================
为什么要做成配置驱动
================================================================
学校每学期导出的 Excel 模板都可能不一样：列名改了、顺序变了、单位换了。
如果这些都写在代码里，每换一次模板就要改代码、重新测试、重新部署。

做成配置后，改 `data/templates/*.json` 就行，代码一行不动。

================================================================
四个配置文件
================================================================
  schema.json           标准字段定义（类型、必填、枚举值）
  field_aliases.json    列名别名（"身高(cm)" / "height" → "身高"）
  unit_rules.json       单位换算（什么情况下乘、除、怎么解析时间）
  validation_rules.json 质量校验规则（由 agent1 使用）

================================================================
数据可追溯
================================================================
每条记录都保留：
  _source_file   来自哪个原始文件
  _source_row    原始 Excel 的第几行（表头算第 1 行）
  _raw_score     成绩的原始值（转换前）
  _conv_note     换算说明（如果有）

这样任何一条结果都能追回源头，符合「原始记录保留、结果可追溯」的要求。
================================================================
"""

import os
import re
import json
import unicodedata
from collections import Counter
from dataclasses import dataclass, field

import pandas as pd

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TPL_DIR = os.path.join(BASE, "data", "templates")


# ================================================================
#  模板加载
# ================================================================
@dataclass
class Templates:
    """四个配置文件的集合。"""
    schema: dict
    aliases: dict
    units: dict
    validation: dict
    dir: str = TPL_DIR

    @property
    def field_names(self):
        return [f["name"] for f in self.schema.get("fields", [])]

    @property
    def required_fields(self):
        return [f["name"] for f in self.schema.get("fields", []) if f.get("required")]

    @property
    def standard_items(self):
        return self.schema.get("standard_items", {})


def load_templates(tpl_dir=None):
    """加载四个配置文件。缺文件时给出明确提示，而不是静默用空字典。"""
    d = tpl_dir or TPL_DIR
    files = {
        "schema": "schema.json",
        "aliases": "field_aliases.json",
        "units": "unit_rules.json",
        "validation": "validation_rules.json",
    }
    loaded = {}
    for key, fname in files.items():
        p = os.path.join(d, fname)
        if not os.path.exists(p):
            raise FileNotFoundError(
                "缺少模板文件：%s\n"
                "  模板目录应为：%s\n"
                "  需要的文件：%s" % (p, d, list(files.values())))
        with open(p, encoding="utf-8") as fp:
            loaded[key] = json.load(fp)
    return Templates(dir=d, **loaded)


# ================================================================
#  列名规范化与匹配
# ================================================================
def norm_name(s):
    """把列名规范化，用于模糊匹配。

    处理：
      · 全角转半角（"（" → "("）
      · 去掉括号及括号内内容（"身高(cm)" → "身高"）
      · 去掉空格、下划线、连字符（"student_id" → "studentid"）
      · 转小写

    这样 "身高(cm)" / "身高 (CM)" / "HEIGHT" 都能对上别名表里的 "身高" / "height"。
    """
    s = str(s).strip()
    s = unicodedata.normalize("NFKC", s)      # 全角→半角
    s = re.sub(r"[（(][^）)]*[）)]", "", s)     # 去括号及内容
    s = re.sub(r"[\s_\-/\\]+", "", s)          # 去分隔符
    return s.lower()


def build_alias_lookup(aliases):
    """建一个 {规范化别名: 标准字段名} 的查找表。"""
    lookup = {}
    ignore = set(norm_name(x) for x in aliases.get("_ignore_columns", []))
    for std_name, alias_list in aliases.items():
        if std_name.startswith("_"):
            continue
        if not isinstance(alias_list, list):
            continue
        # 标准名本身也算一个别名
        for a in [std_name] + alias_list:
            lookup[norm_name(a)] = std_name
    return lookup, ignore


# ================================================================
#  适配「一项目一文件」的导出格式
# ================================================================
# 真实学校导出的样子（实测过）：
#
#   目录/
#   ├── 学号.xlsx            学生名册（学号/姓名/性别/班级）
#   ├── 跳远.xlsx            项目名在文件名里
#   ├── 肺活量.xlsx
#   ├── 男子1000米.xlsx       性别也在文件名里
#   ├── 女子800米.xlsx
#   ├── 男子引体向上.xlsx
#   ├── 女子仰卧起坐.xlsx
#   └── 坐位体前伸.xlsx       第一行是大标题，第二行才是表头
#
# 跟「一表一长表」的格式差异：
#   ① 没有「测试项」列 —— 项目名在文件名里
#   ② 性别可能也没有 —— 在文件名里（男子/女子）
#   ③ 表头不在第 1 行 —— 上面有一行大标题
#   ④ 成绩列名五花八门 —— 成绩 / 次数 / 成绩(厘米) / 肺活量(毫升)
#   ⑤ 成绩值带单位或引号 —— 40次 / 5'05'' / 4分53秒
#   ⑥ 日期缺年份 —— "10月8日"
# ================================================================

def locate_header(df, max_scan=12):
    """找真正的表头行。返回 (新 DataFrame, 表头在第几行)。

    判据：某一行里同时出现「学号」和（「姓名」或「序号」）。
    找不到就认为第 1 行就是表头（保持原行为）。
    """
    n = min(max_scan, len(df))
    for i in range(n):
        vals = [norm_name(v) for v in df.iloc[i].tolist() if pd.notna(v)]
        joined = "".join(vals)
        has_sid = "学号" in joined or "学生学号" in joined
        has_other = "姓名" in joined or "序号" in joined
        if has_sid and has_other:
            if i == 0:
                return df, 0
            header = [str(v).strip() if pd.notna(v) else ""
                      for v in df.iloc[i].tolist()]
            body = df.iloc[i + 1:].copy()
            body.columns = header
            body = body.loc[:, [c for c in body.columns if c]]
            return body.reset_index(drop=True), i
    return df, 0


def item_from_filename(path, tpl):
    """从文件名推断（测试项目, 性别）。

    返回 (项目 或 None, '男'/'女' 或 None)。
    按别名长度降序匹配，避免「800米」抢了「800米跑」的位置。
    """
    stem = os.path.splitext(os.path.basename(str(path)))[0]
    n = norm_name(stem)

    gender = None
    if re.search(r"女子|女生|女", stem):
        gender = "女"
    elif re.search(r"男子|男生|男", stem):
        gender = "男"

    best_item, best_len = None, 0
    for item, meta in tpl.standard_items.items():
        for a in [item] + list(meta.get("aliases") or []):
            na = norm_name(a)
            if na and na in n and len(na) > best_len:
                best_item, best_len = item, len(na)
    return best_item, gender


# 成绩值末尾常见的单位后缀：40次 / 179厘米 / 4.5毫升
_UNIT_SUFFIX_RE = re.compile(
    r"^\s*(-?\d+(?:\.\d+)?)\s*(次|个|厘米|cm|毫升|ml|千克|kg|秒|分钟|米|m)\s*$",
    re.I)


def strip_unit_suffix(v):
    """把「40次」「179厘米」这种去掉单位，只留数字。

    返回数字（float），或者原值（如果没匹配上）。
    """
    if not isinstance(v, str):
        return v
    m = _UNIT_SUFFIX_RE.match(v)
    if m:
        try:
            return float(m.group(1))
        except ValueError:
            return v
    return v


def _clean_id(v):
    """学号清洗：Excel 会把 20241101 读成 20241101.0"""
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return ""
    s = str(v).strip()
    if re.fullmatch(r"\d+\.0", s):
        s = s[:-2]
    return s


def is_roster_file(path, tpl):
    """判断一个文件是不是「学生名册」而不是成绩表。

    名册长这样：
        学号  姓名  性别  班级  专业  入学年份  备注
        20241101  张伟  男  高一(11)班  计算机科学  2024

    它没有成绩，直接当成绩表读会报「缺少必需字段：测试项/成绩」。
    但它是好东西 —— 后面可以拿来给缺性别的成绩文件补性别。

    判据：有「学号」，有「姓名」或「性别」，且**没有**成绩列、**没有**测试项列。
    """
    try:
        df = read_excel_any(path)
    except Exception:
        return False
    df.columns = [str(c).strip() for c in df.columns]
    df, _ = locate_header(df)

    lookup, _ignore = build_alias_lookup(tpl.aliases)
    std = set()
    for c in df.columns:
        nc = norm_name(c)
        if nc in lookup:
            std.add(lookup[nc])

    if "成绩" in std or "测试项" in std:
        return False

    # ★ 关键：光看列名会误判。
    #   坐位体前伸.xlsx 的成绩列叫「坐位体前屈(厘米)」，
    #   肺活量.xlsx 的叫「肺活量(毫升)」，仰卧起坐的叫「次数」——
    #   这些都不是「成绩」这个词，但确实是成绩列。
    #   所以要复用「认项目 + 猜成绩列」的能力，能认出来就不是名册。
    item, _g = item_from_filename(path, tpl)
    if item and guess_score_column(df, item, tpl):
        return False

    return ("学号" in std) and ("姓名" in std or "性别" in std)


def read_roster(path, tpl):
    """读名册，返回 {学号: {姓名, 性别}}"""
    out = {}
    try:
        df = read_excel_any(path)
        df.columns = [str(c).strip() for c in df.columns]
        df, _ = locate_header(df)
        df = map_columns(df, tpl, IngestReport())
        if "学号" not in df.columns:
            return out
        for _, r in df.iterrows():
            sid = _clean_id(r.get("学号"))
            if not sid:
                continue
            out[sid] = {
                "姓名": (str(r.get("姓名")).strip()
                        if pd.notna(r.get("姓名")) else ""),
                "性别": (str(r.get("性别")).strip()
                        if pd.notna(r.get("性别")) else ""),
            }
    except Exception:
        pass
    return out


# ================================================================
#  时间解析
# ================================================================
def parse_datetime_series(s, source=None):
    """把一列时间值统一成 "YYYY-MM-DD HH:MM:SS" 字符串。

    能处理：
      · 已经是 datetime / Timestamp
      · 文本日期 "2026-05-23 17:23:00" / "2026/5/23" / "2026年5月23日"
      · Excel 序列号（未按日期格式存储的单元格，读出来是 46000 这种数字）
      · 纯数字时间戳（10 位秒 / 13 位毫秒）

    【性能设计】两条快路径 + 一条慢路径
      快路径 1：dtype 已是 datetime64 → 整体向量化
      快路径 2：抽样确认全部是标准日期格式 → 整体交给 pd.to_datetime
      慢路径  ：混合格式（含 Excel 序列号、时间戳）→ 才逐行处理

      实测：31902 行如果全走慢路径要 6.2 秒，全走快路径 0.05 秒。
      真实数据的测试时间都是标准格式，所以快路径命中率 100%。

    返回 (新列 list, 统计信息)
    """
    stat = {"already_datetime": 0, "from_text": 0, "from_serial": 0,
            "from_timestamp": 0, "failed": 0, "fast_path": ""}

    ser = s if isinstance(s, pd.Series) else pd.Series(list(s))

    # ---- 快路径 1：已经是日期类型 ----
    if pd.api.types.is_datetime64_any_dtype(ser):
        stat["already_datetime"] = int(ser.notna().sum())
        stat["fast_path"] = "datetime64"
        return ser.dt.strftime("%Y-%m-%d %H:%M:%S").fillna("").tolist(), stat

    st = ser.astype("string").fillna("").str.strip()
    blank = {"", "nan", "none", "nat"}
    nonempty = st[~st.str.lower().isin(blank)]

    # ---- 快路径 2：抽样确认都是标准日期格式 ----
    if len(nonempty):
        sample = nonempty.head(300)
        iso = r"^\d{4}-\d{2}-\d{2}([ T]\d{1,2}:\d{2}(:\d{2})?)?$"
        if sample.str.match(iso).all():
            dt = pd.to_datetime(st.str.replace("T", " ", regex=False), errors="coerce")
            n_ok = int(dt.notna().sum())
            stat["from_text"] = n_ok
            stat["failed"] = len(st) - n_ok
            stat["fast_path"] = "vectorized"
            return dt.dt.strftime("%Y-%m-%d %H:%M:%S").fillna("").tolist(), stat

    # ---- 慢路径：混合格式，逐行处理 ----
    stat["fast_path"] = "row_by_row"
    n = len(st)
    out = [""] * n
    pending_no_year = []      # 只写了「8月10日」没写年份的，等整列扫完再补
    for i, sv in enumerate(st.tolist()):
        if sv.lower() in blank:
            continue

        # 纯数字：Excel 序列号 / Unix 时间戳
        if re.fullmatch(r"\d+(\.\d+)?", sv):
            num = float(sv)
            if 20000 <= num <= 80000:
                try:
                    ts = pd.Timestamp("1899-12-30") + pd.Timedelta(days=num)
                    out[i] = ts.strftime("%Y-%m-%d %H:%M:%S")
                    stat["from_serial"] += 1
                    continue
                except Exception:
                    pass
            elif 1_000_000_000 <= num <= 2_000_000_000:
                try:
                    out[i] = pd.Timestamp(num, unit="s").strftime("%Y-%m-%d %H:%M:%S")
                    stat["from_timestamp"] += 1
                    continue
                except Exception:
                    pass
            elif 1_000_000_000_000 <= num <= 2_000_000_000_000:
                try:
                    out[i] = pd.Timestamp(int(num), unit="ms").strftime("%Y-%m-%d %H:%M:%S")
                    stat["from_timestamp"] += 1
                    continue
                except Exception:
                    pass

        # ★ 没有年份的日期："10月8日"
        #   学校里手填的表常常整列都不写年份，只写月和日。
        #   直接交给 pd.to_datetime("10-8 ") 会解析成 0010 年或者干脆失败。
        #   先记下来，等整列扫完、知道这批数据是哪一年了再补。
        m = re.fullmatch(r"(\d{1,2})\s*月\s*(\d{1,2})\s*日?", sv)
        if m:
            pending_no_year.append((i, int(m.group(1)), int(m.group(2))))
            continue

        # 文本日期：中文年月日 / 斜杠 / 点
        text = sv.replace("年", "-").replace("月", "-").replace("日", " ")
        text = text.replace("/", "-").replace(".", "-")
        try:
            out[i] = pd.to_datetime(text, errors="raise").strftime("%Y-%m-%d %H:%M:%S")
            stat["from_text"] += 1
            continue
        except Exception:
            pass

        stat["failed"] += 1

    # ---- 补上没有年份的日期：用这一列里出现最多的年份 ----
    if pending_no_year:
        years = [v[:4] for v in out
                 if isinstance(v, str) and len(v) >= 4
                 and v[:4].isdigit() and int(v[:4]) > 1900]
        year = max(set(years), key=years.count) if years else None
        for i, mo, dy in pending_no_year:
            if year and 1 <= mo <= 12 and 1 <= dy <= 31:
                out[i] = "%s-%02d-%02d 00:00:00" % (year, mo, dy)
                stat["from_text"] += 1
                stat["year_inferred"] = stat.get("year_inferred", 0) + 1
            else:
                stat["failed"] += 1

    return out, stat


# ================================================================
#  成绩的时间格式解析（3'41" → 221 秒）
# ================================================================
def parse_duration(v, patterns):
    """把 "3'41\\"" / "3:41" / "3分41秒" 这类字符串解析成秒数。

    返回 (秒数 或 None, 是否成功)
    """
    if v is None:
        return None, False
    sv = str(v).strip()
    if not sv:
        return None, False

    # 纯数字直接返回
    try:
        f = float(sv)
        return f, False        # False 表示"不是通过时间格式解析的"
    except ValueError:
        pass

    sv = unicodedata.normalize("NFKC", sv)   # 全角引号→半角
    for pat in patterns:
        m = re.match(pat, sv)
        if m:
            try:
                a, b = int(m.group(1)), int(m.group(2))
                if 0 <= b < 60:
                    return a * 60 + b, True
            except (IndexError, ValueError):
                continue
    return None, False


# ================================================================
#  单位换算
# ================================================================
def _check_cond(value, cond):
    """判断数值是否满足条件。cond 形如 {"lt": 10} / {"gt": 200} / {"between": [a,b]}"""
    for op, thr in cond.items():
        if op == "lt" and not (value < thr):
            return False
        if op == "lte" and not (value <= thr):
            return False
        if op == "gt" and not (value > thr):
            return False
        if op == "gte" and not (value >= thr):
            return False
        if op == "between":
            lo, hi = thr
            if not (lo <= value <= hi):
                return False
    return True


def convert_one(item, raw_value, unit_rules):
    """对单个成绩做单位换算或存疑标记。

    返回 (换算后的值, 说明 或 None, 类型)

    类型：
      "convert"  已自动换算（值已改变，说明里写了原值和结果）
      "suspect"  存疑但未换算（数值没动，需要人工确认单位）
      None       未做任何处理

    【设计原则】能确定就换算，不能确定就标记。
      1.75 米 → 175 厘米，可以确定（1.75 厘米不是人）。
      140 → 140kg 还是 140斤(70kg)？无法确定，只能标记。
    """
    if raw_value is None:
        return None, None, None
    if isinstance(raw_value, float) and pd.isna(raw_value):
        return raw_value, None, None

    rule = unit_rules.get(item)
    if not isinstance(rule, dict):
        return raw_value, None, None

    # ① 时间格式解析（3'41" → 221）
    if rule.get("parse_time"):
        patterns = (unit_rules.get("_time_formats") or {}).get("patterns", [])
        secs, parsed = parse_duration(raw_value, patterns)
        if parsed and secs is not None:
            return secs, "时间格式解析（%s → %g 秒）" % (str(raw_value).strip(), secs), "convert"

    # ② 去掉单位后缀（"40次" → 40、"179厘米" → 179）
    #    学校里手填的表，成绩经常带单位后缀，直接 float() 会失败，
    #    结果被当成"格式错误"，其实数据是好的。
    raw_value = strip_unit_suffix(raw_value)

    try:
        v = float(raw_value)
    except (TypeError, ValueError):
        return raw_value, None, None

    # ③ 0 和负数不参与换算和存疑判断
    #   0 表示"缺考/没测"，不是"单位写错了"
    if v <= 0:
        return raw_value, None, None

    # ③ 明确可判定的换算
    for r in rule.get("rules", []):
        cond = r.get("cond") or {}
        if not _check_cond(v, cond):
            continue
        op = r.get("op")
        factor = r.get("factor", 1)
        if op == "multiply":
            new = v * factor
        elif op == "divide":
            new = v / factor if factor else v
        elif op == "add":
            new = v + factor
        elif op == "subtract":
            new = v - factor
        else:
            continue
        reason = r.get("reason", "")
        note = "%s（%g → %g）" % (reason, v, new) if reason else "换算（%g → %g）" % (v, new)
        return new, note, "convert"

    # ④ 无法判定，只标记存疑
    for s in rule.get("suspect", []):
        cond = s.get("cond") or {}
        if not _check_cond(v, cond):
            continue
        return raw_value, s.get("reason", "数值异常，请确认单位"), "suspect"

    return raw_value, None, None


# ================================================================
#  接入报告
# ================================================================
@dataclass
class IngestReport:
    """一次导入的完整记录，对应文档要求的「导入结果统计和数据处理记录」。"""
    files: list = field(default_factory=list)
    rows_in: int = 0
    rows_out: int = 0
    columns_mapped: dict = field(default_factory=dict)     # 原列名 → 标准名
    columns_ignored: list = field(default_factory=list)    # 主动忽略的列
    columns_unknown: list = field(default_factory=list)    # 没识别到的列
    missing_fields: list = field(default_factory=list)     # 缺失的必需字段
    unit_conversions: Counter = field(default_factory=Counter)
    unit_suspects: Counter = field(default_factory=Counter)
    time_stat: dict = field(default_factory=dict)
    time_parsed: int = 0
    errors: list = field(default_factory=list)

    def summary(self):
        L = []
        L.append("【接入统计】")
        L.append("  读取文件：      %d 个" % len(self.files))
        L.append("  读入记录：      %d 条" % self.rows_in)
        L.append("  输出记录：      %d 条" % self.rows_out)
        if self.columns_mapped:
            L.append("  字段映射：      %d 列" % len(self.columns_mapped))
            for orig, std in sorted(self.columns_mapped.items(), key=lambda x: x[1]):
                if orig != std:
                    L.append("    %-20s → %s" % (orig, std))
        if self.columns_ignored:
            L.append("  主动忽略：      %s" % "、".join(self.columns_ignored))
        if self.columns_unknown:
            L.append("  [!] 未识别列：    %s" % "、".join(self.columns_unknown))
            L.append("    （如需使用，请加入 data/templates/field_aliases.json）")
        if self.missing_fields:
            L.append("  × 缺失必需字段：%s" % "、".join(self.missing_fields))
        if self.unit_conversions:
            L.append("  单位换算：      %d 处" % sum(self.unit_conversions.values()))
            for k, v in self.unit_conversions.most_common(10):
                L.append("    %-40s %d 条" % (k, v))
        if self.unit_suspects:
            L.append("  单位存疑（未换算，需人工确认）：%d 处" % sum(self.unit_suspects.values()))
            for k, v in self.unit_suspects.most_common(5):
                L.append("    %-40s %d 条" % (k, v))
        if self.time_parsed:
            L.append("  时间格式解析：  %d 处（如 3'41\" → 221 秒）" % self.time_parsed)
        if self.time_stat:
            ts = self.time_stat
            # 只对计数字段求和（time_stat 里还有 fast_path 这类字符串标记）
            counts = {k: v for k, v in ts.items()
                      if not isinstance(v, bool) and isinstance(v, (int, float))}
            total = sum(counts.values())
            if total:
                mode = ts.get("fast_path", "")
                mode_txt = {"vectorized": "向量化快路径",
                            "datetime64": "已是日期类型",
                            "row_by_row": "逐行慢路径（混合格式）"}.get(mode, "")
                L.append("  测试时间解析：  共 %d 条%s"
                         % (total, "（%s）" % mode_txt if mode_txt else ""))
                L.append("    已是日期 %d、文本 %d、Excel序列号 %d、时间戳 %d、失败 %d"
                         % (counts.get("already_datetime", 0), counts.get("from_text", 0),
                            counts.get("from_serial", 0), counts.get("from_timestamp", 0),
                            counts.get("failed", 0)))
        if self.errors:
            L.append("  × 错误 %d 条：" % len(self.errors))
            for e in self.errors[:10]:
                L.append("    %s" % e)
        return "\n".join(L)


# ================================================================
#  主流程
# ================================================================
def read_excel_any(path):
    """按扩展名选引擎读 Excel"""
    ext = os.path.splitext(path)[1].lower()
    if ext == ".csv":
        # 尝试几种编码
        for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
            try:
                return pd.read_csv(path, encoding=enc)
            except (UnicodeDecodeError, UnicodeError):
                continue
        return pd.read_csv(path, encoding="utf-8", errors="replace")
    engine = "xlrd" if ext == ".xls" else "openpyxl"
    return pd.read_excel(path, engine=engine)


def map_columns(df, tpl, report):
    """把 df 的列名映射成标准字段名。返回新的 df（只保留标准字段）。"""
    lookup, ignore = build_alias_lookup(tpl.aliases)
    std_fields = set(tpl.field_names)

    rename = {}
    kept = []
    for c in df.columns:
        # 内部列（_source_file / _batch 等）原样保留。
        # 注意：必须在规范化之前判断，否则 norm_name 会把 "_batch" 变成 "batch"
        if str(c).startswith("_"):
            kept.append(c)
            continue
        nc = norm_name(c)
        if nc in lookup:
            std = lookup[nc]
            rename[c] = std
            kept.append(c)
            report.columns_mapped[str(c)] = std
        elif nc in ignore:
            report.columns_ignored.append(str(c))
        else:
            report.columns_unknown.append(str(c))

    out = df[kept].rename(columns=rename)

    # 同一标准名出现多次（两个列都映射到"成绩"）—— 保留第一个，报警
    dup = [c for c in out.columns if list(out.columns).count(c) > 1]
    if dup:
        seen = set()
        drop = []
        for i, c in enumerate(out.columns):
            if c in seen and c in std_fields:
                drop.append(i)
                report.errors.append("列「%s」重复映射，已丢弃后出现的那一列" % c)
            seen.add(c)
        out = out.iloc[:, [i for i in range(len(out.columns)) if i not in drop]]

    # 检查必需字段
    report.missing_fields = [f for f in tpl.required_fields if f not in out.columns]
    return out


def normalize_values(df, tpl, report):
    """字段级规范化：学号转字符串、性别别名统一、时间解析、单位换算。"""
    schema_fields = {f["name"]: f for f in tpl.schema.get("fields", [])}

    # ---- 学号：去掉尾部 .0，转字符串 ----
    if "学号" in df.columns:
        df["学号"] = (df["学号"].astype("string").fillna("")
                      .str.replace(r"\.0$", "", regex=True)
                      .str.strip())

    # ---- 性别：别名归一 ----
    if "性别" in df.columns:
        sex_aliases = schema_fields.get("性别", {}).get("aliases", {})
        def fix_sex(v):
            s = str(v).strip()
            if s in sex_aliases:
                return sex_aliases[s]
            return s
        df["性别"] = df["性别"].map(fix_sex)

    # ---- 测试项：别名归一（中英文、带单位后缀、带括号都能认） ----
    if "测试项" in df.columns:
        item_lookup = {}          # 规范化别名 -> 标准项目名
        for std_item, meta in tpl.standard_items.items():
            for a in [std_item] + list(meta.get("aliases") or []):
                item_lookup[norm_name(a)] = std_item

        def fix_item(v):
            s = str(v).strip()
            if not s or s.lower() == "nan":
                return s
            n = norm_name(s)
            if n in item_lookup:
                return item_lookup[n]
            # 括号内容已由 norm_name 去掉，再试一次
            return s
        df["测试项"] = df["测试项"].map(fix_item)

    # ---- 成绩：记录原值 + 单位换算 / 存疑标记 ----
    if "成绩" in df.columns and "测试项" in df.columns:
        raw = df["成绩"].astype("string").fillna("").copy()
        converted, notes, suspects = [], [], []
        n_time = 0
        for v, item in zip(df["成绩"].tolist(), df["测试项"].tolist()):
            # ★ 先去掉单位后缀（"40次" → 40）。
            #   放在这里而不是 convert_one 里面，因为 convert_one 开头有个
            #   「该项目没有单位规则就直接返回」的短路 —— 仰卧起坐、引体向上
            #   这类计次项目没有换算规则，会走那条短路，导致 "40次" 原样留下。
            v = strip_unit_suffix(v)
            new, note, kind = convert_one(item, v, tpl.units)
            converted.append(new)
            if kind == "convert":
                notes.append(note or "")
                suspects.append("")
                if "时间格式解析" in (note or ""):
                    n_time += 1
                key = (note or "").split("（")[0]
                report.unit_conversions[key] += 1
            elif kind == "suspect":
                notes.append("")
                suspects.append(note or "")
                key = (note or "").split("，")[0]
                report.unit_suspects[key] += 1
            else:
                notes.append("")
                suspects.append("")
        df["_raw_score"] = raw
        df["成绩"] = converted
        df["_conv_note"] = notes
        df["_suspect_note"] = suspects
        report.time_parsed = n_time

    # ---- 测试时间：统一格式（Excel 序列号 / 文本 / 时间戳 → YYYY-MM-DD HH:MM:SS）----
    if "测试时间" in df.columns:
        parsed, stat = parse_datetime_series(df["测试时间"])
        df["测试时间"] = parsed
        # 累加而不是覆盖——每个文件都会调用一次本函数
        # 注意：stat 里既有计数（int）也有标记（str，如 fast_path），要分开处理
        for k, v in stat.items():
            if isinstance(v, bool) or not isinstance(v, (int, float)):
                report.time_stat[k] = v
            else:
                report.time_stat[k] = report.time_stat.get(k, 0) + v

    return df


def guess_score_column(df, item, tpl):
    """在一堆杂乱列名里找出「成绩」列。

    学校的成绩表里，这一列可能叫：
        成绩 / 次数 / 结果 / 分数
        成绩(厘米) / 肺活量(毫升) / 坐位体前屈(厘米)

    共同点：要么是通用词，要么列名里带着项目名。
    找不到就返回 None（说明这个文件可能真不是成绩表）。
    """
    generic = ("成绩", "次数", "结果", "分数", "实测值", "测试值", "测试成绩")
    item_norms = set()
    if item:
        for a in [item] + list((tpl.standard_items.get(item) or {}).get("aliases") or []):
            na = norm_name(a)
            if na and len(na) >= 2:
                item_norms.add(na)

    cands = []
    for c in df.columns:
        nc = norm_name(c)
        if not nc or nc.startswith("_"):
            continue
        if nc in generic or nc.startswith("成绩") or nc.startswith("次数"):
            cands.append((c, 100))
        elif nc in item_norms:
            cands.append((c, 90))
        elif any(n in nc for n in item_norms):
            cands.append((c, 70))
        elif any(nc in n for n in item_norms):
            cands.append((c, 50))

    if not cands:
        return None
    cands.sort(key=lambda x: -x[1])
    return cands[0][0]


def ingest_file(path, tpl, report=None, source_row_base=2):
    """接入单个文件：读取 → 定位表头 → 认项目 → 猜成绩列 → 映射 → 规范化。

    ★ 顺序很关键：
      必须先「认项目、猜成绩列」，再调 map_columns。
      因为 map_columns 会把认不出的列**丢掉**，
      而学校的表里成绩列叫「次数」「肺活量(毫升)」这种，
      不先改名的话，映射阶段就被丢掉了 —— 表现出来就是
      「这个文件没有成绩，是名册」，然后整份数据被跳过。
    """
    report = report or IngestReport()
    df = read_excel_any(path)

    df.columns = [str(c).strip() for c in df.columns]
    df = df.loc[:, [c for c in df.columns if c != ""]]

    # ① 表头可能不在第 1 行（上面有一行大标题）
    df, hdr_row = locate_header(df)
    if hdr_row:
        report.errors.append(
            "%s：表头在第 %d 行（上面有标题行），已自动跳过"
            % (os.path.basename(path), hdr_row + 1))

    base = os.path.basename(path)
    item, gender = item_from_filename(path, tpl)

    # ② 表里没有「测试项」列 → 用文件名补
    if "测试项" not in df.columns and item:
        df["测试项"] = item
        report.errors.append("%s：无「测试项」列，按文件名推断为「%s」" % (base, item))
    # ③ 表里没有「性别」列 → 用文件名补（男子/女子）
    if "性别" not in df.columns and gender:
        df["性别"] = gender
        report.errors.append("%s：无「性别」列，按文件名推断为「%s」" % (base, gender))
    # ④ 表里没有「成绩」列 → 猜一个（次数 / 肺活量(毫升) / 成绩(厘米)）
    if "成绩" not in df.columns and item:
        col = guess_score_column(df, item, tpl)
        if col:
            df = df.rename(columns={col: "成绩"})
            report.errors.append("%s：成绩列名为「%s」，已按项目推断为「成绩」"
                                 % (base, col))

    df = map_columns(df, tpl, report)

    df["_source_file"] = base
    df["_source_row"] = range(source_row_base, source_row_base + len(df))

    df = normalize_values(df, tpl, report)

    report.files.append(path)
    report.rows_in += len(df)
    return df, report


def ingest_dir(raw_dir, tpl=None, pattern_exts=(".xls", ".xlsx", ".csv")):
    """接入整个目录下的所有数据文件。返回 (合并后的 DataFrame, report)。"""
    import glob

    tpl = tpl or load_templates()
    report = IngestReport()

    # ★ 递归查找会把**子目录里的所有批次**一起读进来。
    #   实测踩过：不小心指向 data\raw（而不是 data\raw\某个批次），
    #   结果把几个批次合并，学生数从 3753 变成 7514 —— 而且不报错，
    #   看起来像正常运行，只有对数字才发现不对。
    #
    #   所以先看一层：如果目录下面还有子目录装着表格，
    #   说明这里是个"批次集合"，不能直接当数据目录用。
    subs = []
    for name in sorted(os.listdir(raw_dir)):
        d = os.path.join(raw_dir, name)
        if not os.path.isdir(d):
            continue
        for ext in pattern_exts:
            if glob.glob(os.path.join(d, "**", "*" + ext), recursive=True):
                subs.append(name)
                break
    if subs:
        raise ValueError(
            "这个目录下面还有 %d 个子目录装着数据：%s\n"
            "  递归读取会把多个批次混在一起，学生数会翻倍且不报错。\n"
            "  请指到具体批次，例如：%s"
            % (len(subs), "、".join(subs[:6]),
               os.path.join(raw_dir, subs[0])))

    files = []
    for ext in pattern_exts:
        files += glob.glob(os.path.join(raw_dir, "**", "*" + ext), recursive=True)
    files = sorted(set(files))

    # ★ 跳过 Excel 打开文件时生成的临时锁文件（~$开头）。
    #   学校里发出的压缩包经常带着这些 —— 直接读会报 Permission denied。
    skipped = [f for f in files if os.path.basename(f).startswith("~$")]
    if skipped:
        files = [f for f in files if not os.path.basename(f).startswith("~$")]
        report.errors.append(
            "跳过 %d 个 Excel 临时锁文件（~$ 开头）：%s"
            % (len(skipped), "、".join(os.path.basename(f) for f in skipped)))

    # ★ 名册文件（学号/姓名/性别/班级，没有成绩）不能当数据文件读，
    #   但它有用：可以给缺性别的成绩文件补性别。这里先记下来。
    roster_files = [f for f in files if is_roster_file(f, tpl)]
    data_files = [f for f in files if f not in roster_files]
    if roster_files:
        report.errors.append(
            "识别为名册文件（不含成绩，跳过）：%s"
            % "、".join(os.path.basename(f) for f in roster_files))
        files = data_files

    if not files:
        raise FileNotFoundError(
            "在 %s 下没找到数据文件（支持 %s）" % (raw_dir, "、".join(pattern_exts)))

    frames = []
    for f in files:
        try:
            df, _ = ingest_file(f, tpl, report)
            frames.append(df)
        except Exception as e:
            report.errors.append("读取失败 %s：%s" % (os.path.basename(f), e))

    if not frames:
        raise RuntimeError("所有文件都读取失败")

    long = pd.concat(frames, ignore_index=True)

    # ================================================================
    #  ★ 补缺失的测试日期
    # ================================================================
    #  真实学校的导出里，有些文件根本没有「测试日期」列：
    #      肺活量.xlsx      序号/学号/姓名/性别/肺活量(毫升)/备注
    #      男子引体向上.xlsx  序号/学号/姓名/班级/次数/备注
    #  而另外几个文件有日期。合并后，这些没日期的记录日期为空，
    #  会被当成**另一次体测** —— 同一个学号于是拆成两行，
    #  每行只带一半项目，权重都不够，全部评成「无法评定」。
    #
    #  规则：只补「整个文件都没有时间列」的那些文件。
    #       这是明确信号：那一列压根不存在，不是「某次体测忘了填日期」。
    #       有日期列但个别单元格空着的，不补（可能是真的缺记录）。
    #       用本批出现最多的日期补，并写进报告。
    #
    #  ★ 列名注意：别名映射之后标准字段叫「测试时间」，不是「测试日期」。
    #   第一版写成 "测试日期" 所以整段静默跳过，看起来像没生效。
    #
    #  ★ 第一版的规则是「整批只有一个日期才补」，也失败了：
    #   这批数据里有 3 个日期（10-08 / 10-09 / Excel 序列号 45593 换算出的 10-28），
    #   规则不触发。但真正要补的是「整个文件没有日期列」这种情况，
    #   跟整批有几个日期无关。
    if "测试时间" in long.columns:
        ts = long["测试时间"].astype("string").fillna("").str.strip()
        nonempty = ts[ts != ""]
        if len(nonempty):
            all_empty = long.assign(_ts=ts).groupby("_source_file")["_ts"].agg(
                lambda s: bool((s == "").all()))
            empty_files = [f for f, flag in all_empty.items() if flag]
            if empty_files:
                the_date = nonempty.mode().iloc[0]
                mask = long["_source_file"].isin(empty_files)
                long.loc[mask, "测试时间"] = the_date
                report.errors.append(
                    "%s 没有「测试日期」列，%d 条记录已补成 %s（本批主要日期）"
                    % ("、".join(empty_files), int(mask.sum()), the_date))

    report.rows_out = len(long)
    return long, report


# ================================================================
#  命令行：单文件/整目录接入测试
# ================================================================
if __name__ == "__main__":
    import sys
    import argparse

    ap = argparse.ArgumentParser(description="模板化数据接入")
    ap.add_argument("--dir", help="数据目录")
    ap.add_argument("--in", dest="inp", help="单个文件（仅查看列映射，不合并）")
    ap.add_argument("--out", help="输出 CSV 路径（可选）")
    args = ap.parse_args()

    try:
        tpl = load_templates()
        print("模板目录：%s" % tpl.dir)
        print("标准字段：%s" % "、".join(tpl.field_names))
        print("必需字段：%s" % "、".join(tpl.required_fields))
        print("标准项目：%d 个" % len(tpl.standard_items))
        print()

        if args.dir:
            long, rep = ingest_dir(args.dir, tpl)
            print(rep.summary())
            if args.out:
                long.to_csv(args.out, index=False, encoding="utf-8-sig")
                print("\n已写入：%s" % args.out)
            else:
                print("\n前 3 行预览：")
                print(long.head(3).to_string())
        elif args.inp:
            df, rep = ingest_file(args.inp, tpl)
            print(rep.summary())
            print("\n前 5 行：")
            print(df.head(5).to_string())
        else:
            print("请给 --dir 或 --in")
    except Exception as e:
        print("× %s" % e)
        sys.exit(1)
