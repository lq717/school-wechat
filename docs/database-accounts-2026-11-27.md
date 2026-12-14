# 数据库账号明细与凭据取用

2026-11-27。用户明确要求创建最高权限数据库管理账号；已通过腾讯云官方 CreateAccount 创建 sports_superadmin，Type=tencentDBSuper，RequestId=d93832bb-77dd-4334-b615-deccda06779b。已用只读 SQL 确认存在并属于 pg_tencentdb_superuser。

## 共同连接配置

| 项目 | 值 |
| --- | --- |
| CloudBase 环境 | sports-project-dev-d0c0vbf2ec085 |
| 地域 | ap-shanghai |
| 数据库实例 / 数据库名 | postgres-3wcf5w26 |
| 私网主机 / 端口 | 172.17.0.12 / 5432 |
| VPC / 子网 | vpc-i67z5qxy / subnet-67t75gsb |
| TLS | verify-full，rejectUnauthorized=true，保护地址 IP SAN 必须匹配 |
| PEM CA 文件 | E:\Github\school_pro\wechat_pro\Tencent-SSL\TencentDB-PG-SSL-CA\ca.pem |
| 正式业务 pg.Pool | max=2，sports_app |
| 迁移专用池 | max=1，sports_migrator |

连接需从可达上述 VPC 的网络发起。本机仅有地址与密码不代表能直接连接私网。

## 项目账号

| 名称 | 类型 / 用途 | 已读回的权限 |
| --- | --- | --- |
| sports_superadmin | tencentDBSuper，人工数据库管理 | LOGIN，pg_tencentdb_superuser 成员，目标库 CONNECT/CREATE |
| sports_migrator | normal，执行版本化迁移 | LOGIN，无权限组，目标库 CONNECT/CREATE |
| sports_app | normal，五个正式业务云函数 | LOGIN，fitness_runtime 成员，目标库 CONNECT；不能 CREATE schema |
| fitness_runtime | NOLOGIN 权限组，没有密码 | 供 0005 授予业务表权限；目前尚无 fitness 表 |

腾讯云不开放用户自建原生 SUPERUSER；tencentDBSuper 是其提供的高权限替代管理类型，不等同于绕过一切平台限制。sports_superadmin 的 rolsuper/rolcreaterole/rolcreatedb/rolbypassrls 目录标志读回均为 false，管理能力通过腾讯云 pg_tencentdb_superuser 组提供；不能只依据这些标志否定腾讯云扩展权限，也不能据此宣称已经测试所有管理操作。官方说明该组包含角色管理、建库、RLS 绕过等扩展能力，部分平台系统对象/文件操作受限。本轮仅验证创建结果和成员关系，尚未用新管理账号完成私网密码登录或写入能力测试。

此账号只供人工运维，不替换 sports_app 或迁移账号，不把高权限凭据部署到业务函数。

## 安全取得密码或 DATABASE_URL

三个项目登录账号使用各自独立的随机密码。本机仅保存 Windows 当前用户 DPAPI 密文：cloudfunctions/.env.plan-b-accounts.local 和 cloudfunctions/.env.plan-b-superadmin.local，均已确认 Git 忽略。需要以同一个 Windows 用户在 PowerShell 执行；默认查询只打印非敏感信息。

```powershell
# 查询账号信息（不打印密码）
& 'E:\Github\school_pro\wechat_pro\cloudfunctions\scripts\get-db-account.ps1' -Account sports_superadmin

# 将对应密码复制到本机剪贴板，用于数据库客户端密码框
& 'E:\Github\school_pro\wechat_pro\cloudfunctions\scripts\get-db-account.ps1' -Account sports_superadmin -CopyPassword

# 或复制已经正确 URL 编码的 DATABASE_URL
& 'E:\Github\school_pro\wechat_pro\cloudfunctions\scripts\get-db-account.ps1' -Account sports_superadmin -CopyConnectionString

# 将 -Account 改为 sports_migrator 或 sports_app，可取得另外两个账号
# 使用完毕后清除当前剪贴板；不清除 Windows 已保存的剪贴板历史
Set-Clipboard -Value ''
```

复制连接串只包含连接信息；使用现有 pg.Pool 时仍须提供 PGSSLMODE=verify-full 和 PGSSLROOTCERT 等服务端配置，不通过 URL 参数关闭校验。原始密码填写密码框，不手工把 %40 当成密码；连接串命令会统一编码特殊字符。

脚本不会输出明文密码或连接串，也不会自动执行剪贴板复制；只有用户显式指定对应开关才复制。DPAPI 密文依赖当前 Windows 用户的解密能力，应在用户自己的密码管理器中妥善接收并保管，不能仅将密文复制到另一台机器就期望可用。

## 原有登录角色清单

以下为 pg_roles 中 rolcanlogin=true 的其余角色快照，不包含其密码、不读取口令哈希、不变更平台账号。平台内部角色用途以腾讯云管理为准，不将其当作项目交付账号。目录角色名称中连字符与下划线有区别，不能互换。

| 角色 | 目录 / 成员关系摘要 |
| --- | --- |
| cloudbase_postgres_postgres_3wcf5w26 | 之前成功 SELECT 的平台管理账号；BYPASSRLS，属于多个 CloudBase 管理组及 pg_tencentdb_superuser；使用用户既有密码 |
| root_postgres-3wcf5w26 | pg_tencentdb_superuser 成员；本机没有其已验证密码 |
| cloudbase_admin_postgres-3wcf5w26 | pg_tencentdb_superuser 成员 |
| cloudbase_admin_postgres_3wcf5w26 | 多个平台管理组成员，包括 pg_tencentdb_superuser |
| cloudbase_auth_admin_postgres_3wcf5w26 | 平台 Auth 角色 |
| cloudbase_authenticator | anon/authenticated/service_role 成员 |
| cloudbase_etl_admin_postgres_3wcf5w26 | BYPASSRLS，平台 privileged 组成员 |
| cloudbase_functions_admin_postgres_3wcf5w26 | 平台函数角色 |
| cloudbase_read_only_user_postgres_3wcf5w26 | BYPASSRLS，平台角色 |
| cloudbase_realtime_admin_postgres_3wcf5w26 | anon/authenticated/service_role 成员 |
| cloudbase_storage_admin_postgres_3wcf5w26 | cloudbase_authenticator 成员 |
| cloudbase_supavisor_postgres_3wcf5w26 | 平台连接池角色；目标库 CONNECT 读回为 false |
| pgdoc_admin_role | 统计/配置读取和信号相关预设组成员；目标库 CONNECT 读回为 false |
| postgres | 平台内部原生 SUPERUSER，非本次创建，不能交付其平台口令 |
| tencentdb_admin_q2u89jby | pg_tencentdb_superuser 成员 |
| tencentdb_cloudbase_root | 目录 CREATEROLE/CREATEDB=true，pg_tencentdb_superuser 成员 |

本次创建高权限账号未执行迁移、建表、业务写入或函数部署；原有两个普通账号权限保持不变。

参考：[CreateAccount](https://cloud.tencent.com/document/product/409/109071)、[腾讯云用户与权限](https://www.tencentcloud.com/zh/document/product/409/43242)。
