# -*- coding: utf-8 -*-
r"""
s0 · 数据脱敏（在一切处理之前先跑这个）

老师给的原始体测数据含身份证号、真实姓名，属于敏感个人信息。
本脚本在【本地】去掉这些信息，输出可安全用于开发的脱敏版本。

脱敏规则：
  · 身份证 / 手机 / 住址 / 邮箱 / 籍贯 / 银行卡  →  整列删除
  · 姓名  →  保留姓 + 星号（张三 → 张*，欧阳修 → 欧**）
  · 学号  →  HMAC-SHA256(随机盐, 学号)，取前 12 位，前缀 S（唯一、可关联、不可逆）
  · 其余字段原样保留

【为什么用固定盐】
  盐固定 = 同一个学号在任何文件、任何批次都得同一个哈希
  → 2026 上半年和下半年的数据能对上，纵向趋势才做得出来
  盐变了 = 同一学生在两次数据里变成两个人，历史全断

【两种模式】
  单文件：
    python src\s0_anonymize.py --in "原始.xlsx" --out "data\raw\anon.xlsx"
  整个文件夹（推荐，按项目分文件的数据用这个）：
    python src\s0_anonymize.py --dir "原始文件夹" --out-dir "data\raw\anon_2026H1"
  只查列名不处理：
    加 --dry-run

【脱敏后自检】
  写完之后会自动回读输出文件，检查：
    · 还有没有残留的 15-18 位纯数字（疑似身份证号）
    · 姓名是不是都打码了（每个非空姓名都应以 * 结尾）
    · 学号是不是都是 S + 12 位十六进制
  自检不通过会明确报出来，不会静默通过。

【安全提醒】
  · 只读原始文件，不修改它
  · 不生成"哈希→学号"映射表（不可逆才安全）
  · 原始文件勿上传、勿放云同步目录
"""

import sys
import os
import re
import glob
import hashlib
import hmac
import secrets
import argparse

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "libs"))
import pandas as pd

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
DIR_OUT = os.path.join(BASE, "output")

# ★ 盐文件：首次运行自动生成 32 字节随机盐，存在本地，不进 git
#   为什么要随机长盐：
#     若「学号」列实际上是身份证号（18 位），其取值空间有限
#     （地区码 × 生日 × 顺序码），盐太短或泄露都能被暴力枚举反推。
#     32 字节随机盐 + HMAC，实际不可破解。
#   为什么盐要固定（存在文件里而不是每次随机）：
#     同一学生在不同批次必须得到同一个哈希，否则纵向趋势就断了。
SALT_FILE = os.path.join(BASE, "data", ".anon_salt")


def load_salt():
    """读取或首次生成盐。丢了它就再也对不上历史数据，请备份。"""
    if os.path.exists(SALT_FILE):
        with open(SALT_FILE, "r", encoding="utf-8") as fp:
            s = fp.read().strip()
        if s:
            return s.encode("utf-8")
    salt = secrets.token_hex(32)
    os.makedirs(os.path.dirname(SALT_FILE), exist_ok=True)
    with open(SALT_FILE, "w", encoding="utf-8") as fp:
        fp.write(salt)
    print("** 已生成新的脱敏盐: %s（请备份，勿上传）**" % SALT_FILE)
    return salt.encode("utf-8")

SENSITIVE_DROP = [
    "身份证", "证件", "idcard", "id_card", "identity",
    "手机", "电话", "联系方式", "mobile", "phone",
    "住址", "地址", "家庭住址", "address",
    "邮箱", "email", "籍贯", "政治面貌", "银行卡", "卡号",
]
NAME_KEYWORDS = ["姓名", "name", "学生姓名"]
SID_KEYWORDS  = ["学号", "student_id", "studentid", "学号/工号", "编号"]


def mask_name(s):
    s = str(s).strip()
    if not s or s.lower() == "nan":
        return ""
    return s if len(s) == 1 else s[0] + "*" * (len(s) - 1)


_SALT = None


def hash_id(s):
    """学号/身份证 -> 稳定哈希 ID（HMAC-SHA256，不可逆）"""
    global _SALT
    if _SALT is None:
        _SALT = load_salt()
    s = str(s).strip()
    if not s or s.lower() == "nan":
        return ""
    h = hmac.new(_SALT, s.encode("utf-8"), hashlib.sha256).hexdigest()
    return "S" + h[:12].upper()


