-- ============================================================
--  学生体质健康数据分析系统 · 数据库结构
--  PostgreSQL 16+
--
--  执行：
--    psql -U postgres -d fitness -f sql/01_schema.sql
--
--  设计要点见 docs/数据库设计.md
-- ============================================================

-- ------------------------------------------------------------
--  0. 清理（重建时用）
--
--  ⚠ 这段会删表。只用于本地开发/测试。
--    生产环境请手动注释掉。
-- ------------------------------------------------------------
DROP VIEW  IF EXISTS v_shortboard CASCADE;
DROP VIEW  IF EXISTS v_overview   CASCADE;
DROP TABLE IF EXISTS fitness_export     CASCADE;
DROP TABLE IF EXISTS fitness_plan       CASCADE;
DROP TABLE IF EXISTS fitness_result     CASCADE;
DROP TABLE IF EXISTS fitness_raw        CASCADE;
DROP TABLE IF EXISTS fitness_batch      CASCADE;
DROP TABLE IF EXISTS fitness_action_lib CASCADE;
DROP FUNCTION IF EXISTS ensure_month_partition(TIMESTAMP);


-- ------------------------------------------------------------
--  1. 批次表
--     一次导入 = 一个批次。用来做增量、回滚、追溯。
-- ------------------------------------------------------------
CREATE TABLE fitness_batch (
    batch_id     BIGSERIAL     PRIMARY KEY,
    batch_name   TEXT          NOT NULL UNIQUE,   -- 例如 0531体测数据
    source_file  TEXT,                            -- 原始文件名（可空）
    row_count    INTEGER       NOT NULL DEFAULT 0,
    imported_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
    note         TEXT
);

COMMENT ON TABLE  fitness_batch IS '导入批次，用于增量与回滚';
COMMENT ON COLUMN fitness_batch.batch_name IS '批次名，对应源文件的 _batch 列';


-- ------------------------------------------------------------
--  2. 原始体测数据（按测试时间做 RANGE 分区）
--
--     为什么分区：
--       · 体测天然按学期/批次增长，是典型的时间序列
--       · 按时间范围查（"这学期的"）能只扫对应分区
--       · 删旧数据 = DROP PARTITION，比 DELETE 快几个数量级
--
--     ★ 分区表的主键必须包含分区键，所以是 (id, test_time)
-- ------------------------------------------------------------
CREATE TABLE fitness_raw (
    id          BIGSERIAL,
    batch_name  TEXT          NOT NULL,
    record_no   BIGINT,                   -- 源文件里的记录号
    student_id  TEXT          NOT NULL,   -- 学号（HMAC 脱敏后，固定 13 字符）
    -- ★ name 可以为空：实测 31902 行里有 2137 行（6.7%）源数据就没名字。
    --   定成 NOT NULL 会在导入时直接炸 —— 真实数据永远比想象的脏。
    name        TEXT,
    -- ★ gender 除了 男/女 还有「无」（2127 行）。
    --   这是源数据里的真实取值，不能当脏数据丢掉：
    --   丢掉会让「按性别统计」的分母对不上。
    gender      TEXT          CHECK (gender IS NULL OR gender IN ('男', '女', '无')),
    item        TEXT          NOT NULL,   -- 测试项名称
    score       NUMERIC(8,2),             -- 统一单位后的数值成绩
    raw_score   TEXT,                     -- 原始成绩文本（保留可追溯）
    -- ★ 这两列看起来像"调试信息"，其实是**业务数据**：
    --   _conv_note    单位换算说明（如 3'17'' → 197 秒）
    --   _suspect_note 可疑标记（如 成绩异常偏大）
    --   agent1 用 _suspect_note 剔除可疑记录，缺了它等级分布会差 1~2 人。
    --   实测踩过：只搬了成绩列，结果「无法评定」从 251 变 250。
    conv_note    TEXT,
    suspect_note TEXT,
    -- 溯源：这条记录来自哪个文件、第几行（待审核报告要用）
    source_file TEXT,
    source_row  INTEGER,
    test_time   TIMESTAMP     NOT NULL,   -- 测试时间（分区键）
    PRIMARY KEY (id, test_time)
) PARTITION BY RANGE (test_time);

