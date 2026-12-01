import type {
  AnalysisService,
  MyAdvice,
  MyAnalysis,
} from '../../models/analysis'

/**
 * 分析数据的 Mock 实现。
 *
 * ★ 这三份数据是 **analysis 模块引擎的真实产出**，不是手写的：
 *   来源 `tools/export_personal.py` 导出的 personal.json
 *   （analysis.json + plans.json 合并、动作库 ID 已解析成动作文本）。
 *
 *   所以这里看到的内容 —— 短板判定、严重程度、四周计划的每天安排、
 *   预计耗时、进阶说明、免责声明 —— 跟引擎真跑出来的完全一致。
 *
 * 选样：pass 及格有短板 / fail 不及格多短板 / excellent 优秀无短板。
 * 姓名已脱敏，学号是 HMAC 哈希。
 *
 * 重新生成：`python tools/make_miniprogram_mock.py`
 * 接真实后端后整个文件可以删掉，改 `services/analysis.service.ts` 的绑定即可。
 */

const SAMPLE_PASS: MyAnalysis = {
  date: "2026-05-30",
  batch: "2025—2026 学年第二学期",
  sex: "女",
  collegeYear: null,
  totalScore: 65.5,
  grade: "及格",
  beatPercent: 40.8,
  dimensions: [
    {
      name: "速度",
      mine: 74.0,
      peer: 50.0,
    },
    {
      name: "力量",
      mine: 77.0,
      peer: 64.0,
    },
    {
      name: "耐力",
      mine: 10.0,
      peer: 49.8,
    },
    {
      name: "柔韧",
      mine: 85.0,
      peer: 85.7,
    },
    {
      name: "心肺",
      mine: 85.0,
      peer: 70.3,
    },
  ],
  items: [
    {
      name: "BMI",
      status: "measured",
      statusText: "已测量",
      valueText: "16.5",
      score: 80,
      tier: "良好",
    },
    {
      name: "肺活量",
      status: "measured",
      statusText: "已测量",
      valueText: "3168",
      score: 85,
      tier: "良好",
    },
    {
      name: "50米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "8.89",
      score: 74,
      tier: "及格",
    },
    {
      name: "坐位体前屈",
      status: "measured",
      statusText: "已测量",
      valueText: "21.3",
      score: 85,
      tier: "良好",
    },
    {
      name: "立定跳远",
      status: "measured",
      statusText: "已测量",
      valueText: "184",
      score: 80,
      tier: "良好",
    },
    {
      name: "一分钟仰卧起坐",
      status: "measured",
      statusText: "已测量",
      valueText: "41",
      score: 74,
      tier: "及格",
    },
    {
      name: "800米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "6′00″",
      score: 10,
      tier: "不及格",
    },
  ],
  history: [
    {
      date: "2026-05-30",
      score: 65.5,
      grade: "及格",
    },
  ],
  itemTrends: [
    {
      name: "BMI",
      points: [
        {
          date: "2026-05-30",
          score: 80,
          grade: "良好",
        },
      ],
    },
    {
      name: "肺活量",
      points: [
        {
          date: "2026-05-30",
          score: 85,
          grade: "良好",
        },
      ],
    },
    {
      name: "50米跑",
      points: [
        {
          date: "2026-05-30",
          score: 74,
          grade: "及格",
        },
      ],
    },
    {
      name: "坐位体前屈",
      points: [
        {
          date: "2026-05-30",
          score: 85,
          grade: "良好",
        },
      ],
    },
    {
      name: "立定跳远",
      points: [
        {
          date: "2026-05-30",
          score: 80,
          grade: "良好",
        },
      ],
    },
    {
      name: "一分钟仰卧起坐",
      points: [
        {
          date: "2026-05-30",
          score: 74,
          grade: "及格",
        },
      ],
    },
    {
      name: "800米跑",
      points: [
        {
          date: "2026-05-30",
          score: 10,
          grade: "不及格",
        },
      ],
    },
  ],
}