def find_col(cols, keywords):
    hits = []
    for c in cols:
        cs = str(c).strip().lower().replace(" ", "").replace("_", "")
        for kw in keywords:
            if kw.lower() in cs:
                hits.append(c)
                break
    return hits


def read_any(path):
    ext = os.path.splitext(path)[1].lower()
    engine = "xlrd" if ext == ".xls" else "openpyxl"
    return pd.read_excel(path, engine=engine)


def anonymize_df(df, sid_map):
    """脱敏一个 DataFrame；sid_map 用来记录 原学号->哈希，做一致性校验"""
    out = df.copy()

    drop = find_col(out.columns, SENSITIVE_DROP)
    if drop:
        out = out.drop(columns=drop)

    for c in find_col(out.columns, NAME_KEYWORDS):
        out[c] = out[c].map(mask_name)

    sid_cols = find_col(out.columns, SID_KEYWORDS)
    for c in sid_cols:
        raw_ids = out[c].tolist()
        hashed = [hash_id(x) for x in raw_ids]
        for r_, h_ in zip(raw_ids, hashed):
            rs = str(r_).strip()
            if rs and rs.lower() != "nan":
                sid_map.setdefault(rs, set()).add(h_)
        out[c] = hashed

    return out, drop, sid_cols


def report_df(path, df, out, drop, sid_cols):
    print("  %-26s %4d 行 → %4d 行 × %2d 列" % (
        os.path.basename(path), len(df), len(out), len(out.columns)))
    if drop:
        print("      删除列: %s" % ", ".join(map(str, drop)))
    if not sid_cols:
        print("      [!] 没找到学号列，无法哈希")


# ================================================================
#  脱敏后自检
# ================================================================
ID15_18 = re.compile(r"^\d{15,18}$")
HASH_RE = re.compile(r"^S[0-9A-F]{12}$")
NAME_OK = re.compile(r"^([^*]+\*+)?$")       # 空 或 "字+星号"


def verify_one(path, sid_cols):
    """回读一个脱敏后的文件，检查是否还有残留的个人信息。

    返回 (问题列表, 统计字典)。问题列表为空表示通过。
    """
    problems = []
    stat = {"rows": 0, "numeric_like_id": 0, "unmasked_name": 0,
            "bad_hash": 0, "checked_cols": []}

    try:
        ext = os.path.splitext(path)[1].lower()
        df = pd.read_excel(path, engine="xlrd" if ext == ".xls" else "openpyxl")
    except Exception as e:
        return ["读取失败：%s" % e], stat

    stat["rows"] = len(df)

    # ① 整表扫描：有没有 15-18 位纯数字（疑似身份证/手机号残留）
    for c in df.columns:
        s = df[c].dropna().astype(str).str.strip()
        if not len(s):
            continue
        hit = s.str.match(ID15_18)
        n = int(hit.sum())
        if n:
            stat["numeric_like_id"] += n
            problems.append("列「%s」有 %d 个 15-18 位纯数字（疑似身份证/长号码残留）"
                            % (c, n))
        stat["checked_cols"].append(str(c))

    # ② 姓名列：每个非空值都应以 * 结尾
    for c in find_col(df.columns, NAME_KEYWORDS):
        s = df[c].fillna("").astype(str).str.strip()
        bad = s[~s.str.match(NAME_OK)]
        n = int(len(bad))
        if n:
            stat["unmasked_name"] += n
            problems.append("列「%s」有 %d 个姓名没有打码" % (c, n))

    # ③ 学号列：必须是 S + 12 位十六进制（或空）
    for c in sid_cols:
        if c not in df.columns:
            continue
        s = df[c].fillna("").astype(str).str.strip()
        nonempty = s[s != ""]
        bad = nonempty[~nonempty.str.match(HASH_RE)]
        n = int(len(bad))
        if n:
            stat["bad_hash"] += n
            problems.append("列「%s」有 %d 个值不是哈希格式" % (c, n))

    return problems, stat


