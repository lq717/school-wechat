# -*- coding: utf-8 -*-
r"""
tui · 终端界面渲染
================================================================
把中控的输出做成「像样的终端界面」，而不是一坨纯文本。

参考的是 Claude Code 那种风格：
    ╭──────────────────────────────╮
    │  标题                        │
    │  状态信息                    │
    ╰──────────────────────────────╯
    > 输入

================================================================
为什么用终端界面而不是图形窗口
================================================================
这是给开发者/研究者用的分析工具，不是给学生用的产品。
终端界面的好处：
    · 不用装任何东西，有 Python 就能跑
    · 能放进脚本、能远程 SSH、能在服务器上跑
    · 代码量小，好维护

图形窗口（tkinter）留给真正的「产品化」阶段，不是现在的活。

================================================================
Windows 控制台的三个坑
================================================================
① 要显式激活 ANSI
   Windows 10 之前不支持颜色转义；10 之后要调一次 os.system("")
   才能让 VT 处理生效，否则输出里会全是 \033[32m 这种原文。

② 字符要选 GBK 能编的
   实测：╭╮╰╯ ━┃ ═║╔╗╚╝ ▏▎▍▌▋▊▉█ √× · → 都能编
         ›» • ▪▫ 不能编（会变成 ?）

③ 中文占两格
   算边框对不齐，必须按显示宽度算，不能按 len()。
   「学生」是 2 个字符但占 4 格。
================================================================
"""

import os
import sys
import shutil


# ================================================================
#  颜色
# ================================================================
class C:
    RESET = "\033[0m"
    BOLD = "\033[1m"
    DIM = "\033[2m"
    ITALIC = "\033[3m"

    BLACK = "\033[30m"
    RED = "\033[31m"
    GREEN = "\033[32m"
    YELLOW = "\033[33m"
    BLUE = "\033[34m"
    MAGENTA = "\033[35m"
    CYAN = "\033[36m"
    WHITE = "\033[37m"
    GRAY = "\033[90m"

    # 256 色（Windows Terminal / 现代终端支持）
    ORANGE = "\033[38;5;208m"
    PURPLE = "\033[38;5;141m"
    TEAL = "\033[38;5;37m"
    SKY = "\033[38;5;75m"


_COLOR_ON = None


def enable_ansi():
    """Windows 上激活 ANSI 转义支持。必须在输出颜色之前调一次。"""
    global _COLOR_ON
    if _COLOR_ON is not None:
        return _COLOR_ON
    if os.name == "nt":
        # 这一句看着像没用的空操作，实际是让 Windows 打开 VT 处理
        os.system("")
    _COLOR_ON = True
    return True


def use_color():
    """要不要上色。

    输出被重定向到文件/管道时不上色 —— 否则日志里全是 \033[32m。
    NO_COLOR 是通用约定，设了就不上色。
    """
    enable_ansi()
    if os.environ.get("NO_COLOR"):
        return False
    if os.environ.get("FITNESS_NO_COLOR"):
        return False
    return bool(getattr(sys.stdout, "isatty", lambda: False)())


def paint(text, *styles):
    """给文本上色。不支持颜色时原样返回。"""
    if not use_color() or not styles:
        return str(text)
    return "".join(styles) + str(text) + C.RESET


# ================================================================
#  显示宽度（中文占两格）
# ================================================================
_ANSI_RE = None


def strip_ansi(s):
    """去掉颜色转义码。

    算宽度前必须先去掉 —— 否则 "\033[1m学生\033[0m" 会被算成
    4(转义码) + 4(学生) + 4(重置) = 12 格，实际只占 4 格，
    边框立刻错位。这个坑在「开启了颜色」时才暴露，
    关掉颜色自测是发现不了的。
    """
    global _ANSI_RE
    if _ANSI_RE is None:
        import re
        _ANSI_RE = re.compile(r"\033\[[0-9;]*[A-Za-z]")
    return _ANSI_RE.sub("", str(s))


def dwidth(s):
    """字符串在终端里占几格（不算颜色转义码）。

    len("学生") == 2，但实际占 4 格。画边框必须按这个算。
    范围判断用的是常见 CJK / 全角区间，够用了。
    """
    s = strip_ansi(s)
    n = 0
    for ch in s:
        o = ord(ch)
        if o < 0x1100:
            n += 1
        elif (0x1100 <= o <= 0x115F or      # 韩文字母
              0x2E80 <= o <= 0xA4CF or      # CJK 部首 / 汉字
              0xAC00 <= o <= 0xD7A3 or      # 韩文音节
              0xF900 <= o <= 0xFAFF or      # CJK 兼容
              0xFE30 <= o <= 0xFE6F or      # CJK 兼容标点
              0xFF00 <= o <= 0xFF60 or      # 全角
              0xFFE0 <= o <= 0xFFE6 or
              0x1F300 <= o <= 0x1FAFF or    # emoji
              0x20000 <= o <= 0x3FFFD):
            n += 2
        else:
            n += 1
    return n


def truncate(s, width, ellipsis="…"):
    """按显示宽度截断，超长时用省略号收尾。"""
    if dwidth(s) <= width:
        return s
    out, used = [], 0
    limit = width - dwidth(ellipsis)
    for ch in strip_ansi(s):
        cw = dwidth(ch)
        if used + cw > limit:
            break
        out.append(ch)
        used += cw
    return "".join(out) + ellipsis


