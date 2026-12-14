# 学生体质健康管理系统

系统由微信小程序、电脑管理端和 CloudBase 云函数组成，用于学生预约体测、查询成绩，以及教师管理场次、预约、学生和成绩。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `miniprogram/` | 微信原生 TypeScript 小程序，含学生端和手机现场工作台 |
| `admin-web/` | Vue 3 + TypeScript + Vite 电脑管理端 |
| `cloudfunctions/` | Node.js + TypeScript 云函数和业务逻辑 |
| `shared/` | 前后端共用的业务类型和接口约定 |
| `database/migrations/` | PostgreSQL 数据库结构迁移 |

页面负责展示和交互，通过 Service 调用业务；云函数处理身份校验和业务规则，再访问 PostgreSQL。小程序和电脑管理端独立运行，共用业务契约。详细设计和部署配置见 `docs/`。

## 环境要求

- Git、Node.js 22.13 或以上版本和 npm（CI 使用 Node.js 22）
- 微信开发者工具，用于打开、编译和预览小程序
- 本地启动管理端只需安装项目依赖。连接真实业务还需要已配置的 CloudBase、云函数和数据库

## 获取代码

```powershell
git clone https://github.com/lsnu-devlab/school-wechat.git
cd school-wechat
```

首次安装依赖：

```powershell
npm ci
npm ci --prefix admin-web
npm ci --prefix cloudfunctions
```

## 本地启动

### 微信小程序

用微信开发者工具打开仓库根目录，等待依赖安装完成，选择“工具 → 构建 npm”，然后点击“编译”。学生端和手机现场工作台都运行在小程序中。

### 电脑管理端

```powershell
npm run dev --prefix admin-web
```

按终端显示的本地地址在浏览器打开。若要调用真实业务服务，先按 [后端部署说明](docs/backend-deployment.md) 配置服务地址和账号。

### 云函数

云函数通过 CloudBase 部署，不会因本地启动前端而自动运行。安装依赖后可检查或构建：

```powershell
npm run check --prefix cloudfunctions
npm run build --prefix cloudfunctions
```

构建文件位于 `cloudfunctions/dist/`。部署前需准备 CloudBase 环境、数据库和环境变量；具体步骤及安全要求见 [后端部署说明](docs/backend-deployment.md)。不要把密钥提交到 Git。

## 协作流程

`main` 保存稳定版本，`develop` 用于日常集成。功能和修复从最新 `develop` 创建独立分支，完成后通过 PR 合回 `develop`；验收通过后，再由 `develop` 向 `main` 提交发布 PR。

以下命令使用新克隆仓库默认的 GitHub 远端名 `origin`。已有工作目录若将 GitHub 命名为 `github`，将命令中的 `origin` 换成 `github`。

```powershell
git fetch origin --prune
git switch develop
git pull --ff-only origin develop
git switch -c feat/简短主题
```

完成后提交并推送分支，在 GitHub 上创建 Pull Request：

```powershell
git add <本次修改的文件>
git commit -m "feat: 简述修改内容"
git push -u origin feat/简短主题
```

提交前运行与改动相关的检查。不要提交 `.env`、私钥、个人微信开发者配置、依赖目录或生成的构建文件。`.env.example` 可用于了解所需配置，真实值应通过安全渠道共享。

两个共享分支均要求通过 CI、同步目标分支并获得协作者批准后才能合并。合并已完成的功能分支可以删除；保留 `main` 和 `develop`。CI 负责检查与测试，不会自动部署云环境，详见 [CI 说明](docs/ci.md)。

## 相关说明

- [小程序开发约定](docs/miniprogram-development-guide.md)
- [前端页面规划](docs/frontend-plan.md)
- [管理端说明](docs/admin-frontend.md)
- [后端部署说明](docs/backend-deployment.md)
