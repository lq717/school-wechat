# 本地材料预览夹具

sample.pdf/png/jpg 均为标注 SAMPLE ONLY 的文件，不含真实医学或个人信息。开发用 Vite 插件只在 serve 模式注入；仅对回环地址的 admin 响应中“免测申请预览 · 十二月体测”轮次补充附件 URL 和图片元数据。云端请求、其他轮次及生产构建不受影响。正式前端只消费 Service 返回的附件，不导入测试数据。

现有本地 SQL 不提供附件上传/签名，故使用此夹具核验文件显示。不要将夹具 URL 写入云端记录，也不要将这些文件放进正式 public 目录。关闭此预览可从 Vite plugins 中移除 exemptionMaterialsPreview。

验证：在现有 5173 前端和 5200 本地夹具服务运行时，执行 node tests/fixtures/verify-exemption-preview.cjs；不启动新服务。

当前统一使用 5200 本地后端。数据恢复命令：`node tests/fixtures/seed-exemption-preview.cjs`，通过现有学生账号创建3条待审核、1条已通过、1条已驳回申请；脚本检查本地开发标识，不操作云端。后端为内存数据库，进程重启会清空后加数据，需重新执行恢复脚本。