def wrap(text, width):
    """按**显示宽度**折行（中文算两格），尽量在自然位置断开。

    ★ 为什么要这么麻烦
      最朴素的折行会在任意字符处切，结果是：
          输入「加载」读取已有分析结果，或说「分析一
          下」重新跑一遍
      把「分析一下」劈成两半，很难读。

      所以断行时往回找一个"好位置"：
        · 标点之后（，。、；：）」！？）
        · 「 之前（不要留个左引号在行尾）
        · 空格处
      找不到合适的（比如一长串没有标点的中文）就硬断。
    """
    if width <= 4:
        return [text]

    GOOD_AFTER = "，。、；：）」』】！？,.;:)!? "
    GOOD_BEFORE = "「『【（("

    s = str(text)
    lines = []
    i = 0
    n = len(s)
    while i < n:
        if s[i] == "\n":
            lines.append("")
            i += 1
            continue
        # 尽量多装
        used = 0
        j = i
        while j < n and s[j] != "\n":
            cw = dwidth(s[j])
            if used + cw > width:
                break
            used += cw
            j += 1

        if j >= n or s[j] == "\n":
            lines.append(s[i:j])
            i = j
            continue

        # 装不下了：往回找好位置
        cut = j
        lo = max(i + 1, j - 8)          # 最多往回退 8 个字符
        for k in range(j - 1, lo - 1, -1):
            if s[k] in GOOD_AFTER:
                cut = k + 1
                break
            if s[k] in GOOD_BEFORE:
                cut = k
                break
        if cut <= i:
            cut = j                      # 找不到就硬断

        lines.append(s[i:cut])
        i = cut
        # 跳过行首空格
        while i < n and s[i] == " ":
            i += 1
    return lines or [""]

def pad(s, width, align="left"):
    """按显示宽度补空格（不是按字符数）"""
    gap = max(0, width - dwidth(s))
    if align == "right":
        return " " * gap + str(s)
    if align == "center":
        left = gap // 2
        return " " * left + str(s) + " " * (gap - left)
    return str(s) + " " * gap


def term_width(default=78, cap=86):
    """终端宽度。

    取值顺序：FITNESS_WIDTH 环境变量 > COLUMNS 环境变量 > 系统返回值。

    ★ 为什么要留手动覆盖
      Windows 控制台有「缓冲区宽度」和「窗口宽度」两个值，
      shutil.get_terminal_size() 在某些终端上给的是**缓冲区**宽度，
      比实际能看到的窗口更宽 —— 结果方框右边框跑到屏幕外面去了。
      用户截图里就出现过右边框看不见的情况。

      cap 定在 86 是个保守值：绝大多数终端放得下，
      行也不会宽到难读。想更宽可以设 FITNESS_WIDTH=110。
    """
    for env in ("FITNESS_WIDTH", "COLUMNS"):
        v = os.environ.get(env)
        if v:
            try:
                n = int(v)
                if 40 <= n <= 300:
                    return min(n, 300)
            except ValueError:
                pass
    try:
        w = shutil.get_terminal_size((default, 24)).columns
    except Exception:
        w = default
    return max(40, min(w, cap))


# ================================================================
#  组件
# ================================================================
def box(title, lines, width=None, color=None, indent=0):
    """画一个带标题的方框。

    ╭─ 标题 ────────────────────╮
    │  内容                      │
    ╰────────────────────────────╯
    """
    w = width or term_width()
    inner = w - 2 - indent
    color = color or C.CYAN

    out = []
    # 顶边：有标题就嵌进去，形如  ╭─ 标题 ────────╮
    if title:
        t = "─ %s " % title
        tw = dwidth(t)
        fill = max(0, inner - tw)
        out.append(" " * indent + paint("╭%s%s╮" % (paint(t, C.BOLD), "─" * fill), color))
    else:
        out.append(" " * indent + paint("╭%s╮" % ("─" * inner), color))

    for ln in lines:
        body = ln if isinstance(ln, str) else ""
        # ★ 内容超宽要截断，否则右边框会被顶到屏幕外 ——
        #   用户截图里就是"右边框看不见 + 文字被切一半"。
        if dwidth(body) > inner:
            body = truncate(body, inner)
        out.append(" " * indent
                   + paint("│", color)
                   + pad(body, inner)
                   + paint("│", color))

    out.append(" " * indent + paint("╰%s╯" % ("─" * inner), color))
    return "\n".join(out)


def rule(width=None, indent=2, label="", color=None):
    """一条分隔线，可以带中间标签"""
    w = (width or term_width()) - indent
    color = color or C.GRAY
    if not label:
        return " " * indent + paint("─" * w, color)
    lab = " %s " % label
    lw = dwidth(lab)
    left = 0
    right = max(0, w - lw - left)
    return " " * indent + paint("─" * left + lab + "─" * right, color)


def kv_lines(pairs, key_width=6):
    """把 k-v 对排成对齐的几行（按显示宽度对齐）"""
    out = []
    for k, v in pairs:
        out.append("  %s  %s" % (pad(k, key_width), v))
    return out


def row(left, right, width):
    """一行里左边左对齐、右边右对齐。

    用来做「标题 ... 版本号」这种排版。
    按显示宽度算，所以中文不会错位。
    """
    lw, rw = dwidth(left), dwidth(right)
    gap = width - lw - rw
    if gap < 1:
        # ★ 太挤就**丢掉右边**，不要硬拼。
        #   硬拼会超宽换行，把「lead · v0.35」顶到下一行 ——
        #   用户截图里版本号就是这样跳到第二行的。
        return truncate(left, width)
    return left + " " * gap + right


def hint(text, indent=2):
    """灰色提示文字，超宽自动折行（按显示宽度算）。"""
    avail = term_width() - indent
    parts = wrap(text, avail) if avail > 8 else [text]
    return "\n".join(" " * indent + paint(p, C.GRAY) for p in parts)
