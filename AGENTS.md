# 开发入口

修改本项目前先阅读 [原生小程序开发约定](docs/miniprogram-development-guide.md)，再查看本次涉及的源码和配置。文档中的未来目录和示例不是已经实现的功能。

本项目保持微信原生 TypeScript、WXML、WXSS、JSON 结构；基础 UI 优先使用已安装的 `tdesign-miniprogram`。页面协调交互，业务数据统一经 Service 获取；当前使用 Mock，后续在 Service 内部替换为真实数据源。按实际需求增加模块，不提前引入后端、数据库、管理后台或额外框架。

## Windows 约束

当前环境是 Windows 11 家庭版 中文版（版本号：25H2）/ pwsh7。

- 默认禁止使用 Bash 语法，除非确定 shell 处在 Linux 环境。
- 不要使用 Bash 引号/转义习惯；在 PowerShell 命令里，复杂正则优先用单引号包裹。
- 如果正则本身同时包含单引号和双引号，优先拆成多个简单 `rg` 命令。
- 执行多行 Python 禁止使用 Bash heredoc；改用 PowerShell here-string 管道传给 `python -`。
- pwsh 中，`foreach`、`if` 等语句块不能直接作为管道输入；先使用 `$()` / `@()` 包裹，或先赋值给变量。普通命令输出可直接进入管道。
- PowerShell 使用 `rg` 时，通配目录必须先用 `Get-ChildItem -Filter` 展开为真实路径，禁止直接把含 `*` 的搜索路径传给 `rg`。
