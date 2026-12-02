# -*- coding: utf-8 -*-
r"""
生成体测数据分析仪表盘（单文件 HTML）

================================================================
为什么是「单文件」
================================================================
目标用户是老师 / 汇报场合，不是开发者。所以要求：

  · 双击就能打开，不需要装环境、不需要起服务器
  · 不需要联网（答辩现场断网也得能看）
  · 能直接发微信、能打印

因此不引 CDN、不引图表库 —— 图表全部用**手写 SVG** 画。
数据也**内嵌**进 HTML（file:// 下 fetch 会被 CORS 拦掉）。

================================================================
布局原则（v2 修订）
================================================================
用户反馈：全屏时排版不工整，第二排只有一张卡、右边空着；
半屏时卡片数量还会变。

所以：

  · **列数写死，不随窗口变**。全屏半屏都是同一排同样几张。
  · 指标条固定 5 列，内容卡固定 2 列。
  · 所有卡片统一最小高度，同排底边对齐。
  · 每个卡片内部：图在上、解读在下（解读贴底）。

  8 张内容卡 = 4 排 × 2 张，排排整齐：

      等级分布      | 重点关注
      项目短板排行   | 提升空间
      男生不及格率   | 女生不及格率
      群体基准      | 纵向趋势

  ★ 男女必须分成**两张独立卡片**，不能挤在一个卡片里分左右两栏 ——
    那样在窄屏会互相压缩，而且标题只有一个，说不清是谁的数据。

================================================================
设计取向
================================================================
每张图旁边都配一句**人话解读**，而不是丢一张图让人自己猜。

比如不写「各项目不及格率分布」，写：

    男生最弱立定跳远 52.2%，女生最弱 800 米跑 51.8%。
    两个项目要分开练，方向不一样。

================================================================
用法
================================================================
  python tools\make_dashboard.py
  python tools\make_dashboard.py --out "D:\某处\报告.html"

默认输出 output\体测数据分析.html
"""

import io
import json
import os
import sys
from datetime import datetime

BASE = os.environ.get("FITNESS_BASE") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(BASE, "libs"))
sys.path.insert(0, os.path.join(BASE, "src"))

DEFAULT_OUT = os.path.join(BASE, "output", "体测数据分析.html")


# ================================================================
#  HTML 骨架
# ================================================================
HTML = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>学生体质健康分析 · __TITLE__</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#f5f6f8; --card:#fff; --line:#e6e8ec;
  --ink:#1a1d23; --ink2:#5a616e; --ink3:#8b93a1;
  --blue:#2f6fed; --pink:#db2777; --green:#16a34a;
  --amber:#d97706; --red:#dc2626; --slate:#94a3b8;
}
body{
  background:var(--bg); color:var(--ink);
  font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",
       "Segoe UI",Roboto,sans-serif;
  padding:28px 22px 56px;
}
.wrap{max-width:1180px;margin:0 auto}

/* ---- 页头 ---- */
.head{margin-bottom:22px}
.head h1{font-size:25px;font-weight:700;letter-spacing:-.3px}
.head .sub{color:var(--ink2);margin-top:6px;font-size:13px}
.head .meta{color:var(--ink3);margin-top:8px;font-size:12px}

/* ============================================================
   指标条：固定 5 列，不随窗口变
   ============================================================ */
