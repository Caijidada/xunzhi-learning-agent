# 循知 · XunZhi [![GitHub Actions 检查状态](https://github.com/Caijidada/xunzhi-learning-agent/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/Caijidada/xunzhi-learning-agent/actions/workflows/check.yml)

![循知，读项目、学教材、用源码练面试。右图是从 Vue 页面到 Python 借书函数的调用路径](docs/images/cover.svg)

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#读项目">读项目</a> ·
  <a href="#源码面试与学习记忆">源码面试</a> ·
  <a href="#技术亮点">技术亮点</a> ·
  <a href="#读教材">读教材</a>
</p>

**循知是一个在本机运行的个人学习 Agent。** 选一个项目文件夹，沿着一次点击从前端读到后端。遇到不懂的代码，选中几行问 AI，点回答里的引用回到源码。也可以导入 PDF，按章学习，随时翻回原页。

**无需密钥即可试用。** 浏览器在本地生成导读和架构图，支持流程追踪、源码检索和面试自评。[配置模型](#模型配置与数据边界)后，向 AI 提问前可以预览代码片段。

![书架示例中选中了 service.py 第 5 至 6 行，右侧问题附带同样的文件名和行号，尚未发送](docs/images/project-selection.png)

> 书号 999 根本不存在，为什么借书时也会收到“暂无库存”？

看看高亮区域上方的第 4 行。`inventory.get(book_id, 0)` 在查不到书号时返回 0，接下来的判断就分不清“没有这本书”和“这本书已借完”。你可以在[书架示例](web/src/projects/example.ts)中核对这几行，再试着给这两种情况各写一个测试。

## 快速开始

建议使用 Python 3.12、Node.js 22.12+ 和支持文件夹选择的浏览器。以下命令适用于 macOS 和 Linux。

```sh
git clone https://github.com/Caijidada/xunzhi-learning-agent.git
cd xunzhi-learning-agent
python3.12 scripts/setup.py
.venv/bin/python scripts/dev.py
```

打开 [本地学习空间](http://127.0.0.1:5173/)，选择 **读项目 → 试读书架示例 → 业务流程**。你会看到一条有四步的借书请求。想读自己的仓库，点「选择项目文件夹」即可，无需先安装那个项目的依赖。

<details>
<summary>安装脚本做了什么？如何手动启动或停止？</summary>

[安装脚本](scripts/setup.py)创建虚拟环境，按锁定版本安装前后端依赖，再做环境检查。首次安装需要联网。也可以在仓库根目录逐条执行。

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r server/requirements-lock.txt
npm --prefix web ci
.venv/bin/python scripts/doctor.py
.venv/bin/python scripts/dev.py
```

[开发脚本](scripts/dev.py)会同时启动本机 API（8000）和前端（5173），按 Ctrl+C 停止。更新 Python 代码或修改 `.env` 后需重启。若希望只运行一个服务，先停止开发脚本，再执行以下命令，访问 [本机 8000 端口](http://127.0.0.1:8000/)。

```sh
npm --prefix web run build
.venv/bin/python -m uvicorn server.app.main:app --host 127.0.0.1 --port 8000
```

</details>

## 读项目

### 一个按钮，四处源码

在书架示例里，页面只负责显示借阅结果。要找到扣库存的地方，可以从按钮一路往下查，也可以从写入库存的那一行反查调用方。

| 步骤 | 在哪里看 | 发生了什么 |
| --- | --- | --- |
| 1. 点击事件 | `web/Bookshelf.vue` 第 6–9、13 行 | 「借一本书」绑定了 `borrow()`，点击后调用 `borrowBook(1)`。 |
| 2. 客户端请求 | `web/api.ts` 第 1–6 行 | `borrowBook(id)` 把书号拼进 URL，再发出 POST 请求。 |
| 3. 后端路由 | `server/main.py` 第 6–8 行 | FastAPI 从路径取出 `book_id`，把业务函数的返回值放进 `message`。 |
| 4. 库存分支 | `server/service.py` 第 3–8 行 | 第 5 行判断库存是否不足。第 6 行提前返回时，第 7 行的扣减不会执行。 |

| [业务流程 · 对照请求和路由](docs/images/project-flow.png) | [架构图 · 查看谁调用了谁](docs/images/project-architecture.png) |
| :---: | :---: |
| ![流程第三步展示 fetch 的请求方法以及 FastAPI 的路由定义](docs/images/project-flow.png) | ![按文件查看架构，选中 main.py 后显示相邻文件和对应行号](docs/images/project-architecture.png) |

两张图都来自内置示例。点图可放大，也可以直接看[示例源码](web/src/projects/example.ts)和[正反向追踪测试](web/tests/project-flow.test.mjs)。

### 换成自己的仓库

| 你想弄清楚的事 | 在循知里怎么做 |
| --- | --- |
| 第一天接手，先读什么？ | 打开[项目导读](docs/images/project-guide.png)，先看项目说明、入口文件、目录职责和建议顺序。可按路径筛选目录，在文件内查找符号，沿「关联文件」跳到定义或引用方。 |
| 一个模块与哪些文件有关？ | 架构图可按目录聚合，也能展开到文件。搜索目标后点「只看相邻」，从关系列表打开两端源码，或点「追踪流程」。图中会区分函数调用、接口请求与单纯导入。 |
| 这几行为什么会执行？ | 点行号，按住 Shift 再点另一行，或直接拖选代码。点「追踪选区」查看候选路径，点「从终点反查」寻找上游。遇到分支可以换一个入口再看。 |
| AI 在解释哪段代码？ | 「询问选中行」会带上实际选区。「问问这一步」还会优先带上调用的另一端。先预览片段再发送，点回答里的引用核对源码，点「返回上一处」回到原位置。 |
| 如何只在本机查找？ | 保持自动 AI 导读关闭，在问答栏选择「只检索」。输入方法名或问题，查看匹配的文件、行号和代码。详见[数据边界](#数据去向与本机备份)。 |

## 源码面试与学习记忆

在第四步打开 `server/service.py`，选中第 3–8 行的 `borrow_book` 函数。点 **面试训练 → 选中代码 → 边界与测试 → 开始本地练习**。

> 库存分别为 0 和 1 时，除了返回消息，还应该验证什么？

| [对照源码自评](docs/images/project-interview.png) | [回到上次练过的题](docs/images/project-memory.png) |
| :---: | :---: |
| ![本地练习依据 available 小于 1 的判断，要求设计库存为 0 和 1 的测试](docs/images/project-interview.png) | ![项目记忆显示阅读位置、面试作答、关联行号和重练入口](docs/images/project-memory.png) |

左图的回答提到了借阅成功，却漏掉了一个断言。**只剩一本时，借出后库存应从 1 变成 0。** 这次自评勾选了三项中的两项，右图就记录为 67 分。点「重练此题」可以重新作答。

- **选题与追问**　范围可选整个项目、当前文件或选中代码。练习方向包括读懂实现、边界与测试、设计取舍。选择「让 AI 出题」后，先自己回答，再提交点评。可以点引用查源码，回来继续写草稿，或根据点评接受追问。
- **复盘与重练**　本次训练按每题最近一次结果统计，低于 70 分的题优先重练。要跨次保留，请在提交前打开「学习记忆 → 开启项目记忆」。下次重选目录后，从「面试」找到原题，重练时不会提前显示旧答案。
- **接着读**　记忆还会保存阅读位置、书签笔记和 AI 问答。读完文件后手动标记已读，按问题、笔记或文件名查找记录，点行号回到源码。可以标记掌握、暂停记录或清空当前版本。

## 技术亮点

前端使用 **Vue 3 + TypeScript**，后端使用 **Python + FastAPI + Pydantic**。浏览器负责分析源码，后端按需调用模型。项目记忆留在浏览器，教材和讲义进度写入本机 SQLite。

### 循知怎么从 TypeScript 找到 Python 函数？

前端请求里是变量 `id`，后端路由里是 `{book_id}`。直接搜索完整 URL 找不到另一端。循知从两边提取方法和路径，把动态参数统一写成 `{}`。

```text
web/api.ts       fetch('/books/' + id + '/borrow', { method: 'POST' })
                               ↓
                 POST /books/{}/borrow
                               ↑
server/main.py   @app.post("/books/{book_id}/borrow")
```

循知只在匹配到唯一的处理函数时连线。如果两个函数注册了相同的方法和路径，这一步就停下来，避免指错文件。可以在[跨语言测试](web/tests/project-flow.test.mjs)里看到这两种情况。

### 从源码关系到可核对的回答

阅读器、关系图、问答和面试共用同一种定位信息，即文件相对路径和起止行号。从架构图跳到代码、追问某一步或重练一道题时，循知都用这组信息找回原文。

| 关键设计 | 工作原理与验证 |
| --- | --- |
| 分阶段索引 | [Web Worker](web/src/projects/project.worker.ts) 先[筛选文件](web/src/projects/scan.ts)、生成导读并建立行号索引，再补充调用关系。即使关系解析失败，仍可读代码和检索。 |
| 双向追踪 | [Lezer 语法树解析](web/src/projects/flow.ts)提取事件、导入、函数和路由。[反向追踪](web/src/projects/flowTrace.ts)时沿调用所在函数向上查找，单纯导入不会算成一次调用。 |
| 架构可视化 | [目录聚合](web/src/projects/architecture.ts)把多条关系合并为一条边，保留每次调用两端的行号。[Dagre](web/src/projects/architectureLayout.ts) 负责布局，搜索可以定位画面外的节点。[图关系测试](web/tests/project-architecture.test.mjs) |
| 选区优先 | [CodeMirror](web/src/projects/SourcePane.vue) 保留高亮。[检索器](web/src/projects/retrieval.ts)把选区原文固定在首段，优先补上流程另一端，再按符号、路径和关键词排序。切换选区后会[丢弃过期结果](web/src/projects/useProject.ts)。 |
| 引用校验 | [问答接口](server/app/project_assist.py)拒绝本轮没有提供的片段 ID，选行提问还要求第一段回答引用选区。点击引用时，用本轮片段定位文件和行号。[异常用例](server/tests/test_project_assist.py) |
| 面试评分 | [本地练习](web/src/projects/interview.ts)从简单整数判断中构造边界输入。[AI 出题与点评](server/app/project_interview.py)共用当轮片段，分别校验输出结构。提示词要求模型按事实准确性（50 分）、源码依据（30 分）、推理与表达（20 分）评分。模型评分仅供参考。[接口测试](server/tests/test_project_interview.py) |
| 版本校验 | [项目快照](web/src/projects/memory.ts)由项目名、相对路径和文件内容的 SHA-256 摘要标识。手动复制旧版记录后，变更文件的跳转会停用。重练前还会核对原题依赖的每个文件。[版本测试](web/tests/project-memory.test.mjs) |

### 静态分析的范围

目前覆盖 Vue、JavaScript / TypeScript、JSX / TSX、Python 和 Java 的部分常见写法。[回归用例](web/tests/project-flow.test.mjs)包含 Vue 到 FastAPI、TSX 到 Spring，以及 Flask 和 Express 路由。文件能打开，不代表所有调用都能解析。

流程展示一条有源码依据的候选路径，每次最多 12 步。动态分派、依赖注入、代理改写和运行时配置都可能改变实际走向。循知只读所选目录，不执行项目。引用校验能检查片段是否存在，结论仍需对照源码和运行结果核实。

<details>
<summary>大仓库的读取与显示上限</summary>

| 环节 | 当前上限 |
| --- | --- |
| [目录读取](web/src/projects/scan.ts) | 常见 UTF-8 源码、说明与部分配置。最多 1,500 个文件，合计 16 MiB，单文件 256 KiB。含超过 4,000 字符长行的文件会跳过。目录栏列出跳过原因。 |
| [关系解析](web/src/projects/flow.ts) | 最多 500 个源码文件、3,145,728 个字符、50,000 个事件或调用位置、12,000 条关系。超出范围时页面会提示分析不完整。 |
| [图形展示](web/src/projects/architecture.ts) | 一屏最多展示 14 个节点、32 条连线。可通过搜索或聚焦相邻节点切换范围。 |

</details>

## 读教材

导入有文字层的 PDF，循知按目录组织正文，把导读、致谢等内容单独收起。先填写学习目标、已有基础和讲解偏好，打开想学的小节时再生成讲义。什么时候进入下一节，由你决定。

![内置课程中选中一段讲义，右侧输入框自动引用原话，学习者可以继续追问](docs/images/ask-selection.png)

| 学习场景 | 可以做什么 |
| --- | --- |
| 先了解大意，再深入读 | 快速学习聚焦必要目标，完整学习分批讲解并保留提取到的原文与代码。两个版本生成后可来回切换，各自保存书签。 |
| 术语、代码或流程没看懂 | 选中原句或代码行追问，点来源回到 PDF 对应页。导师可选择类比、对照表、例题、代码走读或交互演示。走读由模型编排，代码不会实际运行。 |
| 等待讲义或中途离开 | 准备讲义时可复习之前学过的内容，打开知识点再返回。讲义就绪后手动进入。暂停生成后可从已保存的批次继续。 |
| 回顾与复习 | 每日任务参考书签和待复习记录。可重做原题、写复习笔记、查看知识目标下的独立答对和提示使用情况。专注计时、经验和章节进度单独记录。 |

<details>
<summary>讲义如何生成、审校和断点续做</summary>

1. [原文检索](server/app/materials.py)保留 PDF 物理页码。选区和问题参与中文分词与 BM25 检索，优先考虑当前小节，最多取 6 个候选片段。
2. [规划与讲授](server/app/lessons.py)按每批 6 段原文提取带来源的知识目标，再按每批 4 段生成讲义。快速版和完整版都扫描本节已提取的材料。
3. [审校工作流](server/app/teaching_workflow.py)核对知识点、代码和引用。发现问题时，规划角色最多两轮使用[只读工具](server/app/source_tools.py)在当前课程内查证，讲授角色修正一次，再复核。复核失败会保留草稿。
4. 每批通过后写入 [SQLite 检查点](server/app/store.py)。重试可复用已完成批次，原文变化时拒绝混用旧稿。提问、练习和复习记录关联当时的章节与讲义版本。

</details>

开发时使用过李博杰的开源教材[《深入理解 AI Agent》](https://github.com/bojieli/ai-agent-book)，可从作者的 ai-agent-book 仓库获取 PDF 后自行导入。当前单份文件上限为 50 MiB、600 页，扫描件需先做 OCR。

## 模型配置与数据边界

在「模型设置」填写服务基础地址、协议、模型名和密钥，点击「保存并测试连接」。连接测试会发出实际请求。**只想问代码或练 AI 面试，配置「辅导答疑」即可。** AI 项目导读使用「课程规划」。生成 AI 讲义需要课程规划、讲义生成和内容审校，可共用一个模型。

| 服务 | 当前支持情况 |
| --- | --- |
| DeepSeek | 用真实请求验证过项目导读、选行答疑、面试出题与点评，以及教材规划、讲授和审校。 |
| OpenAI 及兼容服务 | 已适配 Chat Completions，使用模拟响应验证协议。未逐家实测，暂不支持 Responses。 |
| Anthropic Claude | 已适配原生 Messages 和用量解析。已做模拟测试，尚未用真实 Claude 密钥联调。 |

<details>
<summary>环境变量、模型切换和费用控制</summary>

也可以复制 [配置模板](.env.example) 为 `.env`，填入 `LLM_API_KEY`、`LLM_MODEL` 和 `LLM_BASE_URL`。界面保存的角色配置优先于角色环境变量，最后才使用全局默认值。密钥保存在本机后端配置中，文件没有加密，请保护本机账户和文件权限。

新任务使用新配置，续做任务沿用记录的模型、协议和地址。要切换旧任务的模型，可以选择「用当前配置重新生成」。用量页可按角色查看请求、耗时与 token。每个任务可限制请求次数，包含重试。配置费率后可估算费用，实际金额以服务商账单为准。

[角色路由](server/app/model_routing.py) · [协议适配](server/app/provider.py) · [请求预算](server/app/usage.py)

</details>

### 数据去向与本机备份

- **打开目录时**，文件默认留在浏览器。扫描器应用浏览器提供的 `.gitignore` 规则，跳过隐藏文件、依赖、构建产物和疑似凭据。过滤可能有遗漏。勾选自动 AI 导读后，选择目录即会发送代表片段。
- **使用项目 AI 时**，本机后端把相对路径、行号和代码片段发给所选模型。导读和答疑每次最多 12 段、共 24,000 个源码字符，答疑另含问题及最近最多四轮 AI 对话。面试界面每轮最多取 6 段，点评另含题目和作答。小项目可能全部落在预算内，请先预览。
- **开启项目记忆后**，位置、摘要、问答、笔记与作答保存在当前浏览器的本地存储。不会专门存一份仓库副本，文字记录仍可能包含代码。不同浏览器或端口不共享记忆。清除站点数据会删除这些记录。
- **读教材时**，课程、PDF 和学习记录默认存放在本机 `data/`。使用 AI 时会发送相关教材片段及问题。可导出 Markdown 讲义，或备份含原 PDF 和数据库的资料包。资料包不含模型配置密钥和浏览器里的项目记忆。[恢复前](server/app/portable_backup.py)会校验文件并备份现有数据。

## 运行测试

[持续集成](.github/workflows/check.yml)运行后端测试、前端单测、Vue 类型检查和生产构建。当前版本本地通过 94 项后端测试、35 项前端测试。浏览器回归与真实模型验证单独运行。

```sh
.venv/bin/python -m pytest server/tests -q
npm --prefix web test
npm --prefix web run build
```

<details>
<summary>复现书架示例的浏览器测试和真实模型验证</summary>

[Playwright 回归](web/tests/project-workspace.e2e.mjs)使用临时目录、独立数据库和模拟模型。它会顺查和反查借书流程，核对选区和引用，切换架构图，重新打开项目重练原题，并检查文件变化后的定位保护与窄屏布局。

完成上方构建后，在第一个终端运行以下命令。

```sh
(cd web && npx playwright install chromium)
.venv/bin/python scripts/ui_fixture.py
```

在第二个终端的仓库根目录执行 `npm --prefix web run test:workspace`。测试只连接带隔离标记的本机 8012 端口。结束后可在第一个终端按 Ctrl+C。

以下命令会向配置的服务发送固定示例，**可能产生费用**。项目验证脚本不读取你选择的仓库。

```sh
.venv/bin/python scripts/smoke_project_reader.py
.venv/bin/python scripts/smoke_project_reader.py --interview
.venv/bin/python scripts/smoke_live_workflow.py
```

教材质量还可以用[固定教学样本](server/tests/fixtures/teaching_cases.json)和[评估脚本](scripts/evaluate_dataset.py)复查。自动检查能发现缺失的必要内容或来源，讲解是否准确仍需对照原文判断。

</details>

## 发展方向

- **项目阅读**　扩充框架路由和跨模块调用的测试样本，分别统计正确连线、误连和遗漏。探索代码变更后由用户确认的书签迁移。
- **教学与模型评估**　用同一组代码和教材比较不同模型的引用准确性、遗漏、耗时与费用，补齐 OpenAI 和 Claude 的真实联调。
- **更多学习材料**　探索根据选题检索一手资料、扫描教材 OCR，以及带资源限制的独立代码运行环境。

[开源依赖与设计参考](THIRD_PARTY_NOTICES.md) · [反馈问题](https://github.com/Caijidada/xunzhi-learning-agent/issues)
