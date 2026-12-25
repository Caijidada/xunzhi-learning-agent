# 开源依赖与借鉴

本项目采用成熟库，未复制 DeepTutor 的业务模块。当前没有做过与 DeepTutor 的运行效果对照，不能声称效果优于它。

| 项目 | 用途 | 许可证 |
| --- | --- | --- |
| [DeepTutor](https://github.com/HKUDS/DeepTutor) | 参考结构化内容块、按需章节生成和持久化设计 | Apache-2.0；未移植源码 |
| [FastAPI](https://github.com/fastapi/fastapi) | HTTP API | MIT |
| [Pydantic](https://github.com/pydantic/pydantic) | 输出结构校验 | MIT |
| [pypdf](https://github.com/py-pdf/pypdf) | 文本、目录与页码提取 | BSD-3-Clause |
| [rank-bm25](https://github.com/dorianbrown/rank_bm25) | 关键词检索 | Apache-2.0 |
| [jieba](https://github.com/fxsjy/jieba) | 中文分词 | MIT |
| [Vue](https://github.com/vuejs/core) / [Vite](https://github.com/vitejs/vite) | 页面与构建工具 | MIT |
| [CodeMirror](https://github.com/codemirror/dev) / [Lezer](https://lezer.codemirror.net/docs/guide/) | 源码阅读、语法高亮，以及在浏览器中解析 JavaScript、TypeScript、HTML、Java 与 Python 语法树 | MIT |
| [Dagre](https://github.com/dagrejs/dagre) | 架构图的有向图布局与连线路径 | MIT |
| [Playwright](https://github.com/microsoft/playwright) | 在隔离的 Chromium 中测试文件夹导入、跳转、学习记录和面试，仅用于开发测试 | Apache-2.0 |
| [ignore](https://github.com/kaelzhang/node-ignore) | 应用项目中的 .gitignore 规则 | MIT |
| [Lucide](https://github.com/lucide-icons/lucide) | 图标 | ISC；部分图标见依赖附带许可 |
| [Marked](https://github.com/markedjs/marked) | Markdown 显示 | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 富文本清理 | Apache-2.0 或 MPL-2.0 |

「读项目」还参考了 [dependency-cruiser 的依赖筛选与聚合](https://github.com/sverweij/dependency-cruiser/blob/main/doc/cli.md)、[VS Code 的导航历史](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/history/browser/historyService.ts)和 [Hypothesis 的标注定位](https://github.com/hypothesis/client/blob/main/src/annotator/anchoring/html.ts)。面试练习的测试与设计取舍方向参考 [Tech Interview Handbook](https://github.com/yangshun/tech-interview-handbook)。这些项目仅供设计参考，未移植其代码或题库。

准确版本保存在 `server/requirements-lock.txt` 和 `web/package-lock.json`。完整依赖及许可证以安装包随附的 LICENSE / 元数据为准。发布二进制或打包分发前应汇总所有直接和间接依赖的许可文本。

用户上传的 PDF 不属于项目源码，不随仓库分发；`data/` 已排除在 Git 之外。内置体验课程为本项目编写，不冒充上传教材或实时模型生成结果。