const ADVICE_PASS: MyAdvice = {
  focus: [
    "800米跑",
    "50米跑",
    "一分钟仰卧起坐",
  ],
  shorts: [
    {
      item: "800米跑",
      value: 360.0,
      score: 10,
      severity: "重度",
      peerAvg: 47.3,
    },
  ],
  weaks: [
    {
      item: "50米跑",
      value: 8.89,
      score: 74,
      severity: "轻度",
      peerAvg: 51.4,
    },
    {
      item: "一分钟仰卧起坐",
      value: 41.0,
      score: 74,
      severity: "轻度",
      peerAvg: 71.9,
    },
  ],
  weeks: [
    {
      week: 1,
      stage: "适应期",
      stageNote: "按给定组数完成，动作标准优先于数量，练完不该有明显酸痛",
      setsAdd: 0,
      days: [
        {
          week: 1,
          day: 1,
          item: "800米跑",
          severity: "重度",
          minutes: 45,
          setsAdd: 0,
          actions: [
            "快走+慢跑交替 20 分钟",
            "匀速慢跑 15 分钟（能说话的速度）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "",
        },
        {
          week: 1,
          day: 2,
          item: "50米跑",
          severity: "轻度",
          minutes: 24,
          setsAdd: 0,
          actions: [
            "60米全力冲刺 5组",
            "坡度冲刺 4组×40米",
            "牵引跑 3组×30米",
          ],
          tip: "起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟",
          note: "",
        },
        {
          week: 1,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "轻度",
          minutes: 26,
          setsAdd: 0,
          actions: [
            "负重仰卧起坐 4组×25次",
            "悬垂举腿 3组×12次",
            "V字支撑 3组×40秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 1,
          day: 4,
          item: "800米跑",
          severity: "中度",
          minutes: 41,
          setsAdd: 0,
          actions: [
            "匀速跑 25 分钟",
            "400米间歇跑 4组（快跑1圈+慢走半圈）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 2,
      stage: "加量期",
      stageNote: "每个力量动作增加 1 组，跑步类保持时长不变、略微提速",
      setsAdd: 1,
      days: [
        {
          week: 2,
          day: 1,
          item: "800米跑",
          severity: "重度",
          minutes: 45,
          setsAdd: 1,
          actions: [
            "快走+慢跑交替 20 分钟",
            "匀速慢跑 15 分钟（能说话的速度）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "",
        },
        {
          week: 2,
          day: 2,
          item: "50米跑",
          severity: "轻度",
          minutes: 27,
          setsAdd: 1,
          actions: [
            "60米全力冲刺 5组",
            "坡度冲刺 4组×40米",
            "牵引跑 3组×30米",
          ],
          tip: "起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟",
          note: "",
        },
        {
          week: 2,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "轻度",
          minutes: 31,
          setsAdd: 1,
          actions: [
            "负重仰卧起坐 4组×25次",
            "悬垂举腿 3组×12次",
            "V字支撑 3组×40秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 2,
          day: 4,
          item: "800米跑",
          severity: "中度",
          minutes: 42,
          setsAdd: 1,
          actions: [
            "匀速跑 25 分钟",
            "400米间歇跑 4组（快跑1圈+慢走半圈）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 3,
      stage: "强化期",
      stageNote: "每个力量动作再加 1 组，或把组间休息从 45 秒压到 30 秒",
      setsAdd: 2,
      days: [
        {
          week: 3,
          day: 1,
          item: "800米跑",
          severity: "重度",
          minutes: 45,
          setsAdd: 2,
          actions: [
            "快走+慢跑交替 20 分钟",
            "匀速慢跑 15 分钟（能说话的速度）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "",
        },
        {
          week: 3,
          day: 2,
          item: "50米跑",
          severity: "轻度",
          minutes: 30,
          setsAdd: 2,
          actions: [
            "60米全力冲刺 5组",
            "坡度冲刺 4组×40米",
            "牵引跑 3组×30米",
          ],
          tip: "起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟",
          note: "",
        },
        {
          week: 3,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "轻度",
          minutes: 36,
          setsAdd: 2,
          actions: [
            "负重仰卧起坐 4组×25次",
            "悬垂举腿 3组×12次",
            "V字支撑 3组×40秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 3,
          day: 4,
          item: "800米跑",
          severity: "中度",
          minutes: 44,
          setsAdd: 2,
          actions: [
            "匀速跑 25 分钟",
            "400米间歇跑 4组（快跑1圈+慢走半圈）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 4,
      stage: "减量复测期",
      stageNote: "回落到第 1 周的量，让身体充分恢复，然后做复测",
      setsAdd: 0,
      days: [
        {
          week: 4,
          day: 1,
          item: "800米跑",
          severity: "重度",
          minutes: 45,
          setsAdd: 0,
          actions: [
            "快走+慢跑交替 20 分钟",
            "匀速慢跑 15 分钟（能说话的速度）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "",
        },
        {
          week: 4,
          day: 2,
          item: "50米跑",
          severity: "轻度",
          minutes: 24,
          setsAdd: 0,
          actions: [
            "60米全力冲刺 5组",
            "坡度冲刺 4组×40米",
            "牵引跑 3组×30米",
          ],
          tip: "起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟",
          note: "",
        },
        {
          week: 4,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "轻度",
          minutes: 26,
          setsAdd: 0,
          actions: [
            "负重仰卧起坐 4组×25次",
            "悬垂举腿 3组×12次",
            "V字支撑 3组×40秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 4,
          day: 4,
          item: "800米跑",
          severity: "中度",
          minutes: 41,
          setsAdd: 0,
          actions: [
            "匀速跑 25 分钟",
            "400米间歇跑 4组（快跑1圈+慢走半圈）",
          ],
          tip: "控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
  ],
  note: "第 1-2 周以适应为主，动作标准优先于数量；第 2-3 周逐步加组，第 4 周减量后复测。每周至少休息 2 天，训练后必须拉伸。",
  disclaimer: "本方案由规则引擎生成，仅作锻炼参考，如有伤病请遵医嘱",
}


const SAMPLE_FAIL: MyAnalysis = {
  date: "2026-05-10",
  batch: "2025—2026 学年第二学期",
  sex: "女",
  collegeYear: null,
  totalScore: 30.5,
  grade: "不及格",
  beatPercent: 0.7,
  dimensions: [
    {
      name: "速度",
      mine: 40.0,
      peer: 28.9,
    },
    {
      name: "力量",
      mine: 10.0,
      peer: 51.9,
    },
    {
      name: "耐力",
      mine: 10.0,
      peer: 26.9,
    },
    {
      name: "柔韧",
      mine: 80.0,
      peer: 87.5,
    },
    {
      name: "心肺",
      mine: 10.0,
      peer: 68.8,
    },
  ],
  items: [
    {
      name: "BMI",
      status: "measured",
      statusText: "已测量",
      valueText: "33.6",
      score: 60,
      tier: "及格",
    },
    {
      name: "肺活量",
      status: "measured",
      statusText: "已测量",
      valueText: "1638",
      score: 10,
      tier: "不及格",
    },
    {
      name: "50米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "10.64",
      score: 40,
      tier: "不及格",
    },
    {
      name: "坐位体前屈",
      status: "measured",
      statusText: "已测量",
      valueText: "20.3",
      score: 80,
      tier: "良好",
    },
    {
      name: "立定跳远",
      status: "measured",
      statusText: "已测量",
      valueText: "108",
      score: 10,
      tier: "不及格",
    },
    {
      name: "一分钟仰卧起坐",
      status: "measured",
      statusText: "已测量",
      valueText: "5",
      score: 10,
      tier: "不及格",
    },
    {
      name: "800米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "5′48″",
      score: 10,
      tier: "不及格",
    },
  ],
  history: [
    {
      date: "2026-05-10",
      score: 30.5,
      grade: "不及格",
    },
  ],
  itemTrends: [
    {
      name: "BMI",
      points: [
        {
          date: "2026-05-10",
          score: 60,
          grade: "及格",
        },
      ],
    },
    {
      name: "肺活量",
      points: [
        {
          date: "2026-05-10",
          score: 10,
          grade: "不及格",
        },
      ],
    },
    {
      name: "50米跑",
      points: [
        {
          date: "2026-05-10",
          score: 40,
          grade: "不及格",
        },
      ],
    },
    {
      name: "坐位体前屈",
      points: [
        {
          date: "2026-05-10",
          score: 80,
          grade: "良好",
        },
      ],
    },
    {
      name: "立定跳远",
      points: [
        {
          date: "2026-05-10",
          score: 10,
          grade: "不及格",
        },
      ],
    },
    {
      name: "一分钟仰卧起坐",
      points: [
        {
          date: "2026-05-10",
          score: 10,
          grade: "不及格",
        },
      ],
    },
    {
      name: "800米跑",
      points: [
        {
          date: "2026-05-10",
          score: 10,
          grade: "不及格",
        },
      ],
    },
  ],
}


const ADVICE_FAIL: MyAdvice = {
  focus: [
    "肺活量",
    "立定跳远",
    "一分钟仰卧起坐",
  ],
  shorts: [
    {
      item: "肺活量",
      value: 1638.0,
      score: 10,
      severity: "重度",
      peerAvg: 69.8,
    },
    {
      item: "立定跳远",
      value: 108.0,
      score: 10,
      severity: "重度",
      peerAvg: 52.0,
    },
    {
      item: "一分钟仰卧起坐",
      value: 5.0,
      score: 10,
      severity: "重度",
      peerAvg: 71.9,
    },
    {
      item: "800米跑",
      value: 347.6,
      score: 10,
      severity: "重度",
      peerAvg: 47.3,
    },
    {
      item: "50米跑",
      value: 10.64,
      score: 40,
      severity: "中度",
      peerAvg: 51.4,
    },
  ],
  weaks: [
    {
      item: "BMI",
      value: 33.62,
      score: 60,
      severity: "轻度",
      peerAvg: 91.6,
    },
  ],
  weeks: [
    {
      week: 1,
      stage: "适应期",
      stageNote: "按给定组数完成，动作标准优先于数量，练完不该有明显酸痛",
      setsAdd: 0,
      days: [
        {
          week: 1,
          day: 1,
          item: "肺活量",
          severity: "重度",
          minutes: 32,
          setsAdd: 0,
          actions: [
            "腹式深呼吸 每天3组×10次",
            "慢跑 15 分钟",
            "吹气球 3组×10次",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "",
        },
        {
          week: 1,
          day: 2,
          item: "立定跳远",
          severity: "重度",
          minutes: 22,
          setsAdd: 0,
          actions: [
            "双腿深蹲 3组×15次",
            "原地纵跳 3组×10次",
            "台阶单腿蹬伸 2组×10次/腿",
          ],
          tip: "落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒",
          note: "",
        },
        {
          week: 1,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "重度",
          minutes: 22,
          setsAdd: 0,
          actions: [
            "卷腹 3组×15次",
            "仰卧屈膝抬腿 3组×12次",
            "平板支撑 3组×30秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 1,
          day: 4,
          item: "肺活量",
          severity: "中度",
          minutes: 40,
          setsAdd: 0,
          actions: [
            "游泳 30 分钟（如有泳池，可替代本条慢跑）",
            "慢跑 25 分钟",
            "深呼吸+屏气练习 3组",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 2,
      stage: "加量期",
      stageNote: "每个力量动作增加 1 组，跑步类保持时长不变、略微提速",
      setsAdd: 1,
      days: [
        {
          week: 2,
          day: 1,
          item: "肺活量",
          severity: "重度",
          minutes: 35,
          setsAdd: 1,
          actions: [
            "腹式深呼吸 每天3组×10次",
            "慢跑 15 分钟",
            "吹气球 3组×10次",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "",
        },
        {
          week: 2,
          day: 2,
          item: "立定跳远",
          severity: "重度",
          minutes: 26,
          setsAdd: 1,
          actions: [
            "双腿深蹲 3组×15次",
            "原地纵跳 3组×10次",
            "台阶单腿蹬伸 2组×10次/腿",
          ],
          tip: "落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒",
          note: "",
        },
        {
          week: 2,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "重度",
          minutes: 26,
          setsAdd: 1,
          actions: [
            "卷腹 3组×15次",
            "仰卧屈膝抬腿 3组×12次",
            "平板支撑 3组×30秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 2,
          day: 4,
          item: "肺活量",
          severity: "中度",
          minutes: 41,
          setsAdd: 1,
          actions: [
            "游泳 30 分钟（如有泳池，可替代本条慢跑）",
            "慢跑 25 分钟",
            "深呼吸+屏气练习 3组",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 3,
      stage: "强化期",
      stageNote: "每个力量动作再加 1 组，或把组间休息从 45 秒压到 30 秒",
      setsAdd: 2,
      days: [
        {
          week: 3,
          day: 1,
          item: "肺活量",
          severity: "重度",
          minutes: 38,
          setsAdd: 2,
          actions: [
            "腹式深呼吸 每天3组×10次",
            "慢跑 15 分钟",
            "吹气球 3组×10次",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "",
        },
        {
          week: 3,
          day: 2,
          item: "立定跳远",
          severity: "重度",
          minutes: 31,
          setsAdd: 2,
          actions: [
            "双腿深蹲 3组×15次",
            "原地纵跳 3组×10次",
            "台阶单腿蹬伸 2组×10次/腿",
          ],
          tip: "落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒",
          note: "",
        },
        {
          week: 3,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "重度",
          minutes: 30,
          setsAdd: 2,
          actions: [
            "卷腹 3组×15次",
            "仰卧屈膝抬腿 3组×12次",
            "平板支撑 3组×30秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 3,
          day: 4,
          item: "肺活量",
          severity: "中度",
          minutes: 42,
          setsAdd: 2,
          actions: [
            "游泳 30 分钟（如有泳池，可替代本条慢跑）",
            "慢跑 25 分钟",
            "深呼吸+屏气练习 3组",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
    {
      week: 4,
      stage: "减量复测期",
      stageNote: "回落到第 1 周的量，让身体充分恢复，然后做复测",
      setsAdd: 0,
      days: [
        {
          week: 4,
          day: 1,
          item: "肺活量",
          severity: "重度",
          minutes: 32,
          setsAdd: 0,
          actions: [
            "腹式深呼吸 每天3组×10次",
            "慢跑 15 分钟",
            "吹气球 3组×10次",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "",
        },
        {
          week: 4,
          day: 2,
          item: "立定跳远",
          severity: "重度",
          minutes: 22,
          setsAdd: 0,
          actions: [
            "双腿深蹲 3组×15次",
            "原地纵跳 3组×10次",
            "台阶单腿蹬伸 2组×10次/腿",
          ],
          tip: "落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒",
          note: "",
        },
        {
          week: 4,
          day: 3,
          item: "一分钟仰卧起坐",
          severity: "重度",
          minutes: 22,
          setsAdd: 0,
          actions: [
            "卷腹 3组×15次",
            "仰卧屈膝抬腿 3组×12次",
            "平板支撑 3组×30秒",
          ],
          tip: "起身时呼气，不要用手抱头硬拉脖子，靠腹部发力",
          note: "",
        },
        {
          week: 4,
          day: 4,
          item: "肺活量",
          severity: "中度",
          minutes: 40,
          setsAdd: 0,
          actions: [
            "游泳 30 分钟（如有泳池，可替代本条慢跑）",
            "慢跑 25 分钟",
            "深呼吸+屏气练习 3组",
          ],
          tip: "用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）",
          note: "综合强化：用高一档强度，注意身体反应",
        },
      ],
    },
  ],
  note: "第 1-2 周以适应为主，动作标准优先于数量；第 2-3 周逐步加组，第 4 周减量后复测。每周至少休息 2 天，训练后必须拉伸。",
  disclaimer: "本方案由规则引擎生成，仅作锻炼参考，如有伤病请遵医嘱",
}


const SAMPLE_EXCELLENT: MyAnalysis = {
  date: "2026-05-23",
  batch: "2025—2026 学年第二学期",
  sex: "男",
  collegeYear: null,
  totalScore: 92.9,
  grade: "优秀",
  beatPercent: 99.6,
  dimensions: [
    {
      name: "力量",
      mine: 90.0,
      peer: 55.6,
    },
    {
      name: "柔韧",
      mine: 100.0,
      peer: 82.7,
    },
    {
      name: "心肺",
      mine: 85.0,
      peer: 71.3,
    },
  ],
  items: [
    {
      name: "BMI",
      status: "measured",
      statusText: "已测量",
      valueText: "23.5",
      score: 100,
      tier: "优秀",
    },
    {
      name: "肺活量",
      status: "measured",
      statusText: "已测量",
      valueText: "4701",
      score: 85,
      tier: "良好",
    },
    {
      name: "50米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "—",
      score: null,
      tier: "待评定",
    },
    {
      name: "坐位体前屈",
      status: "measured",
      statusText: "已测量",
      valueText: "26.4",
      score: 100,
      tier: "优秀",
    },
    {
      name: "立定跳远",
      status: "measured",
      statusText: "已测量",
      valueText: "250",
      score: 80,
      tier: "良好",
    },
    {
      name: "引体向上",
      status: "measured",
      statusText: "已测量",
      valueText: "21",
      score: 100,
      tier: "优秀",
    },
    {
      name: "1000米跑",
      status: "measured",
      statusText: "已测量",
      valueText: "—",
      score: null,
      tier: "待评定",
    },
  ],
  history: [
    {
      date: "2026-05-23",
      score: 92.9,
      grade: "优秀",
    },
  ],
  itemTrends: [
    {
      name: "BMI",
      points: [
        {
          date: "2026-05-23",
          score: 100,
          grade: "优秀",
        },
      ],
    },
    {
      name: "肺活量",
      points: [
        {
          date: "2026-05-23",
          score: 85,
          grade: "良好",
        },
      ],
    },
    {
      name: "50米跑",
      points: [
        {
          date: "2026-05-23",
          score: null,
          grade: "待评定",
        },
      ],
    },
    {
      name: "坐位体前屈",
      points: [
        {
          date: "2026-05-23",
          score: 100,
          grade: "优秀",
        },
      ],
    },
    {
      name: "立定跳远",
      points: [
        {
          date: "2026-05-23",
          score: 80,
          grade: "良好",
        },
      ],
    },
    {
      name: "引体向上",
      points: [
        {
          date: "2026-05-23",
          score: 100,
          grade: "优秀",
        },
      ],
    },
    {
      name: "1000米跑",
      points: [
        {
          date: "2026-05-23",
          score: null,
          grade: "待评定",
        },
      ],
    },
  ],
}


const ADVICE_EXCELLENT: MyAdvice = {
  focus: [],
  shorts: [],
  weaks: [],
  weeks: [],
  note: "无短板，维持现状即可",
  disclaimer: "本方案由规则引擎生成，仅作锻炼参考，如有伤病请遵医嘱",
}


/** 用报告 ID 选样本，方便开发时看三种状态 */
type Sample = 'pass' | 'fail' | 'excellent'

const pick = (reportId: string): Sample => {
  if (reportId.indexOf('fail') >= 0) return 'fail'
  if (reportId.indexOf('excellent') >= 0) return 'excellent'
  return 'pass'
}

const ANALYSES: Record<Sample, MyAnalysis> = {
  pass: SAMPLE_PASS,
  fail: SAMPLE_FAIL,
  excellent: SAMPLE_EXCELLENT,
}

const ADVICES: Record<Sample, MyAdvice> = {
  pass: ADVICE_PASS,
  fail: ADVICE_FAIL,
  excellent: ADVICE_EXCELLENT,
}

/** 深拷贝，避免调用方改到固定样本 */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export const mockAnalysisService: AnalysisService = {
  async getMyAnalysis(reportId) {
    return clone(ANALYSES[pick(reportId)])
  },
  async getMyAdvice(reportId) {
    return clone(ADVICES[pick(reportId)])
  },
}
