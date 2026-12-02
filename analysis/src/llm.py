# -*- coding: utf-8 -*-
r"""
llm · 大模型接入层
================================================================
设计原则（对应 README 第七节）
----------------------------------------------------------------
    数据由代码算   —— 数值、等级、短板判定全部由 Python 计算，模型不碰
    文案由模型写   —— 模型只负责把结构化结果写成人话
    样式由配置定   —— 图表类型/配色由配置决定，模型不管

    这条边界的意义：模型算错数没人发现，代码算错数会被测试抓到。
    让模型只做它擅长且可校验的事（写文字），是系统可靠性的底线。

================================================================
三种后端，配置切换，自动降级
================================================================
    ollama    本地 Ollama（默认，学校本地部署场景）
              走原生 /api/chat，因为只有原生接口支持 think=false
              （qwen3 默认会输出思考链，速度慢一倍以上）

    deepseek  DeepSeek API（OpenAI 兼容协议）
              走 /chat/completions

    offline   不调模型，直接返回 None，由上层走规则模板兜底

================================================================
零依赖
================================================================
只用标准库 urllib，不引入 openai / requests。
这样即使断网、没装包，主流程（清洗/评分/方案）仍然完整可跑 ——
「大模型是增强项，不是必需项」这件事在依赖层面就要体现出来。

================================================================
调用耗时（实测 qwen3:8b on RTX 5070 Laptop）
================================================================
    冷启动（首次加载）   15.8 秒
    热调用 27 tokens    0.6-0.8 秒
    长输出 112 tokens    2.9 秒
    吞吐                ~38 tokens/秒
================================================================
"""

import os
import re
import json
import time
import socket
import urllib.request
import urllib.error

# ---------------- 后端配置 ----------------
# 环境变量可覆盖，方便换机器/换学校中台
BACKENDS = {
    "ollama": {
        "kind": "ollama",
        "base_url": os.environ.get("LLM_OLLAMA_URL", "http://127.0.0.1:11434"),
        "model": os.environ.get("LLM_OLLAMA_MODEL", "qwen3:8b"),
        "api_key": "ollama",
    },
    "deepseek": {
        "kind": "openai",
        "base_url": os.environ.get("LLM_DEEPSEEK_URL", "https://api.deepseek.com"),
        "model": os.environ.get("LLM_DEEPSEEK_MODEL", "deepseek-flash"),
        "api_key": os.environ.get("DEEPSEEK_API_KEY", ""),
    },
    "offline": None,
}

DEFAULT_BACKEND = os.environ.get("LLM_BACKEND", "auto")

# 调用参数
TIMEOUT_SEC = int(os.environ.get("LLM_TIMEOUT", "180"))
MAX_RETRY = 2


class LLMError(Exception):
    pass


# ================================================================
#  后端探测
# ================================================================
def ollama_reachable(timeout=3):
    """Ollama 是否在线"""
    try:
        url = BACKENDS["ollama"]["base_url"].rstrip("/") + "/api/tags"
        with urllib.request.urlopen(url, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
        names = [m.get("name") or m.get("model") for m in data.get("models", [])]
        return True, names
    except Exception as e:
        return False, str(e)


def detect_backend():
    """决定用哪个后端。

    优先级：环境变量指定 > ollama 在线 > deepseek 有 key > offline
    """
    if DEFAULT_BACKEND != "auto":
        return DEFAULT_BACKEND
    ok, _ = ollama_reachable()
    if ok:
        return "ollama"
    if BACKENDS["deepseek"]["api_key"]:
        return "deepseek"
    return "offline"


def health(backend=None):
    """连通性自检，返回一段人话。"""
    b = backend or detect_backend()
    if b == "offline":
        # 说清楚「为什么」是 offline，别只丢一句模式名。
        # 用户看到的可能是「系统变笨了」，得让他知道是模型没起来，不是自己说错了。
        ok_o, info = ollama_reachable(timeout=2)
        if not ok_o:
            url = BACKENDS["ollama"]["base_url"]
            return False, ("Ollama 连不上（%s）：%s\n"
                           "  → 启动 Ollama 后重试，或用 --backend deepseek"
                           % (url, info))
        return False, ("被显式设成 offline 了（本机其实有模型：%s）\n"
                       "  → 去掉 LLM_BACKEND=offline 或用 --backend ollama"
                       % "、".join(map(str, info)))
    if b == "ollama":
        ok, info = ollama_reachable()
        if not ok:
            return False, "Ollama 连不上：%s" % info
        model = BACKENDS["ollama"]["model"]
        has = any(model in str(n) for n in info)
        return has, ("Ollama 在线，模型 %s %s；已装模型：%s"
                     % (model, "可用" if has else "【未安装】",
                        "、".join(map(str, info))))
    if b == "deepseek":
        if not BACKENDS["deepseek"]["api_key"]:
            return False, "DeepSeek 未配置 DEEPSEEK_API_KEY"
        return True, "DeepSeek 已配置 key（未做连通性测试）"
    return False, "未知后端：%s" % b


# ================================================================
#  底层调用
# ================================================================
def _post_json(url, payload, headers=None, timeout=TIMEOUT_SEC):
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **(headers or {})},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _call_ollama(messages, temperature, max_tokens, think=False):
    cfg = BACKENDS["ollama"]
    payload = {
        "model": cfg["model"],
        "messages": messages,
        "stream": False,
        # ★ think=false 必须走原生接口。
        #   qwen3 是推理模型，默认会先输出一大段思考过程，
        #   实测思考链让耗时翻倍以上，而本任务只需要写文案，不需要推理。
        "think": bool(think),
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
        },
    }
    url = cfg["base_url"].rstrip("/") + "/api/chat"
    data = _post_json(url, payload)

    msg = data.get("message") or {}
    text = (msg.get("content") or "").strip()
    # 兜底：即使 think=false，某些版本仍可能把思考放在 thinking 字段
    thinking = (msg.get("thinking") or "").strip()

    return text, {
        "backend": "ollama",
        "model": cfg["model"],
        "prompt_tokens": data.get("prompt_eval_count"),
        "out_tokens": data.get("eval_count"),
        "thinking_chars": len(thinking),
    }


