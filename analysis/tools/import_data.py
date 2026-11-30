# -*- coding: utf-8 -*-
r"""
导入数据 · 给不懂代码的人用的入口

================================================================
要解决的问题
================================================================
原来的用法是：

    $env:FITNESS_RAW_DIR = "<项目目录>\data\raw\anon_2026H1_latest"
    D:\PYTHON\python.exe src\agent0_router.py "全流程跑一遍"

这对开发者没问题，对普通人（从 U 盘 / 微信 / QQ 拿到一堆 Excel 的老师）完全不可用。

本工具做三件事：
    ① 能拖、能选 —— 把文件或文件夹交给它就行
    ② 自动认   —— 自己判断哪些是体测数据、哪些是没用的（图片/说明文档）
    ③ 自动脱敏 —— 发现身份证/手机号就自动脱敏，不问

================================================================
为什么脱敏必须自动做
================================================================
普通人不知道"脱敏"是什么，也不该让他决定。
如果他从微信收到的是带真实姓名和身份证的原始表，
一路跑下来结果里就全是真实个人信息 —— 一旦发给别人就是事故。

所以这里的策略是：**默认脱敏，不问**。
宁可多一步让数据变成哈希，也不让真实身份证号出现在分析结果里。

================================================================
入口
================================================================
    双击「导入体测数据.bat」        → 开窗口，点按钮选
    把文件/文件夹拖到 .bat 上       → 直接导入

不用命令行，不用设环境变量。
================================================================
"""

import os
import re
import sys
import time
import json
import shutil
import zipfile
import threading
import subprocess
import traceback

# 项目根目录：优先读环境变量，否则从本文件位置推导
# （src/ 和 tools/ 都在项目根的一级子目录下，所以取两级 dirname）
BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "src")
TOOLS = os.path.join(BASE, "tools")
IMPORT_ROOT = os.path.join(BASE, "data", "raw")

EXTS = {".xls", ".xlsx", ".csv"}
ARCHIVES = {".zip"}
SENSITIVE_HINTS = ["身份证", "证件号", "手机号", "手机", "电话", "联系方式",
                   "住址", "地址", "邮箱", "银行卡", "学号"]


# ================================================================
#  工具函数
# ================================================================
def python_exe():
    """用当前解释器（哪个 Python 跑的它，就用哪个）"""
    return sys.executable