COMMENT ON TABLE  fitness_raw IS '原始体测长表，一行 = 一名学生的一个项目';
COMMENT ON COLUMN fitness_raw.student_id IS '已脱敏学号，原身份证号不入库';
COMMENT ON COLUMN fitness_raw.score IS '单位统一后的成绩（秒/厘米/毫升/次/公斤）';

-- ---- 已有数据的月份分区 ----
CREATE TABLE fitness_raw_2026_05 PARTITION OF fitness_raw
    FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

-- ---- 不建 DEFAULT 分区 ----
--
--  ★ 踩过的坑：建了 DEFAULT 分区之后，一旦真的有数据落进去，
--    再想给那个月份建正式分区就会失败：
--      ERROR: updated partition constraint for default partition
--             "fitness_raw_default" would be violated by some row
--    （把行搬走会违反 default 的约束）
--
--    两种解法：
--      A. 不建 default —— 插到没有分区的月份就报错
--      B. 建 default，但每次建新分区前先 detach → 建 → 搬行 → attach
--
--    选 A：报错是好事，逼着导入方先调 ensure_month_partition()。
--    选 B 的话，漏建分区不会报错，数据静默堆进 default，很难发现。
-- 索引（在父表上建，所有分区共享定义）
CREATE INDEX idx_raw_student ON fitness_raw (student_id);
CREATE INDEX idx_raw_item    ON fitness_raw (item);
CREATE INDEX idx_raw_batch   ON fitness_raw (batch_name);
CREATE INDEX idx_raw_time    ON fitness_raw (test_time);

-- ★ 这里**故意不加唯一索引**
--
--  实测：源数据里按 (学号, 测试项, 测试时间) 有 382 行重复，涉及 180 人，
--  其中 176 组是**同一时刻成绩不同**，例如：
--      S0395... 立定跳远 2026-05-30 10:58  201.0  vs  0.0
--      S0829... 体重     2026-05-24 10:11   54.0  vs  54.7
--
--  这些是真实的复测/重复导出痕迹，**该怎么取是该分析层决定的事**
--  （取最大？取最后一次？还是标记待人工核对？）。
--
--  原始表只负责忠实存档。加了唯一约束就等于在存储层偷偷做了业务决策，
--  而且丢哪一条是不可控的 —— 实测会导致等级分布差 1~2 人。
--
--  去重放在 agent1 的分析逻辑里做，那里有上下文、有报告、可追溯。
CREATE INDEX idx_raw_dupcheck
    ON fitness_raw (student_id, item, test_time);


-- ------------------------------------------------------------
--  3. 按月自动建分区的函数
--     新批次进来时调用 ensure_month_partition('2026-11-15')
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION ensure_month_partition(p_ts TIMESTAMP)
RETURNS TEXT AS $$
DECLARE
    m_start  DATE := date_trunc('month', p_ts)::date;
    m_end    DATE := (m_start + INTERVAL '1 month')::date;
    tname    TEXT := 'fitness_raw_' || to_char(m_start, 'YYYY_MM');
    n        INTEGER;
BEGIN
    SELECT count(*) INTO n
      FROM pg_class c
      JOIN pg_inherits i ON i.inhrelid = c.oid
      JOIN pg_class p    ON p.oid = i.inhparent
     WHERE p.relname = 'fitness_raw' AND c.relname = tname;

    IF n = 0 THEN
        EXECUTE format(
            'CREATE TABLE %I PARTITION OF fitness_raw '
            'FOR VALUES FROM (%L) TO (%L)', tname, m_start, m_end);
        EXECUTE format('CREATE INDEX ON %I (student_id)', tname);
        RETURN 'created ' || tname;
    END IF;
    RETURN 'exists  ' || tname;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION ensure_month_partition IS
    '按测试时间自动建月度分区；已存在则跳过';