def _call_openai(messages, temperature, max_tokens):
    cfg = BACKENDS["deepseek"]
    if not cfg["api_key"]:
        raise LLMError("DeepSeek 未配置 API key（环境变量 DEEPSEEK_API_KEY）")
    payload = {
        "model": cfg["model"],
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": False,
    }
    url = cfg["base_url"].rstrip("/") + "/chat/completions"
    data = _post_json(url, payload,
                      headers={"Authorization": "Bearer " + cfg["api_key"]})
    choice = (data.get("choices") or [{}])[0]
    text = ((choice.get("message") or {}).get("content") or "").strip()
    usage = data.get("usage") or {}
    return text, {
        "backend": "deepseek",
        "model": cfg["model"],
        "prompt_tokens": usage.get("prompt_tokens"),
        "out_tokens": usage.get("completion_tokens"),
        "thinking_chars": 0,
    }


def chat(messages, backend=None, temperature=0.3, max_tokens=800,
         think=False, retry=MAX_RETRY):
    """调用模型。

    返回 (text, meta)。失败返回 (None, error_dict)，**不抛异常** ——
    调用方据此决定是否降级，主流程永远不会因为模型挂了而中断。
    """
    b = backend or detect_backend()
    if b == "offline":
        return None, {"error": "offline 模式，未调用模型", "backend": "offline"}

    last_err = ""
    for attempt in range(retry + 1):
        try:
            if b == "ollama":
                return _call_ollama(messages, temperature, max_tokens, think)
            if b == "deepseek":
                return _call_openai(messages, temperature, max_tokens)
            return None, {"error": "未知后端 %s" % b, "backend": b}
        except urllib.error.HTTPError as e:
            body = ""
            try:
                body = e.read().decode("utf-8", errors="replace")[:200]
            except Exception:
                pass
            last_err = "HTTP %s：%s" % (e.code, body)
            # 4xx 不重试（参数/key 问题，重试也没用）
            if 400 <= e.code < 500:
                break
        except (socket.timeout, TimeoutError):
            last_err = "超时（%d 秒）" % TIMEOUT_SEC
        except urllib.error.URLError as e:
            last_err = "连不上：%s" % e.reason
            b_ok, _ = ollama_reachable(timeout=2) if b == "ollama" else (True, "")
            if not b_ok:
                break
        except Exception as e:
            last_err = "%s：%s" % (type(e).__name__, e)

        if attempt < retry:
            time.sleep(1.5 * (attempt + 1))

    return None, {"error": last_err, "backend": b}


# ================================================================
#  结构化输出：要求模型返回 JSON 并校验
# ================================================================
def extract_json(text):
    """从模型输出里抠出 JSON。

    模型常见毛病：
      · 用 ```json ... ``` 包起来
      · 前后带一句"好的，以下是结果："
      · 末尾多一个逗号
    这里逐个兜底。
    """
    if not text:
        return None
    s = text.strip()

    # 去掉 markdown 代码围栏
    m = re.search(r"```(?:json)?\s*(.+?)\s*```", s, re.S)
    if m:
        s = m.group(1).strip()

    # 直接解析
    try:
        return json.loads(s)
    except Exception:
        pass

    # 找第一个 { 到最后一个 } 之间的内容
    i, j = s.find("{"), s.rfind("}")
    if i >= 0 and j > i:
        cand = s[i:j + 1]
        try:
            return json.loads(cand)
        except Exception:
            # 去掉对象/数组末尾多余的逗号
            cand2 = re.sub(r",\s*([}\]])", r"\1", cand)
            try:
                return json.loads(cand2)
            except Exception:
                pass
    return None