def human_size(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return "%.0f %s" % (n, unit)
        n /= 1024.0
    return "%.1f TB" % n


def unique_dir(base, tag="import"):
    """建一个不会撞名的目录：import_20261124_153012"""
    stamp = time.strftime("%Y%m%d_%H%M%S")
    d = os.path.join(base, "%s_%s" % (tag, stamp))
    i = 1
    while os.path.exists(d):
        d = os.path.join(base, "%s_%s_%d" % (tag, stamp, i))
        i += 1
    os.makedirs(d, exist_ok=True)
    return d


# ================================================================
#  ① 收集文件
# ================================================================
def collect(paths, log=print):
    """把用户给的文件/文件夹展开成「要导入的文件列表」。

    能处理：
      · 单个 Excel/CSV 文件
      · 文件夹（递归扫描，多深都行）
      · .zip 压缩包（微信/QQ 收到的常见形式）
      · 混在里面的图片、PDF、说明文档 —— 自动跳过并告知

    返回 (待导入文件列表, 解压出来的临时目录列表)
    """
    files = []
    tmp_dirs = []
    skipped = []

    # 先清掉上一次解压留下的临时目录。
    # 不清理的话，每导入一次带 zip 的包就在 .tmp 下留一份解压内容，
    # 用久了会堆成几百兆。文件已经复制进导入目录了，临时副本可以删。
    tmp_root = os.path.join(BASE, ".tmp")
    if os.path.isdir(tmp_root):
        for d in os.listdir(tmp_root):
            if d.startswith("unzip_"):
                try:
                    shutil.rmtree(os.path.join(tmp_root, d))
                except OSError:
                    pass

    def take(p, depth=0):
        if depth > 6:
            log("  [!] 目录嵌套太深，跳过：%s" % p)
            return
        if os.path.isdir(p):
            try:
                entries = sorted(os.listdir(p))
            except PermissionError:
                log("  [!] 没权限读：%s" % p)
                return
            for e in entries:
                take(os.path.join(p, e), depth + 1)
            return

        ext = os.path.splitext(p)[1].lower()
        if ext in EXTS:
            files.append(p)
        elif ext in ARCHIVES:
            out = unique_dir(os.path.join(BASE, ".tmp"), "unzip")
            tmp_dirs.append(out)
            try:
                with zipfile.ZipFile(p) as z:
                    # 防路径穿越（zip slip）
                    for m in z.namelist():
                        if ".." in m or m.startswith(("/", "\\")):
                            continue
                        z.extract(m, out)
                log("  解压：%s" % os.path.basename(p))
                take(out, depth + 1)
            except Exception as e:
                log("  [!] 解压失败 %s：%s" % (os.path.basename(p), e))
        elif ext in (".rar", ".7z"):
            skipped.append((p, "压缩格式 .%s 需要先手动解压（本机没装解压工具）"
                            % ext.lstrip(".")))
        else:
            skipped.append((p, "不是表格文件"))

    for p in paths:
        take(p)

    return files, tmp_dirs, skipped


# ================================================================
#  ② 识别：这是不是体测数据、有没有敏感列
# ================================================================
def probe(path):
    """读表头判断这个文件是什么。

    返回 dict：
        ok        能不能当体测数据用
        cols      识别到的列
        sensitive 含敏感列名列表（含"学号"不算敏感，它本来就要用）
        reason    不能用的原因
    """
    info = {"ok": False, "cols": [], "sensitive": [], "reason": "", "rows": 0}

    # ---- 防呆：不要把系统自己的输出当成输入 ----
    # 实测踩过：把 output 文件夹一起拖进来，结果把「待审核_记录明细.xlsx」
    # 当成原始数据又分析了一遍，产出完全是垃圾。
    abs_p = os.path.abspath(path).lower()
    if os.sep + "output" + os.sep in abs_p:
        info["reason"] = "这是系统自己的输出文件，不能当输入"
        return info
    base_name = os.path.basename(path).lower()
    for bad in ("待审核_记录明细", "clean_long", "clean_wide"):
        if base_name.startswith(bad):
            info["reason"] = "这是系统自己生成的文件，不能当输入"
            return info

    try:
        sys.path.insert(0, os.path.join(BASE, "libs"))
        sys.path.insert(0, SRC)
        import ingest

        df = ingest.read_excel_any(path)
        info["rows"] = len(df)
        cols = [str(c).strip() for c in df.columns]
        info["cols"] = cols

        # 内部列是清洗产物的标志，出现就说明拿错文件了
        INTERNAL = ("_source_file", "_source_row", "_raw_score", "_conv_note",
                    "问题详情", "警告详情", "人工审核结论", "原始成绩", "换算说明")
        if any(c in cols for c in INTERNAL):
            info["reason"] = "这是已处理过的结果文件，不是原始导出表"
            return info

        # 敏感列：身份证/手机/住址这类，不含"学号""姓名"
        PRIVATE = ["身份证", "证件号", "手机", "电话", "联系方式",
                   "住址", "地址", "邮箱", "银行卡", "户籍"]
        info["sensitive"] = [c for c in cols if any(k in c for k in PRIVATE)]

        # 判断是否体测数据：走真正的映射逻辑，看关键字段齐不齐
        tpl = ingest.load_templates()
        rep = ingest.IngestReport()
        df2 = df.copy()
        df2.columns = cols
        mapped = ingest.map_columns(df2, tpl, rep)
        need = {"学号", "测试项", "成绩"}
        got = set(mapped.columns)
        missing = need - got
        if missing:
            info["reason"] = "缺少关键列：%s（识别到的列：%s）" % (
                "、".join(sorted(missing)), "、".join(cols[:8]))
        else:
            info["ok"] = True
    except Exception as e:
        info["reason"] = "读不了：%s" % str(e)[:80]
    return info


# ================================================================
#  ③ 导入
# ================================================================
def copy_in(files, dest, log=print):
    """把文件复制到导入目录，重名自动加序号"""
    used = {}
    out = []
    for f in files:
        name = os.path.basename(f)
        if name in used:
            used[name] += 1
            stem, ext = os.path.splitext(name)
            name = "%s_%d%s" % (stem, used[name], ext)
        else:
            used[name] = 0
        target = os.path.join(dest, name)
        try:
            shutil.copy2(f, target)
            out.append(target)
        except Exception as e:
            log("  [!] 复制失败 %s：%s" % (name, e))
    return out


# ================================================================
#  ④ 脱敏
# ================================================================
def anonymize(src_dir, log=print):
    """调用已有的脱敏脚本。失败就返回 False，由调用方决定怎么办。"""
    script = os.path.join(SRC, "s0_anonymize.py")
    if not os.path.exists(script):
        log("  [!] 找不到脱敏脚本，跳过")
        return False, ""
    out_dir = src_dir.rstrip("\\/") + "_anon"
    try:
        r = subprocess.run(
            [python_exe(), script, "--dir", src_dir, "--out-dir", out_dir],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        if r.returncode == 0 and os.path.isdir(out_dir):
            log("  已脱敏 → %s" % os.path.basename(out_dir))
            return True, out_dir
        # 自检不通过时返回码 2，这是有意义的告警
        tail = (r.stderr or r.stdout or "").strip().splitlines()[-4:]
        log("  [!] 脱敏未完成（返回值 %d）" % r.returncode)
        for line in tail:
            log("      %s" % line)
        return False, ""
    except Exception as e:
        log("  [!] 脱敏出错：%s" % e)
        return False, ""


# ================================================================
#  ⑤ 跑分析
# ================================================================
def run_pipeline(data_dir, log=print, with_report=True):
    """跑全流程。返回 (成功, 产出目录)"""
    router = os.path.join(SRC, "agent0_router.py")
    if not os.path.exists(router):
        log("  [!] 找不到 agent0_router.py")
        return False, ""

    env = {**os.environ,
           "PYTHONIOENCODING": "utf-8",
           "FITNESS_RAW_DIR": data_dir}
    cmd = [python_exe(), router, "全流程跑一遍"]
    log("  清洗 → 评分 → 趋势 → 待审核 → 方案 → 图表 → 报告")
    log("  （数据量大时可能要一分钟左右，请稍等）")
    try:
        r = subprocess.run(cmd, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", env=env)
        if r.returncode == 0:
            log("  √ 分析完成")
            return True, os.path.join(BASE, "output")
        log("  [!] 分析失败（返回值 %d）" % r.returncode)
        for line in (r.stderr or r.stdout or "").strip().splitlines()[-6:]:
            log("      %s" % line)
        return False, ""
    except Exception as e:
        log("  [!] 分析出错：%s" % e)
        return False, ""


def import_and_run(good_infos, log=print):
    """导入 + 必要时脱敏 + 跑分析。GUI 和命令行共用这一条路径。

    ★ 为什么必须共用
      ---------------------------------------------------------------
      第一版把「检测敏感字段」写在 GUI 里，命令行分支直接跑分析，
      结果命令行导入带身份证的表时**完全没脱敏**。
      两条入口两份逻辑，迟早会分叉 —— 而且分叉的正好是安全逻辑。

    good_infos: [{"path": 路径, "info": probe() 的结果}, ...]
    返回 (成功: bool, 说明: str)
    """
    dest = unique_dir(IMPORT_ROOT)
    log("① 建立导入目录：%s" % os.path.basename(dest))
    copy_in([f["path"] for f in good_infos], dest, log)

    # ---- 敏感字段检查（在跑分析之前，绝不能在之后）----
    sens = set()
    for f in good_infos:
        sens.update(f["info"].get("sensitive") or [])

    data_dir = dest
    if sens:
        log("② 发现敏感字段：%s" % "、".join(sorted(sens)))
        log("   自动脱敏中（身份证/手机号会被删除，姓名打码，学号转哈希）……")
        ok, anon_dir = anonymize(dest, log)
        if not ok:
            drop_if_empty(dest)
            log("   × 脱敏失败，为了不泄露真实个人信息，停止处理。")
            return False, ("数据里含 %s，但脱敏没成功。\n\n"
                           "为了不让真实个人信息进入分析结果，这里停住了。"
                           % "、".join(sorted(sens)))
        data_dir = anon_dir
        log("   脱敏后的数据在：%s" % os.path.basename(anon_dir))
    else:
        log("② 没有发现身份证/手机号等敏感字段，直接使用。")

    # ---- 跑分析 ----
    log("③ 开始分析（清洗 → 评分 → 趋势 → 待审核 → 方案 → 图表 → 报告）……")
    ok, out_dir = run_pipeline(data_dir, log)
    if not ok:
        return False, "数据处理过程中出错了，详见进度信息。"
    return True, out_dir


def fatal_dialog(title, msg):
    """无控制台时也要能告诉用户出错了。

    用 pythonw.exe 启动时没有 console，print() 出来的东西没人看得到，
    程序崩了用户只会看到「双击没反应」。
    所以这里用 Windows 原生消息框（ctypes，不依赖 tkinter，
    因为 tkinter 本身也可能就是崩的那个）。
    """
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, str(msg)[:900], str(title), 0x10)
        return True
    except Exception:
        return False


def log_fatal(err_text):
    """把崩溃信息写到文件，方便事后排查"""
    try:
        d = os.path.join(BASE, "logs")
        os.makedirs(d, exist_ok=True)
        p = os.path.join(d, "导入错误.log")
        with open(p, "a", encoding="utf-8") as fp:
            fp.write("\n" + "=" * 60 + "\n")
            fp.write(time.strftime("%Y-%m-%d %H:%M:%S\n"))
            fp.write(err_text + "\n")
        return p
    except Exception:
        return ""


def result_summary():
    """分析完成后给一段人话结论。

    ★ 为什么需要这个
      GUI 原来只说「√ 分析完成」，然后让用户自己去看 output 文件夹。
      但用户导进去一堆数据、看到「14 个无法评定」，第一反应是「系统坏了」。
      实际原因是那些学生只测了 1-2 个项目，权重不到 60%，评不出等级 ——
      这是设计上的保护，不是 bug。

      所以必须当场把「为什么」说出来，而不是让用户去报告里找。
    """
    L = []
    try:
        ana = None
        p = os.path.join(BASE, "data", "analysis", "analysis.json")
        if os.path.exists(p):
            with open(p, encoding="utf-8") as fp:
                ana = json.load(fp)
        if not ana:
            return L

        students = ana.get("students") or []
        if not students:
            L.append("这次导入没有产生任何可分析的学生记录。")
            L.append("可能是表格里没有「学号 / 测试项 / 成绩」这三列，或者数据全是空的。")
            return L

        from collections import Counter
        cnt = Counter(s.get("等级", "未知") for s in students)
        n = len(students)

        L.append("共 %d 名学生。" % n)
        order = ["优秀", "良好", "及格", "不及格", "无法评定"]
        parts = ["%s %d 人" % (k, cnt[k]) for k in order if cnt.get(k)]
        for k in cnt:
            if k not in order:
                parts.append("%s %d 人" % (k, cnt[k]))
        L.append("等级：" + "、".join(parts))

        n_none = cnt.get("无法评定", 0)
        if n_none:
            low = sum(1 for s in students
                      if (s.get("无法评定原因") or "").startswith("已测权重"))
            nos = sum(1 for s in students
                      if s.get("无法评定原因") == "没有任何可评分项目")
            L.append("")
            L.append("有 %d 人评不出等级，原因：" % n_none)
            if low:
                L.append("  · %d 人只测了一两个项目，权重不到 60%%" % low)
            if nos:
                L.append("  · %d 人一条有效成绩都没有" % nos)
            L.append("这不是程序出错 —— 数据太少时硬给等级反而是错的。")
            L.append("要让这些学生也能评级，需要补测缺的项目。")

        return L
    except Exception as e:
        return ["（结果摘要读取失败：%s）" % e]


# ================================================================
#  图形界面
# ================================================================
def run_gui(initial_paths=None):
    import tkinter as tk
    from tkinter import ttk, filedialog, messagebox, scrolledtext

    CN = ("Microsoft YaHei", 10)
    CN_B = ("Microsoft YaHei", 11, "bold")
    CN_T = ("Microsoft YaHei", 15, "bold")

    root = tk.Tk()
    root.title("体测数据分析")
    root.geometry("840x660")
    root.minsize(780, 580)

    # 窗口图标（有就设，没有不影响使用）
    try:
        ico = os.path.join(BASE, "assets", "体测分析.ico")
        if os.path.exists(ico):
            root.iconbitmap(ico)
    except Exception:
        pass

    state = {"files": [], "tmp": [], "skipped": [], "dest": "", "busy": False}

    # ---------- 顶部 ----------
    head = tk.Frame(root, bg="#1F3B64", height=64)
    head.pack(fill="x")
    head.pack_propagate(False)
    tk.Label(head, text="体测数据分析  ·  导入数据", font=CN_T,
             fg="white", bg="#1F3B64").pack(side="left", padx=18)
    tk.Label(head,
             text="把文件拖到本窗口下面说的那个 bat 上，或者点下面的按钮选",
             font=("Microsoft YaHei", 9), fg="#A8BDD8", bg="#1F3B64").pack(side="left", padx=8)

    # ---------- 第一步 ----------
    f1 = tk.LabelFrame(root, text=" 第 1 步：选择数据 ", font=CN_B, padx=12, pady=10)
    f1.pack(fill="x", padx=14, pady=(12, 6))

    row = tk.Frame(f1)
    row.pack(fill="x")

    def pick_dir():
        p = filedialog.askdirectory(title="选择包含体测数据的文件夹")
        if p:
            add_paths([p])

    def pick_files():
        ps = filedialog.askopenfilenames(
            title="选择体测数据文件",
            filetypes=[("表格文件", "*.xlsx *.xls *.csv"),
                       ("压缩包", "*.zip"), ("所有文件", "*.*")])
        if ps:
            add_paths(list(ps))

    tk.Button(row, text="选择文件夹", font=CN, width=13, command=pick_dir).pack(side="left")
    tk.Button(row, text="选择文件", font=CN, width=13, command=pick_files).pack(side="left", padx=8)
    tk.Button(row, text="清空", font=CN, width=8,
              command=lambda: clear_all()).pack(side="left")

    # 常见位置快捷入口 —— 普通人拿到文件多半就丢在这几个地方，
    # 让他一层层点文件夹树容易点错。
    row2 = tk.Frame(f1)
    row2.pack(fill="x", pady=(8, 0))
    tk.Label(row2, text="常去的地方：", font=("Microsoft YaHei", 9)).pack(side="left")

    def jump(sub):
        p = os.path.join(os.path.expanduser("~"), sub)
        if os.path.isdir(p):
            add_paths([p])
        else:
            messagebox.showinfo("找不到", "这台电脑上没有这个文件夹：\n%s" % p)

    for label, sub in (("桌面", "Desktop"), ("下载", "Downloads"),
                       ("文档", "Documents")):
        if os.path.isdir(os.path.join(os.path.expanduser("~"), sub)):
            tk.Button(row2, text=label, font=("Microsoft YaHei", 9), width=7,
                      command=lambda s=sub: jump(s)).pack(side="left", padx=3)

    tk.Label(f1, text="支持：.xlsx / .xls / .csv / .zip（压缩包会自动解开）",
             font=("Microsoft YaHei", 9), fg="#666666").pack(anchor="w", pady=(8, 0))
    tk.Label(f1, text="图片、PDF、说明文档会自动跳过，不用自己挑。",
             font=("Microsoft YaHei", 9), fg="#666666").pack(anchor="w")

    # ---------- 第二步 ----------
    f2 = tk.LabelFrame(root, text=" 第 2 步：确认要导入什么 ", font=CN_B, padx=12, pady=8)
    f2.pack(fill="both", expand=False, padx=14, pady=6)

    summary = tk.Label(f2, text="还没有选择文件", font=CN, anchor="w", fg="#444444")
    summary.pack(fill="x")

    cols = ("文件", "行数", "识别结果", "说明")
    tree = ttk.Treeview(f2, columns=cols, show="headings", height=6)
    for c, w in zip(cols, (250, 60, 90, 340)):
        tree.heading(c, text=c)
        tree.column(c, width=w, anchor="w" if c in ("文件", "说明") else "center")
    tree.pack(fill="x", pady=(6, 0))

    # ---------- 第三步 ----------
    f3 = tk.Frame(root, padx=14)
    f3.pack(fill="x", pady=4)

    def do_import():
        if state["busy"]:
            return
        good = [f for f in state["files"] if f["info"]["ok"]]
        if not good:
            messagebox.showwarning(
                "没有可用数据",
                "没找到能用的体测表格。\n\n"
                "体测数据至少要包含这三列：学号、测试项、成绩。\n"
                "请确认选的是体测导出的表格，不是别的文件。")
            return
        state["busy"] = True
        btn.config(state="disabled", text="处理中，请稍等……")
        bar_start()
        threading.Thread(target=worker, args=(good,), daemon=True).start()

    btn = tk.Button(f3, text="开始导入并分析", font=CN_B, bg="#2E75B6", fg="white",
                    activebackground="#1F5C96", activeforeground="white",
                    height=2, command=do_import)
    btn.pack(fill="x", pady=(2, 4))

    # 进度条：不显示具体百分比（各步骤耗时无法预估），
    # 但只要它在动，用户就知道程序没死。
    bar = ttk.Progressbar(f3, mode="indeterminate")
    bar.pack(fill="x", pady=(0, 6))

    def bar_start():
        bar.configure(mode="indeterminate")
        bar.start(18)

    def bar_stop():
        bar.stop()
        bar.configure(value=0)

    # ---------- 日志 ----------
    f4 = tk.LabelFrame(root, text=" 进度 ", font=CN_B, padx=8, pady=6)
    f4.pack(fill="both", expand=True, padx=14, pady=(4, 12))
    logbox = scrolledtext.ScrolledText(f4, height=9, font=("Consolas", 9),
                                       wrap="word", bg="#FAFAFA")
    logbox.pack(fill="both", expand=True)
    logbox.configure(state="disabled")

    def log(msg):
        logbox.configure(state="normal")
        logbox.insert("end", str(msg) + "\n")
        logbox.see("end")
        logbox.configure(state="disabled")
        root.update_idletasks()

    # ---------- 逻辑 ----------
    def clear_all():
        state["files"] = []
        state["skipped"] = []
        for i in tree.get_children():
            tree.delete(i)
        summary.config(text="还没有选择文件", fg="#444444")
        logbox.configure(state="normal")
        logbox.delete("1.0", "end")
        logbox.configure(state="disabled")

    def add_paths(paths):
        log("正在扫描 ……")
        files, tmp, skipped = collect(paths, log)
        state["tmp"] += tmp
        state["skipped"] += skipped

        seen = {f["path"] for f in state["files"]}
        for p in files:
            if p in seen:
                continue
            info = probe(p)
            state["files"].append({"path": p, "info": info})

        for i in tree.get_children():
            tree.delete(i)
        n_ok = 0
        n_sens = 0
        for f in state["files"]:
            info = f["info"]
            if info["ok"]:
                n_ok += 1
                status = "可用"
                note = "含敏感列，将自动脱敏" if info["sensitive"] else ""
                if info["sensitive"]:
                    n_sens += 1
            else:
                status = "跳过"
                note = info["reason"][:60]
            tree.insert("", "end", values=(os.path.basename(f["path"]),
                                           info["rows"], status, note))

        for p, why in skipped:
            tree.insert("", "end", values=(os.path.basename(p), "-", "跳过", why))

        if n_ok:
            txt = "找到 %d 个可用文件" % n_ok
            if n_sens:
                txt += "（其中 %d 个含身份证/手机号等，会自动脱敏）" % n_sens
            summary.config(text=txt, fg="#1F3B64")
        else:
            summary.config(text="没有找到可用的体测数据", fg="#C00000")
        log("扫描完成：%d 个可用" % n_ok)

    def worker(good):
        """界面里的实际执行体。

        ★ 这里只负责「调度 + 显示」，真正的导入逻辑在 import_and_run()，
          和命令行共用同一条路径。安全相关的判断绝不能两份。
        """
        try:
            ok, msg = import_and_run(good, log)
            if ok:
                log("")
                log("√ 全部完成！")
                log("  结果目录：%s" % msg)
                log("")

                # 当场把结果说清楚，别让用户自己去文件夹里找答案
                summary = result_summary()
                for line in summary:
                    log("  " + line)
                log("")

                if messagebox.askyesno(
                        "完成", "\n".join(summary) +
                        "\n\n要打开结果文件夹吗？"):
                    try:
                        os.startfile(msg)
                    except Exception:
                        pass
            else:
                log("")
                log("× %s" % msg)
                messagebox.showerror("处理失败", msg)

        except Exception as e:
            log("")
            log("× 出错：%s" % e)
            log(traceback.format_exc()[:800])
            messagebox.showerror("出错了", str(e)[:300])
        finally:
            state["busy"] = False
            bar_stop()
            btn.config(state="normal", text="开始导入并分析")

    # 启动参数：拖到 .bat 上的文件
    if initial_paths:
        root.after(300, lambda: add_paths(initial_paths))

    root.mainloop()


# ================================================================
def main():
    try:
        return _main()
    except Exception:
        # 无控制台启动时没有地方打印，必须自己找个出口：
        # ① 写日志文件  ② 弹系统消息框
        tb = traceback.format_exc()
        p = log_fatal(tb)
        shown = fatal_dialog(
            "体测数据分析 · 启动失败",
            "程序启动时出错了。\n\n"
            "%s\n\n"
            "详细信息已记录到：\n%s\n\n"
            "请把上面这个文件发给技术人员。"
            % (str(tb).strip().splitlines()[-1][:200], p or "(日志写入失败)"))
        if not shown and sys.stderr:
            sys.stderr.write(tb)
        return 1


def _main():
    args = [a for a in sys.argv[1:] if a.strip()]
    if args and "--cli" in args:
        # 命令行模式：直接导入并跑，不开窗口
        args = [a for a in args if a != "--cli"]
        files, tmp, skipped = collect(args, print)
        # 转成带 probe 结果的列表，好交给共用逻辑
        good = []
        for f in files:
            info = probe(f)
            if info["ok"]:
                good.append({"path": f, "info": info})
        print("找到 %d 个可用文件" % len(good))
        if not good:
            print("没有可用的体测数据（需要包含：学号 / 测试项 / 成绩 三列）")
            return 1
        ok, msg = import_and_run(good, print)
        print(msg if not ok else ("完成，结果在：%s" % msg))
        return 0 if ok else 1

    run_gui(args if args else None)
    return 0


if __name__ == "__main__":
    sys.exit(main())