-- ------------------------------------------------------------
--  4. 分析结果（一人一行）
--     明细用 JSONB：分数/等级/短板这类结构还在变，
--     拆成关系表会把改字段变成改表结构。
-- ------------------------------------------------------------
CREATE TABLE fitness_result (
    -- ★ 主键是 (学号, 测试日期)，**不是只有学号**
    --   实测：3753 条记录对应 3555 名学生 —— 有 198 人测了两次。
    --   只用 student_id 做主键会把复测的那条覆盖掉，
    --   等级分布从 2317/951 变成 2205/931，看着像数据错了。
    student_id  TEXT          NOT NULL,
    test_date   DATE          NOT NULL,
    name        TEXT,
    gender      TEXT,
    grade       TEXT,                     -- 优秀/良好/及格/不及格/无法评定
    total       NUMERIC(5,2),             -- 总分
    detail      JSONB,                    -- 各项目：成绩/分数/是否缺测
    shortboard  JSONB,                    -- 短板清单
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, test_date)
);

CREATE INDEX idx_result_grade  ON fitness_result (grade);
CREATE INDEX idx_result_date   ON fitness_result (test_date);
CREATE INDEX idx_result_gender ON fitness_result (gender);

COMMENT ON COLUMN fitness_result.detail IS
    '{"800米跑":{"score":72,"value":215.0,"note":""}, ...}';
COMMENT ON COLUMN fitness_result.shortboard IS
    '[{"项目":"800米跑","严重程度":"重度","得分":47.3}, ...]';


-- ------------------------------------------------------------
--  5. 训练计划（一人一行）
-- ------------------------------------------------------------
CREATE TABLE fitness_plan (
    student_id  TEXT          NOT NULL,
    test_date   DATE          NOT NULL,
    plan        JSONB         NOT NULL,   -- 四周计划（动作只存 ID）
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, test_date)   -- 同上：一人可能有多次
);

COMMENT ON TABLE fitness_plan IS
    '动作文本在 fitness_action_lib 里，这里只存 ID，避免重复膨胀';


-- ------------------------------------------------------------
--  6. 动作库（配置，全局一份）
-- ------------------------------------------------------------
CREATE TABLE fitness_action_lib (
    item      TEXT   NOT NULL,   -- 测试项
    direction TEXT,              -- 维度：有氧耐力/速度/力量…
    severity  TEXT   NOT NULL,   -- 重度/中度/轻度
    actions   JSONB  NOT NULL,   -- ["双腿深蹲 3组×15次", ...]
    tips      TEXT,              -- 要点
    PRIMARY KEY (item, severity)
);


-- ------------------------------------------------------------
--  7. 导出给前端的数据（按 name 区分）
--     name = frontend / frontend_full
-- ------------------------------------------------------------
CREATE TABLE fitness_export (
    name        TEXT          PRIMARY KEY,
    payload     JSONB         NOT NULL,
    size_bytes  BIGINT,
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

COMMENT ON COLUMN fitness_export.name IS
    'frontend=聚合版(可公开) / frontend_full=个人版(带权限过滤)';


-- ------------------------------------------------------------
--  8. 只读视图：前端常用的两个聚合
-- ------------------------------------------------------------

-- 整体概况
CREATE VIEW v_overview AS
SELECT
    count(*)                                      AS record_count,
    count(DISTINCT student_id)                    AS student_count,
    count(DISTINCT test_time::date)               AS test_days,
    count(*) FILTER (WHERE gender = '男')         AS male_count,
    count(*) FILTER (WHERE gender = '女')         AS female_count
FROM fitness_raw;

-- 各项目不及格情况（按不及格率降序）
-- 明细在 JSONB 里，先横向展开成 (项目, 分数) 再聚合
CREATE VIEW v_shortboard AS
SELECT
    item,
    count(*)                              AS total,
    count(score)                          AS valid_total,
    count(*) FILTER (WHERE score < 60)    AS fail_count,
    round(100.0 * count(*) FILTER (WHERE score < 60)
          / greatest(1, count(score)), 1) AS fail_rate
FROM (
    SELECT d.key AS item,
           (d.value ->> 'score')::numeric AS score
    FROM fitness_result r,
         LATERAL jsonb_each(r.detail) AS d
) t
GROUP BY item
ORDER BY fail_rate DESC;


-- ------------------------------------------------------------
--  9. 权限（按需启用）
-- ------------------------------------------------------------
-- 分析引擎只读原始、只写结果
-- CREATE ROLE fitness_etl LOGIN PASSWORD '...';
-- GRANT SELECT ON fitness_raw TO fitness_etl;
-- GRANT INSERT, UPDATE ON fitness_result, fitness_plan TO fitness_etl;
-- GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO fitness_etl;