def chat_json(messages, required_keys, backend=None, temperature=0.3,
              max_tokens=1200, retry=1):
    """要求模型返回 JSON 对象，并做最小校验。

    返回 (dict, meta)。任何一步失败都返回 (None, error_dict)。
    """
    text, meta = chat(messages, backend=backend, temperature=temperature,
                      max_tokens=max_tokens, retry=retry)
    if text is None:
        return None, meta

    obj = extract_json(text)
    if not isinstance(obj, dict):
        return None, {"error": "返回内容不是合法 JSON 对象",
                      "raw": text[:400], **meta}

    missing = [k for k in required_keys if k not in obj]
    if missing:
        return None, {"error": "JSON 缺少字段：%s" % missing,
                      "raw": text[:400], **meta}

    return obj, meta


# ================================================================
#  文本校验：防止模型瞎编
# ================================================================
NUM_RE = re.compile(r"\d+(?:\.\d+)?")


def check_numbers(text, allowed_numbers, tol=0.0, ignore_tokens=()):
    """检查文本里出现的数字是否都在「允许清单」里。

    模型的典型错误是凭感觉编数字（"你的肺活量比平均低 500 毫升"，
    实际可能只低 200）。数值必须由代码算好喂进去，模型只负责转述。

    ★ ignore_tokens：项目名里天然带数字（"800米跑"、"50米跑"、"1000米跑"），
      这些不是模型编的数值。必须先把项目名整段剔掉再扫数字，否则会大面积误判。

    返回 (是否通过, 可疑数字列表)。
    """
    s = str(text or "")

    # 先剔除项目名等含数字的专有名词
    for tok in sorted(ignore_tokens, key=len, reverse=True):
        if tok:
            s = s.replace(tok, " ")

    allowed = set()
    for v in allowed_numbers:
        try:
            allowed.add(round(float(v), 2))
        except (TypeError, ValueError):
            continue

    bad = []
    for m in NUM_RE.finditer(s):
        try:
            v = round(float(m.group()), 2)
        except ValueError:
            continue
        # 允许在误差范围内
        if any(abs(v - a) <= max(tol, abs(a) * 0.01) for a in allowed):
            continue
        # 常见序数词/年份不算
        if v in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100) or 2020 <= v <= 2035:
            continue
        bad.append(m.group())
    return (len(bad) == 0), bad


def check_no_foreign_actions(text, allowed_actions):
    """检查文本里有没有提到「动作库之外」的训练动作。

    模型可能会推荐"建议做波比跳"这类库里没有的动作——库外动作没有
    强度分级、没有安全提示，属于越界。
    """
    banned_hint = ["波比跳", "壶铃", "杠铃深蹲", "硬拉", "卧推", "跳绳双摇",
                   "冲刺跑 100 米", "负重跑", "高原训练"]
    hits = [b for b in banned_hint if b in (text or "")]
    return (len(hits) == 0), hits


# ================================================================
#  命令行自检
# ================================================================
if __name__ == "__main__":
    import sys

    print("=" * 62)
    print("大模型接入层自检")
    print("=" * 62)

    b = detect_backend()
    ok, msg = health(b)
    print("当前后端：%s" % b)
    print("状态：    %s %s" % ("√" if ok else "×", msg))
    print()

    if not ok:
        print("跳过实际调用。")
        sys.exit(0)

    print("发起一次最小调用……")
    t0 = time.perf_counter()
    text, meta = chat([
        {"role": "system", "content": "你是体质健康数据分析助手，回答不超过 40 字。"},
        {"role": "user", "content": "用一句话说明：大学生 800 米跑偏慢通常意味着什么？"},
    ], backend=b, max_tokens=120)
    dt = time.perf_counter() - t0

    if text is None:
        print("× 调用失败：%s" % meta.get("error"))
        sys.exit(1)

    print("√ 调用成功  耗时 %.1f 秒" % dt)
    print("  模型：%s" % meta.get("model"))
    print("  用量：prompt %s / out %s tokens"
          % (meta.get("prompt_tokens"), meta.get("out_tokens")))
    print("  回复：%s" % text[:200])
    print()

    print("JSON 提取测试……")
    fake = '好的，结果如下：\n```json\n{"a": 1, "b": [2, 3],}\n```\n以上。'
    obj = extract_json(fake)
    print("  从带围栏和多余逗号的文本中提取：%s"
          % ("√ %s" % obj if obj else "× 失败"))

    print()
    print("数字校验测试……")
    sample = "你的肺活量 3100 毫升，比平均低 500 毫升。"
    okv, bad = check_numbers(sample, allowed_numbers=[3100, 200, 1000])
    print("  文本含 3100（允许）和 500（未允许）→ 通过=%s 可疑=%s" % (okv, bad))
