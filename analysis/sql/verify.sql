-- 验证：全流程写入 PG 后库里有什么

\echo '=== 各表行数 ==='
SELECT 'fitness_raw'        AS 表, count(*) AS 行数 FROM fitness_raw
UNION ALL SELECT 'fitness_result',     count(*) FROM fitness_result
UNION ALL SELECT 'fitness_plan',       count(*) FROM fitness_plan
UNION ALL SELECT 'fitness_action_lib', count(*) FROM fitness_action_lib
UNION ALL SELECT 'fitness_batch',      count(*) FROM fitness_batch
UNION ALL SELECT 'fitness_export',     count(*) FROM fitness_export
ORDER BY 1;

\echo ''
\echo '=== 导出到库里的文档 ==='
SELECT name AS 名称, size_bytes / 1024 AS KB, updated_at AS 更新时间
  FROM fitness_export ORDER BY name;

\echo ''
\echo '=== 等级分布（应与 Excel 路径一致：优秀3 良好231 及格2317 不及格951 无法评定251）==='
SELECT grade AS 等级, count(*) AS 人数
  FROM fitness_result GROUP BY grade ORDER BY count(*) DESC;

\echo ''
\echo '=== 短板视图（验证 JSONB 视图可用）==='
SELECT item AS 项目, valid_total AS 有效人数,
       fail_count AS 不及格, fail_rate AS 不及格率
  FROM v_shortboard LIMIT 6;

\echo ''
\echo '=== 分区验证：每个分区多少行 ==='
SELECT tableoid::regclass AS 分区, count(*) AS 行数
  FROM fitness_raw GROUP BY 1 ORDER BY 1;