.kpis{
  display:grid;
  grid-template-columns:repeat(5,minmax(0,1fr));
  gap:12px;margin-bottom:16px;
}
.kpi{
  background:var(--card);border:1px solid var(--line);border-radius:12px;
  padding:15px 16px;min-width:0;
}
.kpi .k{font-size:12px;color:var(--ink3);margin-bottom:5px;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi .v{font-size:25px;font-weight:700;letter-spacing:-.6px;
        font-variant-numeric:tabular-nums;line-height:1.2;white-space:nowrap}
.kpi .u{font-size:12px;font-weight:500;color:var(--ink3);margin-left:2px}
.kpi .n{font-size:11px;color:var(--ink3);margin-top:5px;line-height:1.5;
        display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;
        overflow:hidden}
.kpi.hi .v{color:var(--blue)}

/* ============================================================
   内容卡片：固定 2 列，不随窗口变
   ============================================================ */
.cards{
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:16px;
}
.card{
  background:var(--card);border:1px solid var(--line);border-radius:12px;
  padding:18px 20px;
  min-height:330px;          /* ★ 统一高度，同排底边对齐 */
  display:flex;flex-direction:column;
  min-width:0;
}
.card h2{font-size:15px;font-weight:600;margin-bottom:2px}
.card .hint{font-size:12px;color:var(--ink3);margin-bottom:14px}
.card .chart{
  flex:1;                   /* 图占满中间 */
  display:flex;align-items:center;
  min-height:0;
}
.card .chart > div{width:100%}
.card .read{
  margin-top:14px;padding-top:12px;border-top:1px dashed var(--line);
  font-size:12.5px;color:var(--ink2);line-height:1.75;
}
.card .read b{color:var(--ink);font-weight:600}
.card .read .em{color:var(--red);font-weight:600}

/* ---- 图 ---- */
svg{display:block;width:100%;overflow:visible}
svg text{font-family:inherit}
.axis{stroke:#eef0f4;stroke-width:1}
.bar{transition:opacity .15s}
.bar:hover{opacity:.78}

/* ---- 小表 ---- */
.mini{width:100%;border-collapse:collapse;font-size:12.5px}
.mini th,.mini td{text-align:left;padding:6px 6px;
                  border-bottom:1px solid var(--line);
                  font-variant-numeric:tabular-nums}
.mini th{color:var(--ink3);font-weight:500;font-size:12px}
.mini td.num{text-align:right;font-weight:600}
.tag{display:inline-block;padding:1px 7px;border-radius:5px;font-size:11px;
     font-weight:600;line-height:1.7}
.t-red{background:#fef2f2;color:var(--red)}
.t-amber{background:#fffbeb;color:var(--amber)}
.t-green{background:#f0fdf4;color:var(--green)}
.t-slate{background:#f1f5f9;color:var(--slate)}

/* ---- 口径说明 ---- */
.notes{background:var(--card);border:1px solid var(--line);border-radius:12px;
       padding:18px 20px;margin-top:16px}
.notes h2{font-size:14px;font-weight:600;margin-bottom:10px}
.notes ul{list-style:none;font-size:12.5px;color:var(--ink2);line-height:1.95}
.notes li::before{content:"·";color:var(--ink3);margin-right:8px;font-weight:700}
.notes li b{color:var(--ink)}

.foot{margin-top:24px;text-align:center;font-size:11.5px;color:var(--ink3)}

/* ---- 打印 ---- */
@media print{
  body{background:#fff;padding:0}
  .card,.kpi,.notes{break-inside:avoid;border-color:#ddd}
}
</style>
</head>
<body>
<div class="wrap">
  <div class="head">
    <h1>学生体质健康分析</h1>
    <div class="sub" id="subtitle"></div>
    <div class="meta" id="metaline"></div>
  </div>

  <div class="kpis" id="kpis"></div>
  <div class="cards" id="cards"></div>
  <div class="notes" id="notes"></div>
  <div class="foot">本页由数据分析引擎生成，数字全部由代码计算 · 不含学生个人信息</div>
</div>

<script>const D = __DATA__;</script>
<script>
/* ============================================================
   工具
   ============================================================ */
const $ = id => document.getElementById(id);
const nf = n => (n === null || n === undefined)
  ? '—' : Number(n).toLocaleString('zh-CN');
const SVGNS = 'http://www.w3.org/2000/svg';

/** 卡片：标题 + 提示 + 图 + 贴底解读 */
function card(title, hint, chartId, read) {
  return `<div class="card">
    <h2>${title}</h2>
    ${hint ? `<div class="hint">${hint}</div>` : ''}
    <div class="chart"><div id="${chartId}"></div></div>
    ${read ? `<div class="read">${read}</div>` : ''}
  </div>`;
}

function el(tag, attrs, text) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
}

/** 横向条形图 —— viewBox 宽度统一，靠 CSS 缩放适配 */
function hbar(rows, opt) {
  opt = opt || {};
  const W = 560, rowH = opt.rowH || 32, padL = opt.padL || 104;
  const padR = 58, H = rows.length * rowH + 4;
  const max = Math.max(...rows.map(r => r.value), 1);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  rows.forEach((r, i) => {
    const y = i * rowH + 4;
    const bw = Math.max(3, (W - padL - padR) * r.value / max);
    svg.appendChild(el('text', {
      x: padL - 9, y: y + rowH * 0.55, 'text-anchor': 'end',
      fill: '#5a616e', 'font-size': 13, 'dominant-baseline': 'middle'
    }, r.label));
    svg.appendChild(el('rect', {
      x: padL, y: y + 6, width: bw, height: rowH - 16, rx: 4,
      fill: r.color || '#2f6fed', class: 'bar'
    }));
    svg.appendChild(el('text', {
      x: padL + bw + 7, y: y + rowH * 0.55, fill: '#1a1d23',
      'font-size': 13, 'font-weight': 600, 'dominant-baseline': 'middle'
    }, r.text !== undefined ? r.text : String(r.value)));
  });
  return svg;
}

/** 竖向柱状图 */
function vbar(rows, opt) {
  opt = opt || {};
  const W = 560, H = opt.height || 220;
  const padB = 36, padT = 26, padL = 48, padR = 12;
  const innerW = W - padL - padR, innerH = H - padB - padT;
  const max = Math.max(...rows.map(r => r.value), 1);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  for (let g = 0; g <= 4; g++) {
    const y = padT + innerH * g / 4;
    svg.appendChild(el('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: 'axis' }));
    svg.appendChild(el('text', {
      x: padL - 7, y: y + 4, 'text-anchor': 'end',
      fill: '#9aa3b2', 'font-size': 11
    }, nf(Math.round(max * (4 - g) / 4))));
  }
  const bw = innerW / rows.length;
  rows.forEach((r, i) => {
    const h = innerH * r.value / max;
    const x = padL + i * bw + bw * 0.20;
    const y = padT + innerH - h;
    svg.appendChild(el('rect', {
      x: x, y: y, width: bw * 0.60, height: Math.max(1, h), rx: 4,
      fill: r.color || '#2f6fed', class: 'bar'
    }));
    svg.appendChild(el('text', {
      x: x + bw * 0.30, y: y - 7, 'text-anchor': 'middle',
      fill: '#1a1d23', 'font-size': 12.5, 'font-weight': 600
    }, nf(r.value)));
    svg.appendChild(el('text', {
      x: x + bw * 0.30, y: H - 12, 'text-anchor': 'middle',
      fill: '#5a616e', 'font-size': 12
    }, r.label));
  });
  return svg;
}

/** 堆叠条形图 —— 图例单独用 HTML 排，SVG 里算宽度容易错位 */
function stackedBar(rows, opt) {
  opt = opt || {};
  const W = 560, H = 44;
  const total = rows.reduce((a, r) => a + r.value, 0) || 1;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
  let x = 0;
  rows.forEach(r => {
    const w = W * r.value / total;
    svg.appendChild(el('rect', {
      x: x, y: 4, width: Math.max(0, w), height: 32,
      fill: r.color, class: 'bar'
    }));
    if (w > 40) {
      svg.appendChild(el('text', {
        x: x + w / 2, y: 25, 'text-anchor': 'middle',
        fill: '#fff', 'font-size': 12.5, 'font-weight': 600
      }, nf(r.value)));
    }
    x += w;
  });
  return svg;
}

/** 区间条形图：浅色带 = P25~P75，深色竖线 = 中位数
 *
 * ★ 为什么不用普通条形
 *   中位分数都在 60~72 之间，如果用从 0 开始的条形，
 *   条子长度几乎一样（83%~100%），肉眼分不出高低，图等于白画。
 *   改成区间条：带子宽度是"中间 50% 的人有多分散"，
 *   竖线是"中位数在哪"，一眼就能比出差异。
 */
function rangeBar(rows, opt) {
  opt = opt || {};
  const W = 560, rowH = opt.rowH || 40, padL = opt.padL || 136, padR = 72;
  const H = rows.length * rowH + 26;
  const lo = Math.min(...rows.map(r => r.p25)) - 5;
  const hi = Math.max(...rows.map(r => r.p75)) + 5;
  const sx = v => padL + (W - padL - padR) * (v - lo) / (hi - lo || 1);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H });

  // 刻度：取整到 10 的倍数
  const step = Math.max(5, Math.round((hi - lo) / 4 / 5) * 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    svg.appendChild(el('line', {
      x1: sx(v), y1: 4, x2: sx(v), y2: H - 22, class: 'axis'
    }));
    svg.appendChild(el('text', {
      x: sx(v), y: H - 8, 'text-anchor': 'middle',
      fill: '#9aa3b2', 'font-size': 11
    }, String(v)));
  }

  rows.forEach((r, i) => {
    const y = 4 + i * rowH;
    svg.appendChild(el('text', {
      x: padL - 10, y: y + rowH * 0.5, 'text-anchor': 'end',
      fill: '#5a616e', 'font-size': 13, 'dominant-baseline': 'middle'
    }, r.label));
    // 中间 50% 的区间
    svg.appendChild(el('rect', {
      x: sx(r.p25), y: y + rowH * 0.5 - 8,
      width: Math.max(3, sx(r.p75) - sx(r.p25)), height: 16, rx: 8,
      fill: r.color, opacity: .26
    }));
    // 中位数
    svg.appendChild(el('rect', {
      x: sx(r.p50) - 2, y: y + rowH * 0.5 - 12,
      width: 4, height: 24, rx: 2, fill: r.color
    }));
    svg.appendChild(el('text', {
      x: sx(r.p75) + 9, y: y + rowH * 0.5,
      fill: '#1a1d23', 'font-size': 12.5, 'font-weight': 600,
      'dominant-baseline': 'middle'
    }, '中位 ' + r.p50));
  });
  return svg;
}

function legend(rows) {
  return '<div style="display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:10px;'
    + 'font-size:12.5px;color:#5a616e">'
    + rows.map(r => `<span style="display:flex;align-items:center;gap:6px">`
        + `<span style="width:10px;height:10px;border-radius:3px;`
        + `background:${r.color};display:inline-block"></span>`
        + `${r.label} <b style="color:#1a1d23">${nf(r.value)}</b></span>`).join('')
    + '</div>';
}

function mount(id, svg) {
  const c = $(id);
  if (!c) return;
  c.innerHTML = '';
  c.appendChild(svg);
}

/* ============================================================
   数据
   ============================================================ */
const O = D['整体'], ITEMS = D['项目'] || [];
const RISK = D['重点关注'] || {}, LEV = D['提升空间'] || {};
const TREND = D['批次趋势'] || {}, BASE_ = D['群体基准'] || {};

/* ---- 页头 ---- */
$('subtitle').textContent =
  `${nf(O['学生数'])} 名学生 · ${nf(O['记录数'])} 条体测记录 · `
  + `${nf(O['体测次数'])} 个体测批次`;
$('metaline').textContent =
  `评分依据 ${D.meta['标准']} · 年级组 ${D.meta['年级组']} · `
  + `生成于 ${D.meta['生成时间'] || ''}`;

/* ---- 指标条（固定 5 个）---- */
const unable = O['无法评定'] || {};
const failN = (O['等级分布'] || {})['不及格'] || 0;
const kpis = [
  { k: '学生数', v: nf(O['学生数']), u: '人',
    n: `含 ${nf(O['记录数'])} 条体测记录`, hi: 0 },
  { k: '及格率', v: (O['及格率'] || 0).toFixed(1), u: '%',
    n: `按可评定 ${nf(O['可评定人数'])} 人算`, hi: 1 },
  { k: '平均分', v: (O['平均分'] || 0).toFixed(1), u: '分',
    n: `最低 ${O['最低分']} · 最高 ${O['最高分']}`, hi: 0 },
  { k: '不及格', v: nf(failN), u: '人',
    n: `占总记录 ${(failN * 100 / (O['记录数'] || 1)).toFixed(1)}%`, hi: 0 },
  { k: '该补测', v: nf(unable['人数']), u: '人',
    n: '评不出等级，不是体质差', hi: 0 },
];
$('kpis').innerHTML = kpis.map(x =>
  `<div class="kpi${x.hi ? ' hi' : ''}">
     <div class="k">${x.k}</div>
     <div class="v">${x.v}<span class="u">${x.u}</span></div>
     <div class="n">${x.n}</div>
   </div>`).join('');

/* ============================================================
   8 张卡片 —— 固定 2 列 × 4 排
   ============================================================ */
const cards = [];

/* ---- 1. 等级分布 ---- */
(function () {
  const dist = O['等级分布'] || {};
  const rows = [
    ['优秀', dist['优秀'] || 0, '#16a34a'],
    ['良好', dist['良好'] || 0, '#65a30d'],
    ['及格', dist['及格'] || 0, '#2f6fed'],
    ['不及格', dist['不及格'] || 0, '#dc2626'],
    ['无法评定', dist['无法评定'] || 0, '#94a3b8'],
  ].map(([label, value, color]) => ({ label, value, color }));
  const bad = dist['无法评定'] || 0;
  cards.push(card('等级分布', `共 ${nf(O['记录数'])} 条记录`, 'c1',
    `及格及以上 <b>${nf(O['及格及以上人数'])}</b> 人，`
    + `不及格 <span class="em">${nf(failN)}</span> 人。`
    + (bad ? `另有 <b>${nf(bad)}</b> 人评不出等级 —— 是没测全，不是体质差。` : '')));
  window.__c1 = () => mount('c1', vbar(rows, { height: 215 }));
})();

/* ---- 2. 重点关注 ---- */
(function () {
  const inc = (RISK['数据不全_该补测'] || {})['人数'] || 0;
  const hi = (RISK['高风险_3项以上短板'] || {})['人数'] || 0;
  const mid = (RISK['中风险_2项短板'] || {})['人数'] || 0;
  const low = (RISK['需关注_1项短板'] || {})['人数'] || 0;
  const rows = [
    { label: '该补测', value: inc, color: '#94a3b8' },
    { label: '高风险', value: hi, color: '#dc2626' },
    { label: '中风险', value: mid, color: '#d97706' },
    { label: '需关注', value: low, color: '#2f6fed' },
  ];
  const real = hi + mid;
  // 已测项目数分布，补满卡片高度也给老师更多信息
  const byCnt = (RISK['数据不全_该补测'] || {})['已测项目数分布'] || {};
  const order = ['0', '1', '2', '3', '4'];
  let trs = '';
  order.forEach(k => {
    if (byCnt[k]) trs += `<tr><td>已测 ${k} 项</td>`
      + `<td class="num">${nf(byCnt[k])} 人</td></tr>`;
  });
  cards.push(card('重点关注的学生', '先分清「该补测」和「该练」', 'c2',
    `真正要盯的是高风险 + 中风险 <b>${nf(real)}</b> 人。`
    + `另外 <b>${nf(inc)}</b> 人先补测 —— 不是练的问题，是没数据。`)
    .replace('<div id="c2"></div>',
      '<div id="c2"></div>'
      + `<div style="margin-top:4px">`
      + (trs ? `<table class="mini"><tr><th>评不出等级的 ${nf(inc)} 人</th>`
             + `<th style="text-align:right">人数</th></tr>${trs}</table>` : '')
      + `</div>`));
  window.__c2 = () => {
    mount('c2', stackedBar(rows, {}));
    $('c2').insertAdjacentHTML('beforeend', legend(rows));
  };
})();

/* ---- 3. 项目短板排行 ---- */
(function () {
  const rows = (D['短板排行'] || []).slice(0, 6).map(x => ({
    label: x['名称'], value: x['不及格率'], text: x['不及格率'] + '%',
    color: x['不及格率'] >= 45 ? '#dc2626'
         : x['不及格率'] >= 30 ? '#d97706' : '#2f6fed'
  }));
  const top = rows[0] || { label: '—', value: 0 };
  cards.push(card('项目短板排行', '按不及格率从高到低', 'c3',
    `最弱是 <b>${top.label}</b>（${top.value}% 不及格）。`
    + `但「最差」不等于「最该抓」—— 见右边的提升空间。`));
  window.__c3 = () => mount('c3', hbar(rows, { rowH: 34, padL: 108 }));
})();

/* ---- 4. 提升空间 ---- */
(function () {
  const bk = (LEV['按差距分桶'] || []).map(x => ({
    label: x['档次'], value: x['人数'],
    color: x['档次'].includes('1~5') ? '#16a34a' : '#2f6fed'
  }));
  const near = LEV['临界生(差1~5分)'] || {};
  const topShort = (near['最普遍短板'] || [])[0] || {};
  // ★ 临界生可能为 0（本批没有差 1~5 分的人），
  //   这时不能还说「这批共 0 人」，要换一句话。
  let read;
  if (!near['人数']) {
    read = `本批没有差 1~5 分的临界生。`
      + (bk.length ? `主要差在 <b>${bk[0].label}</b>（${nf(bk[0].value)} 人）。`
                   : `本批没有不及格学生。`);
  } else {
    read = `<b>差 1~5 分</b>这批共 <b>${nf(near['人数'])}</b> 人，`
      + `占不及格人数的 ${near['占不及格比例'] || 0}%。`
      + `最普遍短板是 <b>${topShort['项目'] || '—'}</b>`
      + `（占该批 ${topShort['占该批比例'] || 0}%）。`
      + `提高 1 个百分点约需 <b>${LEV['提高1个百分点需要约'] || 0}</b> 人过线。`;
  }
  cards.push(card('提升空间 · 差多少分能过线', '按差距分桶，差得少的先救', 'c4', read));
  window.__c4 = () => mount('c4', vbar(bk, { height: 215 }));
})();

/* ---- 5 & 6. 各项目不及格率 · 男 / 女（两张独立卡片）---- */
(function () {
  const male = [], female = [];
  ITEMS.forEach(x => {
    const g = x['适用性别'], v = x['不及格率'], t = v + '%';
    if (g === '只有女生') {
      female.push({ label: x['名称'], value: v, text: t, color: '#db2777' });
    } else if (g === '只有男生') {
      male.push({ label: x['名称'], value: v, text: t, color: '#2f6fed' });
    } else {
      male.push({ label: x['名称'], value: v, text: t, color: '#2f6fed' });
      female.push({ label: x['名称'], value: v, text: t, color: '#db2777' });
    }
  });
  // ★ 必须按不及格率降序排。
  //   原来按数据里的顺序画，结果肺活量 8.3% 排在最上面、
  //   引体向上 46.3% 排在最下面 —— 最该看的反而沉底了。
  male.sort((a, b) => b.value - a.value);
  female.sort((a, b) => b.value - a.value);
  const topM = male[0] || {}, topF = female[0] || {};
  cards.push(card('各项目不及格率 · 男生', '男生考的项目（含引体向上）', 'c5m',
    `男生最弱是 <b>${topM.label || '—'}</b>（${topM.value || 0}% 不及格）。`));
  cards.push(card('各项目不及格率 · 女生', '女生考的项目（含 800 米跑）', 'c5f',
    `女生最弱是 <b>${topF.label || '—'}</b>（${topF.value || 0}% 不及格）。`
    + `男女最弱项目不同，训练方向也不一样。`));
  window.__c5 = () => {
    mount('c5m', hbar(male, { rowH: 34, padL: 104 }));
    mount('c5f', hbar(female, { rowH: 34, padL: 104 }));
  };
})();

/* ---- 7. 群体基准 ---- */
(function () {
  const pick = ['50米跑', '立定跳远', '肺活量'];
  const rows = [];
  pick.forEach(p => {
    const m = (BASE_['男'] || {})[p], f = (BASE_['女'] || {})[p];
    if (m) rows.push({ label: '男 ' + p, p25: m['P25'], p50: m['P50'],
                       p75: m['P75'], color: '#2f6fed' });
    if (f) rows.push({ label: '女 ' + p, p25: f['P25'], p50: f['P50'],
                       p75: f['P75'], color: '#db2777' });
  });
  cards.push(card('群体基准 · 分位数', '做「超过多少人」用这个', 'c6',
    `浅色带 = 中间 50% 的人，竖线 = 中位数。`
    + `拿学生本人的分数比这些位置，就能算出「排在前面百分之多少」——`
    + `既能看到位置，又不泄露别人的名次。`));
  window.__c6 = () => mount('c6', rangeBar(rows, { rowH: 40, padL: 136 }));
})();

/* ---- 8. 纵向趋势 ---- */
(function () {
  const gap = TREND['间隔天数'] || {};
  const dist = TREND['趋势分布'] || {};
  const okGap = TREND['间隔达标组数'] || 0;
  const body = `<table class="mini">
      <tr><th>配对组数</th><td class="num">${nf(TREND['配对组数'])} 组</td></tr>
      <tr><th>涉及学生</th><td class="num">${nf(TREND['涉及学生数'])} 人</td></tr>
      <tr><th>间隔中位数</th><td class="num">${gap['中位']} 天</td></tr>
      <tr><th>最大间隔</th><td class="num">${gap['最大']} 天</td></tr>
      <tr><th>间隔达标（≥${TREND['最小有意义间隔']} 天）</th>
          <td class="num"><span class="tag ${okGap ? 't-green' : 't-red'}">${okGap} 组</span></td></tr>
      <tr><th>进步 / 退步 / 持平</th>
          <td class="num">${dist['进步'] || 0} / ${dist['退步'] || 0} / ${dist['持平'] || 0}</td></tr>
    </table>`;
  const c = card('纵向趋势', '看得到趋势，但现在还不能当训练效果', 'c8',
    `<span class="em">不能据此判断训练有没有效果。</span>`
    + `两次测量间隔中位数只有 ${gap['中位']} 天，`
    + `全部不足一个训练周期（${TREND['最小有意义间隔']} 天），`
    + `这个「幅度」基本是测量误差。`);
  cards.push(c.replace('<div id="c8"></div>', body));
})();

/* ---- 统一渲染 ---- */
$('cards').innerHTML = cards.join('');
window.__c1(); window.__c2(); window.__c3(); window.__c4();
window.__c5(); window.__c6();

/* ---- 口径说明 ---- */
(function () {
  const cm = (D.meta['口径说明'] || {});
  let li = '';
  for (const k in cm) li += `<li><b>${k}</b>：${cm[k]}</li>`;
  const w = D.meta['评分口径'] || {};
  if (w['权重']) {
    li += `<li><b>权重</b>：`
      + Object.entries(w['权重']).map(([k, v]) => `${k} ${v}%`).join(' · ')
      + `</li>`;
  }
  $('notes').innerHTML =
    `<h2>口径说明（看图前请先看这里）</h2><ul>${li}</ul>`;
})();
</script>
</body>
</html>
"""


def main():
    ap_argv = sys.argv[1:]
    out = DEFAULT_OUT
    if "--out" in ap_argv:
        i = ap_argv.index("--out")
        if i + 1 < len(ap_argv):
            out = ap_argv[i + 1]

    src = os.path.join(BASE, "data", "export", "frontend.json")
    if not os.path.exists(src):
        print("× 找不到 frontend.json，先跑：")
        print("   python tools\\export_frontend.py")
        return 2
    with io.open(src, encoding="utf-8") as f:
        data = json.load(f)

    # ★ 生成时间必须在**嵌入数据之前**写进去，
    #   写在后面的话页头显示「生成于 」后面是空的。
    data["meta"]["生成时间"] = data["meta"].get("生成时间") or \
        datetime.now().strftime("%Y-%m-%d %H:%M")

    title = "%s 名学生" % data.get("整体", {}).get("学生数", "")
    html = HTML.replace("__DATA__", json.dumps(data, ensure_ascii=False))
    html = html.replace("__TITLE__", title)

    os.makedirs(os.path.dirname(out), exist_ok=True)
    with io.open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    print("√ %s" % out)
    print("   %.1f KB · 双击即可打开，不需要联网"
          % (os.path.getsize(out) / 1024.0))
    return 0


if __name__ == "__main__":
    sys.exit(main())