def verify_dir(outdir, n_files):
    """检查输出目录里的所有文件"""
    files = sorted(glob.glob(os.path.join(outdir, "**", "*.xls*"), recursive=True))
    print("\n【脱敏自检】共 %d 个文件（源文件 %d 个）" % (len(files), n_files))
    if len(files) != n_files:
        print("  [!] 输出文件数 %d ≠ 源文件数 %d（可能有读取失败或被跳过）"
              % (len(files), n_files))

    problems_total = []
    rows_total = 0
    for f in files:
        problems, stat = verify_one(f, SID_KEYWORDS)
        rows_total += stat["rows"]
        if problems:
            problems_total.append((os.path.basename(f), problems))

    if problems_total:
        print("  × 发现 %d 个文件有问题：" % len(problems_total))
        for name, ps in problems_total[:20]:
            print("     %s" % name)
            for p in ps:
                print("       - %s" % p)
        return False, rows_total, problems_total
    else:
        print("  √ 全部通过（%d 个文件 / %d 行）" % (len(files), rows_total))
        print("    · 无 15-18 位纯数字残留")
        print("    · 姓名全部已打码")
        print("    · 学号全部为哈希格式")
        return True, rows_total, []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default=None, help="单个原始文件")
    ap.add_argument("--out", dest="out", default=None, help="单个输出文件")
    ap.add_argument("--dir", dest="indir", default=None, help="原始文件夹（批量）")
    ap.add_argument("--out-dir", dest="outdir", default=None, help="批量输出文件夹")
    ap.add_argument("--dry-run", action="store_true", help="只看列名")
    args = ap.parse_args()

    sid_map = {}          # 原学号 -> {哈希}

    # ---------- 批量模式 ----------
    if args.indir:
        files = sorted(glob.glob(os.path.join(args.indir, "**", "*.xls*"), recursive=True))
        if not files:
            print("× %s 下没找到 Excel 文件" % args.indir)
            return 1
        outdir = args.outdir or os.path.join(BASE, "data", "raw", "anon")
        os.makedirs(outdir, exist_ok=True)

        print("批量模式：%d 个文件\n" % len(files))
        if args.dry_run:
            for f in files:
                try:
                    df = read_any(f)
                except Exception as e:
                    print("  %-26s 读取失败: %s" % (os.path.basename(f), e))
                    continue
                print("  %s" % os.path.basename(f))
                print("    列: %s" % list(df.columns))
                print("    删除: %s | 姓名: %s | 学号: %s" % (
                    find_col(df.columns, SENSITIVE_DROP) or "无",
                    find_col(df.columns, NAME_KEYWORDS) or "无",
                    find_col(df.columns, SID_KEYWORDS) or "无"))
            print("\n（--dry-run，未写文件）")
            return 0

        total_rows = 0
        failed = 0
        written = set()
        collisions = []
        for f in files:
            try:
                df = read_any(f)
            except Exception as e:
                failed += 1
                print("  %-26s 读取失败: %s" % (os.path.basename(f), e))
                continue
            out, drop, sid_cols = anonymize_df(df, sid_map)
            # 打批次标记（父目录名），便于追溯数据来源
            out.insert(0, "_batch", os.path.basename(os.path.dirname(f)))
            total_rows += len(out)
            base = os.path.splitext(os.path.basename(f))[0]
            dst_base = base + ".xlsx"
            dst = os.path.join(outdir, dst_base)
            # 同名冲突检测：不同子目录下的同名文件会互相覆盖
            if os.path.exists(dst) and dst_base in written:
                print("      [!] 同名文件将覆盖：%s（来自 %s）"
                      % (dst_base, os.path.basename(os.path.dirname(f))))
                collisions.append(dst_base)
            written.add(dst_base)
            out.to_excel(dst, index=False, engine="openpyxl")
            report_df(f, df, out, drop, sid_cols)

        # ---- 哈希一致性校验 ----
        print("\n【哈希一致性校验】")
        conflict = {k: v for k, v in sid_map.items() if len(v) > 1}
        hash_to_raw = {}
        for raw, hs in sid_map.items():
            for h in hs:
                hash_to_raw.setdefault(h, set()).add(raw)
        hash_collision = {h: v for h, v in hash_to_raw.items() if len(v) > 1}

        if conflict:
            print("  × 有 %d 个原学号对应多个哈希（不该发生，说明盐变了）"
                  % len(conflict))
        if hash_collision:
            print("  × 有 %d 个哈希对应多个原学号（哈希碰撞，极罕见）"
                  % len(hash_collision))
        if not conflict and not hash_collision:
            print("  √ 原学号 %d 个 → 哈希 %d 个（一对一，无冲突）"
                  % (len(sid_map), len(hash_to_raw)))
        if collisions:
            print("  [!] 有 %d 个输出文件名冲突：%s" % (len(collisions), collisions[:5]))

        # ---- 脱敏自检 ----
        ok, verify_rows, verify_problems = verify_dir(outdir, len(files) - failed)

        # ---- 写报告 ----
        os.makedirs(DIR_OUT, exist_ok=True)
        rp = os.path.join(DIR_OUT, "anonymize_report.txt")
        R = []
        R.append("=" * 64)
        R.append("脱敏报告")
        R.append("=" * 64)
        R.append("输出目录：%s" % outdir)
        R.append("源目录：  %s" % args.indir)
        R.append("源文件数：%d（读取失败 %d）" % (len(files), failed))
        R.append("输出行数：%d" % verify_rows)
        R.append("盐文件：  %s" % SALT_FILE)
        R.append("")
        R.append("【哈希一致性】%s" % ("通过" if not conflict and not hash_collision else "失败"))
        R.append("  原学号 %d 个 / 哈希 %d 个" % (len(sid_map), len(hash_to_raw)))
        R.append("")
        R.append("【脱敏自检】%s" % ("通过" if ok else "未通过"))
        if ok:
            R.append("  · 无 15-18 位纯数字残留")
            R.append("  · 姓名全部已打码")
            R.append("  · 学号全部为哈希格式")
        else:
            for name, ps in verify_problems[:30]:
                R.append("  %s" % name)
                for p in ps:
                    R.append("    - %s" % p)
        if collisions:
            R.append("")
            R.append("【文件名冲突】%s" % collisions)
        R.append("")
        R.append("【下一步】")
        R.append('  $env:FITNESS_RAW_DIR = "%s"' % outdir)
        R.append("  python src\\agent1.py")
        with open(rp, "w", encoding="utf-8") as fp:
            fp.write("\n".join(R))
        print("\n已写入脱敏报告: %s" % rp)

        print("\n√ 合计 %d 行 → %s" % (total_rows, outdir))
        print("\n【下一步】")
        print('  $env:FITNESS_RAW_DIR = "%s"' % outdir)
        print("  python src\\agent1.py")
        return 0 if (ok and not conflict) else 2

    # ---------- 单文件模式 ----------
    if not args.inp:
        print("× 请给 --in（单文件）或 --dir（批量）")
        return 1
    if not os.path.exists(args.inp):
        print("× 文件不存在:", args.inp)
        return 1

    df = read_any(args.inp)
    print("读取:", args.inp)
    print("形状: %d 行 × %d 列\n" % df.shape)
    print("【列名清单】")
    for i, c in enumerate(df.columns, 1):
        is_sens = bool(find_col([c], SENSITIVE_DROP))
        is_name = bool(find_col([c], NAME_KEYWORDS))
        is_sid  = bool(find_col([c], SID_KEYWORDS))
        tag = ""
        if is_sens:
            tag = "  ← 删除（敏感）"
        elif is_name:
            tag = "  ← 脱敏（姓名）"
        elif is_sid:
            tag = "  ← 哈希（学号）"
        # 敏感/姓名/学号列不打印示例值，避免把真实信息输出到日志或对话
        if is_sens or is_name or is_sid:
            sample = "[已隐藏]"
        else:
            vals = df[c].dropna().head(2).tolist()
            sample = str(vals)[:40]
        print("  %2d. %-20s 示例=%s%s" % (i, c, sample, tag))

    if args.dry_run:
        print("\n（--dry-run，未写文件）")
        return 0

    out_path = args.out or os.path.join(
        BASE, "data", "raw",
        "anon_" + os.path.splitext(os.path.basename(args.inp))[0] + ".xlsx")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out, drop, sid_cols = anonymize_df(df, sid_map)
    out.to_excel(out_path, index=False, engine="openpyxl")
    print()
    print("[删除] %s" % (drop or "无"))
    print("[哈希] %s" % (sid_cols or "无"))
    print("\n√ 已写入: %s" % out_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())