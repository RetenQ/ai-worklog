# AI Worklog

跨多种 AI 编程工具与 IDE（**Antigravity**、**Codex**、**Cursor**、**VS Code**、**Claude Code**）的本地项目工作记录看板与桌面悬浮窗。

添加任意项目文件夹后，通过 **文件/Git 变更监听 + 本机 AI/IDE 会话只读解析** 双引擎融合（可选接入 DeepSeek / OpenAI 兼容 API 二次总结），自动记录并展示每个项目 **“最后一次更新做了什么”** 与历史时间线。

## 核心特性

- **多 AI / IDE 只读适配**：自动关联本机 Codex、Antigravity、Cursor、VS Code、Claude Code 的本地工作区会话记录。
- **文件与 Git 兜底**：基于 `chokidar` 防抖监听与 Git 状态/Commit/最近修改文件扫描，任何编辑器改代码均可记录。
- **可选大模型润色**：支持接入 DeepSeek 或任意 OpenAI 兼容接口（API Key 仅保存于本地 `data/worklog.db`，不写入源码）。
- **Web 看板**：支持批量扫目录导入、手动置顶、黑夜/白天配色切换、时间线回溯、手动补充/编辑记录及导出 `.ai-worklog/latest.json`。
- **Windows 桌面悬浮窗与开机自启**：基于 PyQt5 的置顶半透明极简悬浮窗与系统托盘图标，支持一键配置 Windows 用户级开机自启。
- **QuotaFloat 可选联动**：如本机安装了 [QuotaFloat](https://github.com/RetenQ/QuotaFloat-source)，自动以只读方式展示 Codex / Antigravity 剩余额度并支持一键唤起、关闭或随 AI Worklog 联动启动；未安装或关闭联动时两者均可完全独立运行。

## 环境要求

- **Node.js >= 24**（使用内置 `node:sqlite`）
- **Python 3.10+ & PyQt5**（仅桌面悬浮窗需要：`pip install PyQt5`）

## 快速启动（Windows）

- 双击 `Start-Worklog.bat`：启动本地后台服务（默认 `http://127.0.0.1:3847`）并打开 Web 看板。
- 双击 `Start-Floating.bat`：静默启动后台服务并弹出桌面悬浮窗。
- 双击 `Stop-Local.bat`：停止后台服务与悬浮窗进程。

## 开发与测试

```bash
npm install
npm run dev      # 同时启动后端热重载与 Vite 前端
npm run build    # 构建后端 TypeScript 与前端静态资源
npm test         # 运行自动化测试
```
