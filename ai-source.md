# 任务中心 V3 · AI 可读完整源码

> 这是一份为 GPT、Claude 等模型准备的完整读取材料。它同时包含结构化产品说明、全部模拟数据、首页与任务详情层级、完整 React 组件和完整 CSS。页面本身是原型，不能作为 NocoBase 已具备能力的证明。

## Recommended prompt for another AI

请完整阅读本文件。先区分模拟数据、产品建议和已确认系统事实，再从信息架构、对象关系、字段必要性、负责人阅读效率、执行包历史、验收复盘和后续开发可行性评估这个任务中心原型。不要把原型字段误认为 NocoBase 已实现字段。

## Reading order

1. Read `prototypeMeta` and `objectRelationship` for scope and object hierarchy.
2. Read `designSpecification` for positions, sizes, colors, typography and responsive layout.
3. Read `pageSpecification` for homepage and task-detail content order.
4. Read `fieldDefinitions` for purpose, source, filling role and automatic-acquisition status.
5. Read `tasks` for every visible homepage row and every task/package/report/review state.
6. Use the complete React and CSS source when exact markup or selectors matter.

## Structured product and page source

```json
{
  "schemaVersion": "1.0",
  "documentType": "AI-readable source for an interactive product prototype",
  "aiReadingInstructions": [
    "Treat all task and execution data as simulated prototype content, not confirmed NocoBase or production data.",
    "Use prototypeMeta, pageSpecification and designSpecification to understand the information architecture and visual layout.",
    "Use fieldDefinitions to understand why every field exists, its source, filling role and automatic-acquisition status.",
    "Use tasks to inspect every homepage row and every task-detail state, including immutable historical execution packages.",
    "When reading the canonical root HTML, extract section[data-ai-readable-source=complete]; it contains the complete Markdown source without requiring a second URL.",
    "Use the Markdown companion when exact React markup or CSS selectors are needed."
  ],
  "sourceUrls": {
    "canonicalForHumansAndAI": "https://indivisualhub-hue.github.io/task-package-center-ai",
    "compatibilityMarkdown": "https://indivisualhub-hue.github.io/task-package-center-ai/ai-source.md",
    "compatibilityJson": "https://indivisualhub-hue.github.io/task-package-center-ai/ai-source.json",
    "compatibilityLlmIndex": "https://indivisualhub-hue.github.io/task-package-center-ai/llms.txt"
  },
  "singleUrlDelivery": {
    "rule": "Share only the canonical root URL. A normal browser receives the interactive H5; the same root HTML embeds the complete JSON and complete Markdown source so GPT can inspect the entire prototype without a second URL.",
    "canonicalUrl": "https://indivisualhub-hue.github.io/task-package-center-ai",
    "humanRepresentation": "text/html interactive H5",
    "embeddedRepresentation": "script#ai-readable-prototype-source[type=application/json] in the root HTML head plus section[data-ai-readable-source=complete] in the root HTML body",
    "negotiatedRepresentation": "The static host returns the same root HTML to human and AI clients; AI readers use the embedded JSON or complete Markdown body section.",
    "compatibilityResourcesAreOptional": true
  },
  "prototypeMeta": {
    "title": "任务中心 V3 · AI 项目驾驶舱",
    "version": "V3 + AI-readable source",
    "language": "zh-CN",
    "audience": "AI 项目负责人",
    "mode": "interactive H5 prototype with simulated data only",
    "publicBaseUrl": "https://indivisualhub-hue.github.io/task-package-center-ai",
    "purpose": "验证项目 → 任务 → 多次执行包 → 执行记录 → 验收与复盘是否适合未来 AI 自动管理项目。",
    "disclaimer": "Simulation only. No NocoBase writes. This prototype does not prove that NocoBase or execution tools can provide every field.",
    "objectHierarchy": [
      "Project",
      "Task",
      "ExecutionPackage",
      "ExecutionRecord",
      "AcceptanceReview",
      "Retrospective"
    ],
    "roles": [
      "负责人",
      "执行者"
    ],
    "toolModelRule": "角色、工具、模型、推理深度分离；同一角色可使用不同工具，同一工具可使用不同模型。"
  },
  "objectRelationship": {
    "chain": "Project 1→N Task 1→N ExecutionPackage 1→N ExecutionRecord; each ExecutionPackage has 0..1 ExecutionReport and 0..1 AcceptanceReview/Retrospective.",
    "currentPackageRule": "Task.currentPackageId points to the active/latest attempt; it never deletes or overwrites historical packages.",
    "roleToolModelRule": "Role → Tool → Model; role is responsibility, tool is the actual product, model is the concrete runtime model.",
    "riskRule": "Attention is derived from repeated failures, rework, long blocking and acceptance failure; it is not manually entered."
  },
  "inventory": {
    "taskCount": 5,
    "executionPackageCount": 10,
    "fieldDefinitionCount": 29,
    "visiblePages": 2,
    "pageStates": [
      "home list",
      "task detail",
      "each historical execution package",
      "field annotation",
      "desktop",
      "mobile"
    ]
  },
  "designSpecification": {
    "visualSource": "NocoBase Executive Dashboard dark cockpit; one visual system only.",
    "coordinateSystem": "All dimensions are CSS pixels. Desktop reading target is the browser viewport; content is centered with a maximum width of 1480px.",
    "colors": {
      "topbar": "#001529",
      "topbarActive": "#173452",
      "canvas": "#080808",
      "panel": "#141414",
      "panelSecondary": "#1f1f1f",
      "panelTertiary": "#242424",
      "divider": "#303030",
      "dividerSoft": "#262626",
      "primaryText": "#f0f0f0",
      "bodyText": "#d9d9d9",
      "mutedText": "#8c8c8c",
      "primaryBlue": "#1677ff",
      "successGreen": "#52c41a",
      "warningOrange": "#fa8c16",
      "dangerRed": "#ff4d4f",
      "reviewPurple": "#9254de",
      "cyan": "#13c2c2",
      "annotationBackground": "#0f1c2a",
      "annotationBorder": "#315a82"
    },
    "typography": {
      "family": "Inter, system UI, -apple-system, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif",
      "pageTitle": "19px / 1.4 / bold",
      "detailTaskTitle": "23px desktop; 20px mobile",
      "panelTitle": "14px / 650",
      "desktopTaskName": "14px / 600 / one line / ellipsis",
      "desktopMainData": "13px / one line where the list field is primary",
      "tableHeader": "12px / 600",
      "fieldLabel": "11px / 500 / muted",
      "bodyCopy": "12-13px / line-height 1.75",
      "statusTag": "10px / line-height 20px",
      "annotationCopy": "10px / line-height 1.5",
      "code": "ui-monospace, SFMono-Regular, Menlo, monospace"
    },
    "globalLayout": {
      "topbar": "sticky at top; height 48px; grid columns brand / navigation / actions",
      "titlebar": "minimum height 66px; padding 11px 18px; title left, prototype/annotation/back/actions right",
      "workspace": "width min(1480px, 100% - 32px); centered; padding 16px 0 30px",
      "panel": "#141414 background; 1px #262626 border; 7px radius; 16px vertical gap",
      "panelHeader": "minimum height 48px; horizontal padding 16px; bottom border #303030",
      "footer": "same centered width; top border; muted 9px copy"
    },
    "homeLayout": {
      "order": [
        "global topbar",
        "page titlebar",
        "project-task panel",
        "footer"
      ],
      "panelMinimumHeight": "480px",
      "search": "300px × 32px desktop; 100% width mobile",
      "filterbar": "46px high; horizontal tabs",
      "table": "100% width; minimum 1080px desktop; fixed layout",
      "columns": [
        {
          "label": "所属项目",
          "width": "20%"
        },
        {
          "label": "任务编号",
          "width": "11%"
        },
        {
          "label": "任务名称",
          "width": "28%"
        },
        {
          "label": "当前状态",
          "width": "12%"
        },
        {
          "label": "当前执行包",
          "width": "16%"
        },
        {
          "label": "是否需要关注",
          "width": "13%"
        },
        {
          "label": "进入详情箭头",
          "width": "34px"
        }
      ],
      "row": "64px high; 13px horizontal padding per cell; primary values remain on one line with ellipsis if needed"
    },
    "detailLayout": {
      "order": [
        "task heading",
        "object relationship chain",
        "task layer",
        "execution-package history",
        "selected execution package",
        "execution records",
        "execution report + owner review",
        "footer"
      ],
      "heading": "minimum height 128px; padding 22px 20px; task identity left and current-package/attention summary right",
      "objectChain": "46px minimum height; centered horizontal sequence",
      "taskLayer": "two-column grid; wide fields span both columns",
      "packageTabs": "horizontal scroll; each tab minimum 245px × 54px",
      "packageFields": "four-column grid desktop; two columns <=1080px; one column <=720px",
      "executionRecord": "grid columns 28px / 66px / action / result; each row minimum 66px",
      "reportReview": "two columns desktop: report 1fr and review minmax(430px, .9fr); one column <=1080px",
      "annotation": "278px popover anchored under information icon; fixed 12px from mobile viewport edges; hover/focus preview and click-to-pin"
    },
    "responsive": {
      "breakpoint1080": "detail side summary stacks; package fields become two columns; report and review stack",
      "breakpoint720": "topbar wraps; desktop table becomes readable task cards; task layer and package fields become one column; annotation becomes fixed bottom sheet",
      "mobileViewportTarget": "390px × 844px; document must not overflow horizontally"
    }
  },
  "pageSpecification": {
    "globalNavigation": {
      "brand": "AI 项目驾驶舱",
      "prototypeLabel": "Project OS · Prototype V3",
      "items": [
        "任务中心",
        "项目总览",
        "风险与决策"
      ],
      "utilityButtons": [
        "刷新模拟数据",
        "设置",
        "通知",
        "帮助",
        "用户菜单"
      ],
      "note": "Only 任务中心 is implemented as the prototype's core route; the other navigation items are visual context."
    },
    "home": {
      "route": "/ and /#/",
      "pageTitle": "任务中心",
      "subtitle": "负责人按任务管理目标与结果；每个执行包保留一次独立尝试。",
      "panelTitle": "项目任务",
      "searchPlaceholder": "搜索项目、编号或任务名称",
      "filters": [
        "全部",
        "需要关注",
        "进行中",
        "已完成"
      ],
      "columns": [
        "所属项目",
        "任务编号",
        "任务名称",
        "当前状态",
        "当前执行包",
        "是否需要关注"
      ],
      "footerCopy": [
        "共 {filteredCount} 项任务",
        "模拟数据不会写入 NocoBase"
      ],
      "interactions": [
        "search project/code/name",
        "filter by attention/active/completed",
        "click or press Enter/Space on a row to open task detail",
        "hover/focus attention to see derived risk evidence",
        "hover/focus/click information icon to read field definition"
      ]
    },
    "detail": {
      "routeTemplate": "/#/task/{task-id}",
      "canonicalExample": "/#/task/task-031",
      "pageTitle": "任务详情",
      "subtitleTemplate": "{task.code} / {task.name}",
      "sections": [
        {
          "id": "task-heading",
          "title": "任务标识",
          "content": [
            "任务编号",
            "任务状态",
            "任务名称",
            "所属项目",
            "当前执行包",
            "是否需要关注"
          ]
        },
        {
          "id": "object-chain",
          "title": "对象关系",
          "content": [
            "项目",
            "任务",
            "任务包 × N",
            "执行记录",
            "验收与复盘"
          ]
        },
        {
          "id": "task-layer",
          "title": "任务层",
          "audience": "负责人查看",
          "content": [
            "任务目标",
            "所属项目",
            "当前状态",
            "为什么做",
            "验收标准"
          ]
        },
        {
          "id": "package-history",
          "title": "任务包历史",
          "content": [
            "顺序",
            "任务包编号",
            "验收状态",
            "当前标识"
          ]
        },
        {
          "id": "package-layer",
          "title": "任务包层",
          "audience": "执行者执行",
          "content": [
            "本次具体要求",
            "执行角色",
            "使用工具",
            "使用模型",
            "推理深度",
            "执行时间",
            "Token 消耗"
          ]
        },
        {
          "id": "execution-records",
          "title": "执行记录",
          "content": [
            "序号",
            "时间",
            "动作",
            "结果"
          ]
        },
        {
          "id": "execution-report",
          "title": "执行报告",
          "audience": "执行者提交",
          "content": [
            "完成情况",
            "阶段总结",
            "遇到问题",
            "自我评价",
            "后续建议"
          ]
        },
        {
          "id": "owner-review",
          "title": "负责人验收与复盘",
          "audience": "负责人",
          "content": [
            "验收结果",
            "需求质量",
            "执行质量",
            "改进建议",
            "自定义补充"
          ]
        }
      ],
      "interactions": [
        "switch immutable historical execution packages",
        "selected package controls package fields, records, report and review",
        "return to task list",
        "open field annotations"
      ]
    }
  },
  "fieldDefinitions": {
    "project": {
      "label": "所属项目",
      "purpose": "确认任务服务于哪个项目目标。",
      "source": "Project 关联记录",
      "owner": "系统",
      "automatic": "是"
    },
    "taskCode": {
      "label": "任务编号",
      "purpose": "稳定识别任务并关联全部执行包。",
      "source": "任务创建记录",
      "owner": "系统",
      "automatic": "是"
    },
    "taskName": {
      "label": "任务名称",
      "purpose": "让负责人快速判断正在解决什么问题。",
      "source": "任务定义",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "taskGoal": {
      "label": "任务目标",
      "purpose": "定义任务完成后必须产生的结果。",
      "source": "项目目标与任务拆解",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "why": {
      "label": "为什么做",
      "purpose": "保留任务的决策背景，避免执行者只看动作。",
      "source": "负责人任务拆解",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "criteria": {
      "label": "验收标准",
      "purpose": "为执行报告和验收提供共同判断依据。",
      "source": "项目约束与任务目标",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "taskStatus": {
      "label": "当前状态",
      "purpose": "反映任务整体状态，而不是某次执行包状态。",
      "source": "当前执行包与验收结果",
      "owner": "系统",
      "automatic": "是"
    },
    "currentPackage": {
      "label": "当前执行包",
      "purpose": "定位这项任务正在使用的执行尝试。",
      "source": "Task.current_package_id",
      "owner": "系统",
      "automatic": "是"
    },
    "attention": {
      "label": "是否需要关注",
      "purpose": "只把 AI 无法安全继续的任务交给负责人。",
      "source": "失败、返工、阻塞和验收事件",
      "owner": "系统规则",
      "automatic": "是"
    },
    "packageRequirement": {
      "label": "本次具体要求",
      "purpose": "把任务目标转成这一次可执行、可验收的要求。",
      "source": "任务要求与上次验收反馈",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "role": {
      "label": "执行角色",
      "purpose": "记录本次执行承担的职责，不绑定具体产品。",
      "source": "任务包分配记录",
      "owner": "负责人",
      "automatic": "是"
    },
    "tool": {
      "label": "使用工具",
      "purpose": "分析同一角色使用不同工具时的效率和质量。",
      "source": "执行领取或运行配置",
      "owner": "系统",
      "automatic": "是"
    },
    "model": {
      "label": "使用模型",
      "purpose": "比较模型对质量、返工和耗时的影响。",
      "source": "执行工具遥测",
      "owner": "系统",
      "automatic": "条件获取"
    },
    "reasoning": {
      "label": "推理深度",
      "purpose": "判断复杂任务是否使用了合适的推理配置。",
      "source": "执行工具遥测",
      "owner": "系统",
      "automatic": "条件获取"
    },
    "time": {
      "label": "执行时间",
      "purpose": "识别耗时异常、阻塞和任务拆分问题。",
      "source": "执行事件时间戳",
      "owner": "系统",
      "automatic": "是"
    },
    "token": {
      "label": "Token 消耗",
      "purpose": "在工具可提供时分析同类任务的资源效率。",
      "source": "执行工具遥测",
      "owner": "系统",
      "automatic": "条件获取"
    },
    "record": {
      "label": "执行记录",
      "purpose": "保留能够解释结果和问题的关键执行事件。",
      "source": "工具事件与执行者摘要",
      "owner": "系统 / 执行者",
      "automatic": "部分自动"
    },
    "completion": {
      "label": "完成情况",
      "purpose": "说明本次要求实际完成到什么程度。",
      "source": "执行报告",
      "owner": "执行者",
      "automatic": "否，由执行者角色提交"
    },
    "stages": {
      "label": "阶段总结",
      "purpose": "解释执行路径，支持定位返工发生在哪一步。",
      "source": "执行记录摘要",
      "owner": "执行者",
      "automatic": "部分自动"
    },
    "problems": {
      "label": "遇到问题",
      "purpose": "为验收和下一执行包提供事实输入。",
      "source": "执行报告",
      "owner": "执行者",
      "automatic": "否，由执行者角色提交"
    },
    "selfReview": {
      "label": "自我评价",
      "purpose": "让执行者在验收前指出结果边界与不确定性。",
      "source": "执行报告",
      "owner": "执行者",
      "automatic": "否，由执行者角色提交"
    },
    "nextSuggestion": {
      "label": "后续建议",
      "purpose": "沉淀下一步或补充执行的建议。",
      "source": "执行报告",
      "owner": "执行者",
      "automatic": "否，由执行者角色提交"
    },
    "acceptance": {
      "label": "验收结果",
      "purpose": "决定当前执行包通过、返工还是终止。",
      "source": "负责人验收",
      "owner": "负责人",
      "automatic": "否，由负责人角色判断"
    },
    "requirementClarity": {
      "label": "任务要求是否清晰",
      "purpose": "复盘需求质量是否造成执行偏差。",
      "source": "任务包与执行报告对照",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "missingConditions": {
      "label": "是否遗漏重要条件",
      "purpose": "把遗漏条件反馈给下一次任务拆解。",
      "source": "验收差异",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "processFlow": {
      "label": "执行过程是否顺畅",
      "purpose": "识别阻塞、工具问题和不必要步骤。",
      "source": "执行记录",
      "owner": "负责人",
      "automatic": "部分自动"
    },
    "rework": {
      "label": "是否出现返工",
      "purpose": "衡量需求质量与执行稳定性。",
      "source": "任务包数量与验收历史",
      "owner": "系统",
      "automatic": "是"
    },
    "improvement": {
      "label": "下次任务如何优化",
      "purpose": "形成可被后续任务直接采用的改进。",
      "source": "负责人复盘",
      "owner": "负责人",
      "automatic": "否，由负责人角色生成"
    },
    "custom": {
      "label": "自定义补充",
      "purpose": "记录固定复盘结构之外的特殊事实。",
      "source": "负责人复盘",
      "owner": "负责人",
      "automatic": "否"
    }
  },
  "tasks": [
    {
      "id": "task-031",
      "code": "TASK-031",
      "project": "AI 项目驾驶舱建设",
      "name": "任务中心对象层级重构",
      "status": "已完成",
      "tone": "success",
      "currentPackageId": "pkg-031-03",
      "attention": false,
      "attentionReason": "",
      "goal": "验证任务作为管理对象、任务包作为执行尝试的完整结构。",
      "why": "旧原型无法在任务层保留多次失败和不同方案尝试。",
      "criteria": "首页任务主字段单行可读；三个历史包可切换；报告、验收与复盘归属明确。",
      "packages": [
        {
          "id": "pkg-031-01",
          "code": "PKG-031-01",
          "status": "验收未通过",
          "tone": "danger",
          "started": "8月11日 09:12",
          "ended": "8月11日 09:49",
          "duration": "37 分钟",
          "requirement": "以任务包为中心展示创建、执行、报告和验收流程。",
          "tool": "Claude Code",
          "model": null,
          "reasoning": null,
          "token": null,
          "records": [
            [
              "09:12",
              "读取旧版需求并建立任务包页面",
              "完成首页和详情结构"
            ],
            [
              "09:34",
              "补充执行报告与验收模块",
              "形成首次可演示版本"
            ]
          ],
          "report": {
            "completion": "完成首次原型，但对象层级仍以任务包为主。",
            "stages": "完成首页、详情和流程演示。",
            "problems": "任务与执行尝试没有分层，返工历史难以解释。",
            "selfReview": "页面完整，但不符合 AI 项目负责人的管理对象。",
            "suggestion": "下一版先冻结 Project、Task 与 ExecutionPackage 的关系。"
          },
          "review": {
            "result": "未通过",
            "resultTone": "danger",
            "clarity": "部分清晰：页面范围明确，但任务与任务包边界未定义。",
            "missing": "遗漏一个任务拥有多个执行包且历史不可覆盖。",
            "flow": "执行顺畅，但方向错误导致整体返工。",
            "rework": "是，生成 PKG-031-02。",
            "improvement": "先定义对象关系，再设计页面层级。",
            "custom": "模型、推理深度和 Token 未能从工具获取，保持未获取。"
          }
        },
        {
          "id": "pkg-031-02",
          "code": "PKG-031-02",
          "status": "验收未通过",
          "tone": "danger",
          "started": "8月11日 10:05",
          "ended": "8月11日 11:21",
          "duration": "1 小时 16 分钟",
          "requirement": "重构为 AI 项目负责人工作台，并沿用 NocoBase 驾驶舱视觉。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": "18,420",
          "records": [
            [
              "10:05",
              "读取 NocoBase 驾驶舱视觉证据",
              "确认深色全局样式"
            ],
            [
              "10:28",
              "重构首页与详情",
              "形成 AI 原生流程"
            ],
            [
              "11:08",
              "完成浏览器验收",
              "桌面与移动端通过"
            ]
          ],
          "report": {
            "completion": "完成 AI 原生工作台 V2，加入负责人验收与补充执行。",
            "stages": "读取视觉证据、重构页面、浏览器验证并发布。",
            "problems": "首页仍以任务包为顶层；编号、名称和描述被压成两行小字。",
            "selfReview": "流程方向正确，但负责人阅读效率不足。",
            "suggestion": "把任务提升为主对象，并让表格主字段保持一行可读。"
          },
          "review": {
            "result": "未通过",
            "resultTone": "danger",
            "clarity": "清晰：AI 工作模式和视觉要求已明确。",
            "missing": "遗漏任务与多次执行包的稳定关系。",
            "flow": "执行过程顺畅，验收时发现信息架构缺口。",
            "rework": "是，生成 PKG-031-03。",
            "improvement": "首页只保留负责人核心字段；注解脱离业务数据。",
            "custom": "保留 V2 截图作为失败基线。"
          }
        },
        {
          "id": "pkg-031-03",
          "code": "PKG-031-03",
          "status": "验收通过",
          "tone": "success",
          "started": "8月12日 00:45",
          "ended": "8月12日 01:38",
          "duration": "53 分钟",
          "requirement": "建立项目 → 任务 → 多个历史执行包 → 执行记录 → 验收与复盘结构；首页主字段单行可读，字段注解与模拟数据清楚区分。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": null,
          "records": [
            [
              "00:45",
              "冻结对象、字段和负例契约",
              "关系与缺失规则通过预检"
            ],
            [
              "00:57",
              "重构任务清单与多执行包详情",
              "历史包可独立切换"
            ],
            [
              "01:24",
              "验证注解、缺失字段和响应式布局",
              "核心路径通过"
            ]
          ],
          "report": {
            "completion": "完成 V3 信息结构和交互原型；任务成为管理主对象，三次执行尝试均被保留。",
            "stages": "冻结关系、重构首页、重构详情、验证字段注解和响应式布局。",
            "problems": "执行工具没有提供本次 Token 消耗，按字段契约显示未获取。",
            "selfReview": "对象关系、阅读密度与字段可获取性符合本轮目标。",
            "suggestion": "下一阶段用一个低风险真实任务验证自动生成、领取、报告和验收状态流转。"
          },
          "review": {
            "result": "通过",
            "resultTone": "success",
            "clarity": "清晰：任务对象、执行包边界和验收目标完整。",
            "missing": "未发现影响本轮原型判断的重要遗漏。",
            "flow": "顺畅；历史失败被直接用于 V3 约束。",
            "rework": "是，共 3 个执行包；历史均保留。",
            "improvement": "真实开发前先验证工具遥测能否稳定返回模型、推理深度和 Token。",
            "custom": "本结果只证明产品结构可用，不证明 NocoBase 已具备这些字段。"
          }
        }
      ]
    },
    {
      "id": "task-042",
      "code": "TASK-042",
      "project": "AI 项目驾驶舱建设",
      "name": "自动验收规则验证",
      "status": "需要关注",
      "tone": "danger",
      "currentPackageId": "pkg-042-03",
      "attention": true,
      "attentionReason": "最近 2 个执行包验收未通过",
      "goal": "验证 AI 负责人何时可以自动验收，何时必须升级。",
      "why": "避免 AI 在相同失败上无限生成补充执行包。",
      "criteria": "连续失败达到阈值后暂停自动推进并显示事实来源。",
      "packages": [
        {
          "id": "pkg-042-01",
          "code": "PKG-042-01",
          "status": "验收未通过",
          "tone": "danger",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "验证基础验收规则。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "规则未覆盖边界条件"
            ]
          ],
          "report": {
            "completion": "规则未覆盖边界条件",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "验收未通过",
            "resultTone": "danger",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        },
        {
          "id": "pkg-042-02",
          "code": "PKG-042-02",
          "status": "验收未通过",
          "tone": "danger",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "补充边界条件并再次验证。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "仍出现同类误判"
            ]
          ],
          "report": {
            "completion": "仍出现同类误判",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "验收未通过",
            "resultTone": "danger",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        },
        {
          "id": "pkg-042-03",
          "code": "PKG-042-03",
          "status": "已暂停",
          "tone": "warning",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "等待负责人确认验收边界后继续。",
          "tool": "Codex",
          "model": null,
          "reasoning": null,
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "暂停自动推进"
            ]
          ],
          "report": {
            "completion": "暂停自动推进",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "已暂停",
            "resultTone": "warning",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        }
      ]
    },
    {
      "id": "task-039",
      "code": "TASK-039",
      "project": "Agent 运行治理",
      "name": "Agent 执行记录标准化",
      "status": "执行中",
      "tone": "processing",
      "currentPackageId": "pkg-039-01",
      "attention": false,
      "attentionReason": "",
      "goal": "统一保留可解释结果的关键执行事件。",
      "why": "完整日志噪声过高，负责人难以理解执行过程。",
      "criteria": "事件包含时间、动作和结果，并能解释问题来源。",
      "packages": [
        {
          "id": "pkg-039-01",
          "code": "PKG-039-01",
          "status": "执行中",
          "tone": "processing",
          "started": "8月12日 00:20",
          "ended": "—",
          "duration": "38 分钟（进行中）",
          "requirement": "整理关键事件字段并制作示例。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "字段映射完成 70%"
            ]
          ],
          "report": {
            "completion": "字段映射完成 70%",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "仍在执行，尚未提交最终评价。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "尚未验收",
            "resultTone": "processing",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        }
      ]
    },
    {
      "id": "task-024",
      "code": "TASK-024",
      "project": "AI 项目驾驶舱建设",
      "name": "字段来源与可获取性核验",
      "status": "待验收",
      "tone": "review",
      "currentPackageId": "pkg-024-02",
      "attention": false,
      "attentionReason": "",
      "goal": "确认任务字段是否能从角色、工具或系统事件可靠获得。",
      "why": "避免为了记录而记录，或把估算值当成真实数据。",
      "criteria": "每个字段说明用途、来源、填写角色与自动获取条件。",
      "packages": [
        {
          "id": "pkg-024-01",
          "code": "PKG-024-01",
          "status": "验收未通过",
          "tone": "danger",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "整理第一版字段清单。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "部分字段缺少来源说明"
            ]
          ],
          "report": {
            "completion": "部分字段缺少来源说明",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "验收未通过",
            "resultTone": "danger",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        },
        {
          "id": "pkg-024-02",
          "code": "PKG-024-02",
          "status": "待验收",
          "tone": "review",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "补全用途、来源、填写角色和自动获取说明。",
          "tool": "Codex",
          "model": "GPT-5.6",
          "reasoning": "高",
          "token": "9,840",
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "字段说明已补全"
            ]
          ],
          "report": {
            "completion": "字段说明已补全",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "未发现阻断问题。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "待验收",
            "resultTone": "review",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "执行过程正常。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        }
      ]
    },
    {
      "id": "task-017",
      "code": "TASK-017",
      "project": "模型与成本治理",
      "name": "模型成本采集接入评估",
      "status": "已阻塞",
      "tone": "warning",
      "currentPackageId": "pkg-017-01",
      "attention": true,
      "attentionReason": "阻塞 27 小时，超过 24 小时阈值",
      "goal": "判断不同执行工具是否能提供模型和 Token 遥测。",
      "why": "成本分析必须建立在可获取数据上。",
      "criteria": "分别记录可获取、条件获取和无法获取的字段。",
      "packages": [
        {
          "id": "pkg-017-01",
          "code": "PKG-017-01",
          "status": "阻塞",
          "tone": "warning",
          "started": "8月12日 00:20",
          "ended": "8月12日 00:58",
          "duration": "38 分钟",
          "requirement": "读取三种执行工具的遥测能力。",
          "tool": "Codex",
          "model": null,
          "reasoning": null,
          "token": null,
          "records": [
            [
              "00:20",
              "领取任务包并确认要求",
              "执行环境已就绪"
            ],
            [
              "00:38",
              "完成主要执行步骤",
              "等待工具权限与接口说明"
            ]
          ],
          "report": {
            "completion": "等待工具权限与接口说明",
            "stages": "领取、执行、检查并形成阶段结论。",
            "problems": "外部接口连续不可用。",
            "selfReview": "已覆盖当前要求。",
            "suggestion": "按验收结果决定结束或生成下一执行包。"
          },
          "review": {
            "result": "阻塞",
            "resultTone": "warning",
            "clarity": "要求清晰。",
            "missing": "当前未发现。",
            "flow": "因外部依赖阻塞。",
            "rework": "否。",
            "improvement": "根据最终验收补充。",
            "custom": "无。"
          }
        }
      ]
    }
  ],
  "sourceFiles": [
    {
      "file": "src/prototypeData.js",
      "language": "javascript",
      "includedVerbatimIn": [
        "canonical root HTML embedded JSON and complete Markdown body",
        "/ai-source.md compatibility resource"
      ]
    },
    {
      "file": "src/App.jsx",
      "language": "jsx",
      "includedVerbatimIn": [
        "canonical root HTML embedded JSON and complete Markdown body",
        "/ai-source.md compatibility resource"
      ]
    },
    {
      "file": "src/styles.css",
      "language": "css",
      "includedVerbatimIn": [
        "canonical root HTML embedded JSON and complete Markdown body",
        "/ai-source.md compatibility resource"
      ]
    },
    {
      "file": "index.html",
      "language": "html",
      "includedVerbatimIn": [
        "canonical root HTML embedded JSON and complete Markdown body",
        "/ai-source.md compatibility resource"
      ]
    }
  ]
}
```

## Complete source: src/prototypeData.js

```javascript
export const prototypeMeta = {
  title: "任务中心 V3 · AI 项目驾驶舱",
  version: "V3 + AI-readable source",
  language: "zh-CN",
  audience: "AI 项目负责人",
  mode: "interactive H5 prototype with simulated data only",
  publicBaseUrl: "https://indivisualhub-hue.github.io/task-package-center-ai",
  purpose: "验证项目 → 任务 → 多次执行包 → 执行记录 → 验收与复盘是否适合未来 AI 自动管理项目。",
  disclaimer: "Simulation only. No NocoBase writes. This prototype does not prove that NocoBase or execution tools can provide every field.",
  objectHierarchy: ["Project", "Task", "ExecutionPackage", "ExecutionRecord", "AcceptanceReview", "Retrospective"],
  roles: ["负责人", "执行者"],
  toolModelRule: "角色、工具、模型、推理深度分离；同一角色可使用不同工具，同一工具可使用不同模型。",
};

export const designSpecification = {
  visualSource: "NocoBase Executive Dashboard dark cockpit; one visual system only.",
  coordinateSystem: "All dimensions are CSS pixels. Desktop reading target is the browser viewport; content is centered with a maximum width of 1480px.",
  colors: {
    topbar: "#001529",
    topbarActive: "#173452",
    canvas: "#080808",
    panel: "#141414",
    panelSecondary: "#1f1f1f",
    panelTertiary: "#242424",
    divider: "#303030",
    dividerSoft: "#262626",
    primaryText: "#f0f0f0",
    bodyText: "#d9d9d9",
    mutedText: "#8c8c8c",
    primaryBlue: "#1677ff",
    successGreen: "#52c41a",
    warningOrange: "#fa8c16",
    dangerRed: "#ff4d4f",
    reviewPurple: "#9254de",
    cyan: "#13c2c2",
    annotationBackground: "#0f1c2a",
    annotationBorder: "#315a82",
  },
  typography: {
    family: "Inter, system UI, -apple-system, Segoe UI, PingFang SC, Microsoft YaHei, sans-serif",
    pageTitle: "19px / 1.4 / bold",
    detailTaskTitle: "23px desktop; 20px mobile",
    panelTitle: "14px / 650",
    desktopTaskName: "14px / 600 / one line / ellipsis",
    desktopMainData: "13px / one line where the list field is primary",
    tableHeader: "12px / 600",
    fieldLabel: "11px / 500 / muted",
    bodyCopy: "12-13px / line-height 1.75",
    statusTag: "10px / line-height 20px",
    annotationCopy: "10px / line-height 1.5",
    code: "ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  globalLayout: {
    topbar: "sticky at top; height 48px; grid columns brand / navigation / actions",
    titlebar: "minimum height 66px; padding 11px 18px; title left, prototype/annotation/back/actions right",
    workspace: "width min(1480px, 100% - 32px); centered; padding 16px 0 30px",
    panel: "#141414 background; 1px #262626 border; 7px radius; 16px vertical gap",
    panelHeader: "minimum height 48px; horizontal padding 16px; bottom border #303030",
    footer: "same centered width; top border; muted 9px copy",
  },
  homeLayout: {
    order: ["global topbar", "page titlebar", "project-task panel", "footer"],
    panelMinimumHeight: "480px",
    search: "300px × 32px desktop; 100% width mobile",
    filterbar: "46px high; horizontal tabs",
    table: "100% width; minimum 1080px desktop; fixed layout",
    columns: [
      { label: "所属项目", width: "20%" },
      { label: "任务编号", width: "11%" },
      { label: "任务名称", width: "28%" },
      { label: "当前状态", width: "12%" },
      { label: "当前执行包", width: "16%" },
      { label: "是否需要关注", width: "13%" },
      { label: "进入详情箭头", width: "34px" },
    ],
    row: "64px high; 13px horizontal padding per cell; primary values remain on one line with ellipsis if needed",
  },
  detailLayout: {
    order: ["task heading", "object relationship chain", "task layer", "execution-package history", "selected execution package", "execution records", "execution report + owner review", "footer"],
    heading: "minimum height 128px; padding 22px 20px; task identity left and current-package/attention summary right",
    objectChain: "46px minimum height; centered horizontal sequence",
    taskLayer: "two-column grid; wide fields span both columns",
    packageTabs: "horizontal scroll; each tab minimum 245px × 54px",
    packageFields: "four-column grid desktop; two columns <=1080px; one column <=720px",
    executionRecord: "grid columns 28px / 66px / action / result; each row minimum 66px",
    reportReview: "two columns desktop: report 1fr and review minmax(430px, .9fr); one column <=1080px",
    annotation: "278px popover anchored under information icon; fixed 12px from mobile viewport edges; hover/focus preview and click-to-pin",
  },
  responsive: {
    breakpoint1080: "detail side summary stacks; package fields become two columns; report and review stack",
    breakpoint720: "topbar wraps; desktop table becomes readable task cards; task layer and package fields become one column; annotation becomes fixed bottom sheet",
    mobileViewportTarget: "390px × 844px; document must not overflow horizontally",
  },
};

export const pageSpecification = {
  globalNavigation: {
    brand: "AI 项目驾驶舱",
    prototypeLabel: "Project OS · Prototype V3",
    items: ["任务中心", "项目总览", "风险与决策"],
    utilityButtons: ["刷新模拟数据", "设置", "通知", "帮助", "用户菜单"],
    note: "Only 任务中心 is implemented as the prototype's core route; the other navigation items are visual context.",
  },
  home: {
    route: "/ and /#/",
    pageTitle: "任务中心",
    subtitle: "负责人按任务管理目标与结果；每个执行包保留一次独立尝试。",
    panelTitle: "项目任务",
    searchPlaceholder: "搜索项目、编号或任务名称",
    filters: ["全部", "需要关注", "进行中", "已完成"],
    columns: ["所属项目", "任务编号", "任务名称", "当前状态", "当前执行包", "是否需要关注"],
    footerCopy: ["共 {filteredCount} 项任务", "模拟数据不会写入 NocoBase"],
    interactions: ["search project/code/name", "filter by attention/active/completed", "click or press Enter/Space on a row to open task detail", "hover/focus attention to see derived risk evidence", "hover/focus/click information icon to read field definition"],
  },
  detail: {
    routeTemplate: "/#/task/{task-id}",
    canonicalExample: "/#/task/task-031",
    pageTitle: "任务详情",
    subtitleTemplate: "{task.code} / {task.name}",
    sections: [
      { id: "task-heading", title: "任务标识", content: ["任务编号", "任务状态", "任务名称", "所属项目", "当前执行包", "是否需要关注"] },
      { id: "object-chain", title: "对象关系", content: ["项目", "任务", "任务包 × N", "执行记录", "验收与复盘"] },
      { id: "task-layer", title: "任务层", audience: "负责人查看", content: ["任务目标", "所属项目", "当前状态", "为什么做", "验收标准"] },
      { id: "package-history", title: "任务包历史", content: ["顺序", "任务包编号", "验收状态", "当前标识"] },
      { id: "package-layer", title: "任务包层", audience: "执行者执行", content: ["本次具体要求", "执行角色", "使用工具", "使用模型", "推理深度", "执行时间", "Token 消耗"] },
      { id: "execution-records", title: "执行记录", content: ["序号", "时间", "动作", "结果"] },
      { id: "execution-report", title: "执行报告", audience: "执行者提交", content: ["完成情况", "阶段总结", "遇到问题", "自我评价", "后续建议"] },
      { id: "owner-review", title: "负责人验收与复盘", audience: "负责人", content: ["验收结果", "需求质量", "执行质量", "改进建议", "自定义补充"] },
    ],
    interactions: ["switch immutable historical execution packages", "selected package controls package fields, records, report and review", "return to task list", "open field annotations"],
  },
};

export const fieldDefinitions = {
  project: { label: "所属项目", purpose: "确认任务服务于哪个项目目标。", source: "Project 关联记录", owner: "系统", automatic: "是" },
  taskCode: { label: "任务编号", purpose: "稳定识别任务并关联全部执行包。", source: "任务创建记录", owner: "系统", automatic: "是" },
  taskName: { label: "任务名称", purpose: "让负责人快速判断正在解决什么问题。", source: "任务定义", owner: "负责人", automatic: "否，由负责人角色生成" },
  taskGoal: { label: "任务目标", purpose: "定义任务完成后必须产生的结果。", source: "项目目标与任务拆解", owner: "负责人", automatic: "否，由负责人角色生成" },
  why: { label: "为什么做", purpose: "保留任务的决策背景，避免执行者只看动作。", source: "负责人任务拆解", owner: "负责人", automatic: "否，由负责人角色生成" },
  criteria: { label: "验收标准", purpose: "为执行报告和验收提供共同判断依据。", source: "项目约束与任务目标", owner: "负责人", automatic: "否，由负责人角色生成" },
  taskStatus: { label: "当前状态", purpose: "反映任务整体状态，而不是某次执行包状态。", source: "当前执行包与验收结果", owner: "系统", automatic: "是" },
  currentPackage: { label: "当前执行包", purpose: "定位这项任务正在使用的执行尝试。", source: "Task.current_package_id", owner: "系统", automatic: "是" },
  attention: { label: "是否需要关注", purpose: "只把 AI 无法安全继续的任务交给负责人。", source: "失败、返工、阻塞和验收事件", owner: "系统规则", automatic: "是" },
  packageRequirement: { label: "本次具体要求", purpose: "把任务目标转成这一次可执行、可验收的要求。", source: "任务要求与上次验收反馈", owner: "负责人", automatic: "否，由负责人角色生成" },
  role: { label: "执行角色", purpose: "记录本次执行承担的职责，不绑定具体产品。", source: "任务包分配记录", owner: "负责人", automatic: "是" },
  tool: { label: "使用工具", purpose: "分析同一角色使用不同工具时的效率和质量。", source: "执行领取或运行配置", owner: "系统", automatic: "是" },
  model: { label: "使用模型", purpose: "比较模型对质量、返工和耗时的影响。", source: "执行工具遥测", owner: "系统", automatic: "条件获取" },
  reasoning: { label: "推理深度", purpose: "判断复杂任务是否使用了合适的推理配置。", source: "执行工具遥测", owner: "系统", automatic: "条件获取" },
  time: { label: "执行时间", purpose: "识别耗时异常、阻塞和任务拆分问题。", source: "执行事件时间戳", owner: "系统", automatic: "是" },
  token: { label: "Token 消耗", purpose: "在工具可提供时分析同类任务的资源效率。", source: "执行工具遥测", owner: "系统", automatic: "条件获取" },
  record: { label: "执行记录", purpose: "保留能够解释结果和问题的关键执行事件。", source: "工具事件与执行者摘要", owner: "系统 / 执行者", automatic: "部分自动" },
  completion: { label: "完成情况", purpose: "说明本次要求实际完成到什么程度。", source: "执行报告", owner: "执行者", automatic: "否，由执行者角色提交" },
  stages: { label: "阶段总结", purpose: "解释执行路径，支持定位返工发生在哪一步。", source: "执行记录摘要", owner: "执行者", automatic: "部分自动" },
  problems: { label: "遇到问题", purpose: "为验收和下一执行包提供事实输入。", source: "执行报告", owner: "执行者", automatic: "否，由执行者角色提交" },
  selfReview: { label: "自我评价", purpose: "让执行者在验收前指出结果边界与不确定性。", source: "执行报告", owner: "执行者", automatic: "否，由执行者角色提交" },
  nextSuggestion: { label: "后续建议", purpose: "沉淀下一步或补充执行的建议。", source: "执行报告", owner: "执行者", automatic: "否，由执行者角色提交" },
  acceptance: { label: "验收结果", purpose: "决定当前执行包通过、返工还是终止。", source: "负责人验收", owner: "负责人", automatic: "否，由负责人角色判断" },
  requirementClarity: { label: "任务要求是否清晰", purpose: "复盘需求质量是否造成执行偏差。", source: "任务包与执行报告对照", owner: "负责人", automatic: "否，由负责人角色生成" },
  missingConditions: { label: "是否遗漏重要条件", purpose: "把遗漏条件反馈给下一次任务拆解。", source: "验收差异", owner: "负责人", automatic: "否，由负责人角色生成" },
  processFlow: { label: "执行过程是否顺畅", purpose: "识别阻塞、工具问题和不必要步骤。", source: "执行记录", owner: "负责人", automatic: "部分自动" },
  rework: { label: "是否出现返工", purpose: "衡量需求质量与执行稳定性。", source: "任务包数量与验收历史", owner: "系统", automatic: "是" },
  improvement: { label: "下次任务如何优化", purpose: "形成可被后续任务直接采用的改进。", source: "负责人复盘", owner: "负责人", automatic: "否，由负责人角色生成" },
  custom: { label: "自定义补充", purpose: "记录固定复盘结构之外的特殊事实。", source: "负责人复盘", owner: "负责人", automatic: "否" },
};

const package031 = [
  {
    id: "pkg-031-01", code: "PKG-031-01", status: "验收未通过", tone: "danger", started: "8月11日 09:12", ended: "8月11日 09:49", duration: "37 分钟",
    requirement: "以任务包为中心展示创建、执行、报告和验收流程。",
    tool: "Claude Code", model: null, reasoning: null, token: null,
    records: [["09:12", "读取旧版需求并建立任务包页面", "完成首页和详情结构"], ["09:34", "补充执行报告与验收模块", "形成首次可演示版本"]],
    report: { completion: "完成首次原型，但对象层级仍以任务包为主。", stages: "完成首页、详情和流程演示。", problems: "任务与执行尝试没有分层，返工历史难以解释。", selfReview: "页面完整，但不符合 AI 项目负责人的管理对象。", suggestion: "下一版先冻结 Project、Task 与 ExecutionPackage 的关系。" },
    review: { result: "未通过", resultTone: "danger", clarity: "部分清晰：页面范围明确，但任务与任务包边界未定义。", missing: "遗漏一个任务拥有多个执行包且历史不可覆盖。", flow: "执行顺畅，但方向错误导致整体返工。", rework: "是，生成 PKG-031-02。", improvement: "先定义对象关系，再设计页面层级。", custom: "模型、推理深度和 Token 未能从工具获取，保持未获取。" },
  },
  {
    id: "pkg-031-02", code: "PKG-031-02", status: "验收未通过", tone: "danger", started: "8月11日 10:05", ended: "8月11日 11:21", duration: "1 小时 16 分钟",
    requirement: "重构为 AI 项目负责人工作台，并沿用 NocoBase 驾驶舱视觉。",
    tool: "Codex", model: "GPT-5.6", reasoning: "高", token: "18,420",
    records: [["10:05", "读取 NocoBase 驾驶舱视觉证据", "确认深色全局样式"], ["10:28", "重构首页与详情", "形成 AI 原生流程"], ["11:08", "完成浏览器验收", "桌面与移动端通过"]],
    report: { completion: "完成 AI 原生工作台 V2，加入负责人验收与补充执行。", stages: "读取视觉证据、重构页面、浏览器验证并发布。", problems: "首页仍以任务包为顶层；编号、名称和描述被压成两行小字。", selfReview: "流程方向正确，但负责人阅读效率不足。", suggestion: "把任务提升为主对象，并让表格主字段保持一行可读。" },
    review: { result: "未通过", resultTone: "danger", clarity: "清晰：AI 工作模式和视觉要求已明确。", missing: "遗漏任务与多次执行包的稳定关系。", flow: "执行过程顺畅，验收时发现信息架构缺口。", rework: "是，生成 PKG-031-03。", improvement: "首页只保留负责人核心字段；注解脱离业务数据。", custom: "保留 V2 截图作为失败基线。" },
  },
  {
    id: "pkg-031-03", code: "PKG-031-03", status: "验收通过", tone: "success", started: "8月12日 00:45", ended: "8月12日 01:38", duration: "53 分钟",
    requirement: "建立项目 → 任务 → 多个历史执行包 → 执行记录 → 验收与复盘结构；首页主字段单行可读，字段注解与模拟数据清楚区分。",
    tool: "Codex", model: "GPT-5.6", reasoning: "高", token: null,
    records: [["00:45", "冻结对象、字段和负例契约", "关系与缺失规则通过预检"], ["00:57", "重构任务清单与多执行包详情", "历史包可独立切换"], ["01:24", "验证注解、缺失字段和响应式布局", "核心路径通过"]],
    report: { completion: "完成 V3 信息结构和交互原型；任务成为管理主对象，三次执行尝试均被保留。", stages: "冻结关系、重构首页、重构详情、验证字段注解和响应式布局。", problems: "执行工具没有提供本次 Token 消耗，按字段契约显示未获取。", selfReview: "对象关系、阅读密度与字段可获取性符合本轮目标。", suggestion: "下一阶段用一个低风险真实任务验证自动生成、领取、报告和验收状态流转。" },
    review: { result: "通过", resultTone: "success", clarity: "清晰：任务对象、执行包边界和验收目标完整。", missing: "未发现影响本轮原型判断的重要遗漏。", flow: "顺畅；历史失败被直接用于 V3 约束。", rework: "是，共 3 个执行包；历史均保留。", improvement: "真实开发前先验证工具遥测能否稳定返回模型、推理深度和 Token。", custom: "本结果只证明产品结构可用，不证明 NocoBase 已具备这些字段。" },
  },
];

function onePackage({ id, code, status, tone, requirement, tool = "Codex", model = "GPT-5.6", reasoning = "高", token = null, result = "执行中" }) {
  return {
    id, code, status, tone, started: "8月12日 00:20", ended: status === "执行中" ? "—" : "8月12日 00:58", duration: status === "执行中" ? "38 分钟（进行中）" : "38 分钟", requirement, tool, model, reasoning, token,
    records: [["00:20", "领取任务包并确认要求", "执行环境已就绪"], ["00:38", "完成主要执行步骤", result]],
    report: { completion: result, stages: "领取、执行、检查并形成阶段结论。", problems: status === "阻塞" ? "外部接口连续不可用。" : "未发现阻断问题。", selfReview: status === "执行中" ? "仍在执行，尚未提交最终评价。" : "已覆盖当前要求。", suggestion: "按验收结果决定结束或生成下一执行包。" },
    review: { result: status === "待验收" ? "待验收" : status === "执行中" ? "尚未验收" : status, resultTone: tone, clarity: "要求清晰。", missing: "当前未发现。", flow: status === "阻塞" ? "因外部依赖阻塞。" : "执行过程正常。", rework: "否。", improvement: "根据最终验收补充。", custom: "无。" },
  };
}

export const tasks = [
  {
    id: "task-031", code: "TASK-031", project: "AI 项目驾驶舱建设", name: "任务中心对象层级重构", status: "已完成", tone: "success", currentPackageId: "pkg-031-03", attention: false, attentionReason: "",
    goal: "验证任务作为管理对象、任务包作为执行尝试的完整结构。", why: "旧原型无法在任务层保留多次失败和不同方案尝试。", criteria: "首页任务主字段单行可读；三个历史包可切换；报告、验收与复盘归属明确。", packages: package031,
  },
  {
    id: "task-042", code: "TASK-042", project: "AI 项目驾驶舱建设", name: "自动验收规则验证", status: "需要关注", tone: "danger", currentPackageId: "pkg-042-03", attention: true, attentionReason: "最近 2 个执行包验收未通过",
    goal: "验证 AI 负责人何时可以自动验收，何时必须升级。", why: "避免 AI 在相同失败上无限生成补充执行包。", criteria: "连续失败达到阈值后暂停自动推进并显示事实来源。", packages: [
      onePackage({ id: "pkg-042-01", code: "PKG-042-01", status: "验收未通过", tone: "danger", requirement: "验证基础验收规则。", result: "规则未覆盖边界条件" }),
      onePackage({ id: "pkg-042-02", code: "PKG-042-02", status: "验收未通过", tone: "danger", requirement: "补充边界条件并再次验证。", result: "仍出现同类误判" }),
      onePackage({ id: "pkg-042-03", code: "PKG-042-03", status: "已暂停", tone: "warning", requirement: "等待负责人确认验收边界后继续。", model: null, reasoning: null, result: "暂停自动推进" }),
    ],
  },
  {
    id: "task-039", code: "TASK-039", project: "Agent 运行治理", name: "Agent 执行记录标准化", status: "执行中", tone: "processing", currentPackageId: "pkg-039-01", attention: false, attentionReason: "",
    goal: "统一保留可解释结果的关键执行事件。", why: "完整日志噪声过高，负责人难以理解执行过程。", criteria: "事件包含时间、动作和结果，并能解释问题来源。", packages: [onePackage({ id: "pkg-039-01", code: "PKG-039-01", status: "执行中", tone: "processing", requirement: "整理关键事件字段并制作示例。", result: "字段映射完成 70%" })],
  },
  {
    id: "task-024", code: "TASK-024", project: "AI 项目驾驶舱建设", name: "字段来源与可获取性核验", status: "待验收", tone: "review", currentPackageId: "pkg-024-02", attention: false, attentionReason: "",
    goal: "确认任务字段是否能从角色、工具或系统事件可靠获得。", why: "避免为了记录而记录，或把估算值当成真实数据。", criteria: "每个字段说明用途、来源、填写角色与自动获取条件。", packages: [
      onePackage({ id: "pkg-024-01", code: "PKG-024-01", status: "验收未通过", tone: "danger", requirement: "整理第一版字段清单。", result: "部分字段缺少来源说明" }),
      onePackage({ id: "pkg-024-02", code: "PKG-024-02", status: "待验收", tone: "review", requirement: "补全用途、来源、填写角色和自动获取说明。", token: "9,840", result: "字段说明已补全" }),
    ],
  },
  {
    id: "task-017", code: "TASK-017", project: "模型与成本治理", name: "模型成本采集接入评估", status: "已阻塞", tone: "warning", currentPackageId: "pkg-017-01", attention: true, attentionReason: "阻塞 27 小时，超过 24 小时阈值",
    goal: "判断不同执行工具是否能提供模型和 Token 遥测。", why: "成本分析必须建立在可获取数据上。", criteria: "分别记录可获取、条件获取和无法获取的字段。", packages: [onePackage({ id: "pkg-017-01", code: "PKG-017-01", status: "阻塞", tone: "warning", requirement: "读取三种执行工具的遥测能力。", model: null, reasoning: null, result: "等待工具权限与接口说明" })],
  },
];
```

## Complete source: src/App.jsx

```jsx
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowsClockwise,
  Bell,
  CaretDown,
  CaretRight,
  Check,
  CheckCircle,
  Clock,
  Cube,
  DotsThree,
  FileText,
  FolderSimple,
  Gear,
  GitBranch,
  Info,
  ListChecks,
  MagnifyingGlass,
  Package,
  Question,
  Robot,
  SealCheck,
  SquaresFour,
  Target,
  UserCircle,
  Warning,
  Wrench,
  XCircle,
} from "@phosphor-icons/react";
import { fieldDefinitions, tasks } from "./prototypeData.js";

function go(path) {
  window.location.hash = path;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function useRoute() {
  const read = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

function StatusTag({ tone = "default", children }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

function FieldHelp({ field }) {
  const [pinned, setPinned] = useState(false);
  const definition = fieldDefinitions[field];
  if (!definition) return null;
  return (
    <span className={`field-help ${pinned ? "pinned" : ""}`}>
      <button type="button" aria-label={`查看“${definition.label}”字段说明`} aria-expanded={pinned} onClick={(event) => { event.stopPropagation(); setPinned((value) => !value); }}><Info size={13} weight="bold" /></button>
      <span className="field-popover" role="note" onClick={(event) => event.stopPropagation()}>
        <span className="annotation-kicker"><Info size={12} />字段注解</span>
        <strong>{definition.label}</strong>
        <span><b>用途</b>{definition.purpose}</span>
        <span><b>来源</b>{definition.source}</span>
        <span><b>填写角色</b>{definition.owner}</span>
        <span><b>自动获取</b>{definition.automatic}</span>
      </span>
    </span>
  );
}

function FieldLabel({ field, children }) {
  return <span className="field-label">{children || fieldDefinitions[field]?.label}<FieldHelp field={field} /></span>;
}

function TopBar({ route }) {
  return (
    <header className="topbar">
      <div className="brand-lockup" onClick={() => go("/")}>
        <Cube size={27} weight="fill" />
        <span><strong>AI 项目驾驶舱</strong><small>Project OS · Prototype V3</small></span>
      </div>
      <nav className="topnav" aria-label="驾驶舱导航">
        <button onClick={() => go("/")} className={route === "/" || route.startsWith("/task") ? "active" : ""}><ListChecks size={17} />任务中心</button>
        <button><SquaresFour size={17} />项目总览</button>
        <button><Warning size={17} />风险与决策</button>
      </nav>
      <div className="top-actions">
        <button aria-label="刷新模拟数据"><ArrowsClockwise size={17} /></button>
        <button aria-label="设置"><Gear size={17} /></button>
        <button className="has-alert" aria-label="通知"><Bell size={17} /></button>
        <button aria-label="帮助"><Question size={17} /></button>
        <button className="profile-button" aria-label="用户菜单"><UserCircle size={19} /><CaretDown size={12} /></button>
      </div>
    </header>
  );
}

function PageTitle({ title, subtitle, back }) {
  return (
    <div className="page-titlebar">
      <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      <div className="page-actions">
        <span className="prototype-chip"><Robot size={14} />模拟业务数据</span>
        <span className="annotation-chip"><Info size={13} />字段注解</span>
        {back && <button className="button secondary" onClick={() => go("/")}><ArrowLeft size={15} />返回任务列表</button>}
        <button className="icon-button" aria-label="更多操作"><DotsThree size={19} /></button>
      </div>
    </div>
  );
}

function AttentionBadge({ task }) {
  return (
    <span className={`attention-badge ${task.attention ? "needs-attention" : "normal"}`} tabIndex={0} aria-label={task.attention ? `需要关注：${task.attentionReason}` : "无需关注"}>
      {task.attention ? <Warning size={15} weight="fill" /> : <CheckCircle size={15} />}
      {task.attention ? "需要关注" : "无需关注"}
      {task.attention && <span className="attention-popover"><b>系统判定依据</b>{task.attentionReason}<small>风险由执行与验收事实自动生成，不支持人工填写。</small></span>}
    </span>
  );
}

function TaskTable({ items }) {
  return (
    <div className="table-scroll">
      <table className="task-table">
        <thead>
          <tr>
            <th><FieldLabel field="project" /></th>
            <th><FieldLabel field="taskCode" /></th>
            <th><FieldLabel field="taskName" /></th>
            <th><FieldLabel field="taskStatus" /></th>
            <th><FieldLabel field="currentPackage" /></th>
            <th><FieldLabel field="attention" /></th>
            <th aria-label="进入详情" />
          </tr>
        </thead>
        <tbody>
          {items.map((task) => {
            const currentPackage = task.packages.find((item) => item.id === task.currentPackageId);
            return (
              <tr key={task.id} tabIndex={0} onClick={() => go(`/task/${task.id}`)} onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && go(`/task/${task.id}`)}>
                <td data-label="项目"><span className="cell-main project-cell"><FolderSimple size={15} />{task.project}</span></td>
                <td data-label="任务编号"><span className="task-code">{task.code}</span></td>
                <td data-label="任务名称"><strong className="task-name">{task.name}</strong></td>
                <td data-label="当前状态"><StatusTag tone={task.tone}>{task.status}</StatusTag></td>
                <td data-label="当前执行包"><span className="package-code"><Package size={15} />{currentPackage.code}</span></td>
                <td data-label="是否关注"><AttentionBadge task={task} /></td>
                <td><CaretRight size={17} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {items.length === 0 && <div className="empty-state"><MagnifyingGlass size={24} /><strong>没有符合条件的任务</strong><span>调整搜索词或筛选条件后再看。</span></div>}
    </div>
  );
}

function HomePage() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const filtered = useMemo(() => tasks.filter((task) => {
    const matchesQuery = `${task.project} ${task.code} ${task.name}`.toLowerCase().includes(query.trim().toLowerCase());
    const matchesFilter = filter === "all" || (filter === "attention" && task.attention) || (filter === "active" && ["执行中", "待验收"].includes(task.status)) || (filter === "completed" && task.status === "已完成");
    return matchesQuery && matchesFilter;
  }), [query, filter]);
  const counts = { all: tasks.length, attention: tasks.filter((item) => item.attention).length, active: tasks.filter((item) => ["执行中", "待验收"].includes(item.status)).length, completed: tasks.filter((item) => item.status === "已完成").length };

  return (
    <>
      <PageTitle title="任务中心" subtitle="负责人按任务管理目标与结果；每个执行包保留一次独立尝试。" />
      <main className="workspace">
        <section className="panel task-list-panel">
          <div className="panel-title task-list-title">
            <div><ListChecks size={18} /><h2>项目任务</h2><StatusTag tone="processing">{filtered.length} 项</StatusTag></div>
            <label className="search-box"><MagnifyingGlass size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目、编号或任务名称" /></label>
          </div>
          <div className="filterbar">
            {[
              ["all", "全部", counts.all],
              ["attention", "需要关注", counts.attention],
              ["active", "进行中", counts.active],
              ["completed", "已完成", counts.completed],
            ].map(([id, label, count]) => <button key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{label}<span>{count}</span></button>)}
          </div>
          <TaskTable items={filtered} />
          <div className="table-footer"><span>共 {filtered.length} 项任务</span><span>模拟数据不会写入 NocoBase</span></div>
        </section>
      </main>
    </>
  );
}

function DataField({ field, value, wide = false, missing = false }) {
  return (
    <div className={`data-field ${wide ? "wide" : ""} ${missing ? "missing" : ""}`}>
      <FieldLabel field={field} />
      <strong>{missing ? "未获取" : value}</strong>
      {missing && <small>当前执行工具未提供</small>}
    </div>
  );
}

function TaskOverview({ task }) {
  return (
    <section className="panel task-overview">
      <div className="panel-title"><div><Target size={18} /><h2>任务层</h2><StatusTag tone="processing">负责人查看</StatusTag></div><span>任务目标不会因执行包返工而被覆盖</span></div>
      <div className="task-field-grid">
        <DataField field="taskGoal" value={task.goal} wide />
        <DataField field="project" value={task.project} />
        <DataField field="taskStatus" value={task.status} />
        <DataField field="why" value={task.why} wide />
        <DataField field="criteria" value={task.criteria} wide />
      </div>
    </section>
  );
}

function PackageHistory({ task, selectedId, onSelect }) {
  return (
    <section className="panel package-history">
      <div className="panel-title"><div><GitBranch size={18} /><h2>任务包历史</h2><StatusTag>{task.packages.length} 次执行尝试</StatusTag></div><span>历史包只读保留，当前包不覆盖过去</span></div>
      <div className="package-tabs" role="tablist" aria-label="任务包历史">
        {task.packages.map((item, index) => (
          <button key={item.id} role="tab" aria-selected={selectedId === item.id} className={selectedId === item.id ? "active" : ""} onClick={() => onSelect(item.id)}>
            <span>{index + 1}</span><strong>{item.code}</strong><StatusTag tone={item.tone}>{item.status}</StatusTag>{task.currentPackageId === item.id && <em>当前</em>}
          </button>
        ))}
      </div>
    </section>
  );
}

function ExecutionPackage({ item, isCurrent }) {
  return (
    <section className="panel execution-package">
      <div className="panel-title"><div><Package size={18} /><h2>任务包层</h2><StatusTag tone={item.tone}>{item.status}</StatusTag>{isCurrent && <StatusTag tone="processing">当前执行包</StatusTag>}</div><span>一次独立执行尝试</span></div>
      <div className="package-requirement"><FieldLabel field="packageRequirement" /><p>{item.requirement}</p></div>
      <div className="package-field-grid">
        <DataField field="role" value="执行者" />
        <DataField field="tool" value={item.tool} />
        <DataField field="model" value={item.model} missing={!item.model} />
        <DataField field="reasoning" value={item.reasoning} missing={!item.reasoning} />
        <DataField field="time" value={`${item.started} → ${item.ended} · ${item.duration}`} wide />
        <DataField field="token" value={item.token} missing={!item.token} />
      </div>
    </section>
  );
}

function ExecutionRecords({ records }) {
  return (
    <section className="panel record-panel">
      <div className="panel-title"><div><Clock size={18} /><h2>执行记录</h2><FieldHelp field="record" /></div><span>只保留能解释结果的关键事件</span></div>
      <div className="record-list">
        {records.map(([time, action, result], index) => (
          <article key={`${time}-${action}`}>
            <span className="record-index">{index + 1}</span><time>{time}</time><strong>{action}</strong><p>{result}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function ReportSection({ report }) {
  const rows = [
    ["completion", report.completion], ["stages", report.stages], ["problems", report.problems], ["selfReview", report.selfReview], ["nextSuggestion", report.suggestion],
  ];
  return (
    <section className="panel report-panel">
      <div className="panel-title"><div><FileText size={18} /><h2>执行报告</h2><StatusTag tone="processing">执行者提交</StatusTag></div><span>报告归属于当前所选任务包</span></div>
      <div className="report-fields">
        {rows.map(([field, value]) => <div key={field}><FieldLabel field={field} /><p>{value}</p></div>)}
      </div>
    </section>
  );
}

function ReviewSection({ review }) {
  const rows = [
    ["requirementClarity", review.clarity], ["missingConditions", review.missing], ["processFlow", review.flow], ["rework", review.rework], ["improvement", review.improvement], ["custom", review.custom],
  ];
  return (
    <section className="panel review-panel">
      <div className="panel-title"><div><SealCheck size={18} /><h2>负责人验收与复盘</h2><StatusTag tone={review.resultTone}>{review.result}</StatusTag></div><span>固定结构 + 自定义补充</span></div>
      <div className="acceptance-result"><FieldLabel field="acceptance" /><strong>{review.result}</strong></div>
      <div className="review-group"><h3>需求质量</h3>{rows.slice(0, 2).map(([field, value]) => <div key={field}><FieldLabel field={field} /><p>{value}</p></div>)}</div>
      <div className="review-group"><h3>执行质量</h3>{rows.slice(2, 4).map(([field, value]) => <div key={field}><FieldLabel field={field} /><p>{value}</p></div>)}</div>
      <div className="review-group"><h3>改进建议</h3>{rows.slice(4).map(([field, value]) => <div key={field}><FieldLabel field={field} /><p>{value}</p></div>)}</div>
    </section>
  );
}

function TaskDetail({ task }) {
  const [selectedPackageId, setSelectedPackageId] = useState(task.currentPackageId);
  useEffect(() => setSelectedPackageId(task.currentPackageId), [task]);
  const selectedPackage = task.packages.find((item) => item.id === selectedPackageId) || task.packages[0];
  return (
    <>
      <PageTitle title="任务详情" subtitle={`${task.code}　/　${task.name}`} back />
      <main className="workspace detail-workspace">
        <section className="panel detail-heading">
          <div><div className="heading-meta"><span className="task-code">{task.code}</span><StatusTag tone={task.tone}>{task.status}</StatusTag></div><h2>{task.name}</h2><p><FolderSimple size={15} />{task.project}</p></div>
          <div className="detail-head-side"><span><FieldLabel field="currentPackage" /><strong>{task.packages.find((item) => item.id === task.currentPackageId)?.code}</strong></span><span><FieldLabel field="attention" /><AttentionBadge task={task} /></span></div>
        </section>
        <div className="object-chain" aria-label="对象关系"><span>项目</span><CaretRight /><strong>任务</strong><CaretRight /><span>任务包 × {task.packages.length}</span><CaretRight /><span>执行记录</span><CaretRight /><span>验收与复盘</span></div>
        <TaskOverview task={task} />
        <PackageHistory task={task} selectedId={selectedPackageId} onSelect={setSelectedPackageId} />
        <ExecutionPackage item={selectedPackage} isCurrent={selectedPackage.id === task.currentPackageId} />
        <ExecutionRecords records={selectedPackage.records} />
        <div className="report-review-grid"><ReportSection report={selectedPackage.report} /><ReviewSection review={selectedPackage.review} /></div>
      </main>
    </>
  );
}

function App() {
  const route = useRoute();
  const taskId = route.startsWith("/task/") ? route.split("/")[2] : null;
  const task = tasks.find((item) => item.id === taskId) || tasks[0];
  return (
    <div className="app-shell">
      <TopBar route={route} />
      {taskId ? <TaskDetail task={task} /> : <HomePage />}
      <footer className="footer"><span>任务中心 H5 原型 V3</span><span>Simulation only · No NocoBase writes</span></footer>
    </div>
  );
}

export default App;
export { App };
```

## Complete source: src/styles.css

```css
:root {
  font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #d9d9d9;
  background: #080808;
  font-synthesis: none;
  --topbar: #001529;
  --topbar-active: #173452;
  --canvas: #080808;
  --panel: #141414;
  --panel-2: #1f1f1f;
  --panel-3: #242424;
  --line: #303030;
  --line-soft: #262626;
  --text: #f0f0f0;
  --muted: #8c8c8c;
  --blue: #1677ff;
  --green: #52c41a;
  --orange: #fa8c16;
  --red: #ff4d4f;
  --purple: #9254de;
  --cyan: #13c2c2;
}

* { box-sizing: border-box; }
html { color-scheme: dark; scroll-behavior: smooth; }
body { margin: 0; min-width: 320px; min-height: 100vh; background: var(--canvas); -webkit-font-smoothing: antialiased; }
button, input { font: inherit; }
button { color: inherit; }
button:focus-visible, input:focus-visible, [tabindex="0"]:focus-visible { outline: 2px solid #69b1ff; outline-offset: 2px; }
.app-shell { min-height: 100vh; background: var(--canvas); }

.topbar { position: sticky; top: 0; z-index: 50; height: 48px; display: grid; grid-template-columns: auto 1fr auto; align-items: center; color: white; background: var(--topbar); box-shadow: 0 2px 8px rgba(0,0,0,.35); }
.brand-lockup { height: 48px; padding: 0 16px; display: flex; align-items: center; gap: 10px; cursor: pointer; }
.brand-lockup > svg { color: #e6f4ff; }
.brand-lockup span, .brand-lockup strong, .brand-lockup small { display: block; }
.brand-lockup strong { font-size: 15px; letter-spacing: .01em; }
.brand-lockup small { margin-top: 1px; color: #91a7bd; font-size: 8px; letter-spacing: .04em; }
.topnav { height: 100%; display: flex; align-items: center; gap: 4px; }
.topnav button { height: 34px; padding: 0 13px; display: flex; align-items: center; gap: 7px; border: 0; border-radius: 3px; background: transparent; color: #b6c6d7; font-size: 12px; cursor: pointer; }
.topnav button:hover, .topnav button.active { color: white; background: var(--topbar-active); }
.top-actions { height: 100%; padding: 0 13px; display: flex; align-items: center; gap: 2px; }
.top-actions > button { position: relative; width: 34px; height: 34px; display: grid; place-items: center; border: 0; border-radius: 3px; background: transparent; color: #b6c6d7; cursor: pointer; }
.top-actions > button:hover { color: white; background: rgba(255,255,255,.08); }
.top-actions .has-alert::after { content: ""; position: absolute; top: 7px; right: 7px; width: 5px; height: 5px; border-radius: 50%; background: var(--red); }
.top-actions .profile-button { width: 44px; display: flex; gap: 3px; }

.page-titlebar { min-height: 66px; padding: 11px 18px; display: flex; align-items: center; justify-content: space-between; gap: 20px; border-bottom: 1px solid #222; background: #181818; }
.page-titlebar h1 { margin: 0; color: var(--text); font-size: 19px; line-height: 1.4; }
.page-titlebar p { margin: 4px 0 0; color: var(--muted); font-size: 12px; }
.page-actions { display: flex; align-items: center; gap: 8px; }
.prototype-chip, .annotation-chip { min-height: 28px; padding: 5px 9px; display: inline-flex; align-items: center; gap: 5px; border-radius: 4px; font-size: 10px; white-space: nowrap; }
.prototype-chip { border: 1px solid #3b3b3b; color: #bfbfbf; background: #222; }
.annotation-chip { border: 1px solid #15395b; color: #91caff; background: #111d2c; }
.workspace, .footer { width: min(1480px, calc(100% - 32px)); margin: 0 auto; }
.workspace { padding: 16px 0 30px; }
.panel { position: relative; margin-bottom: 16px; border: 1px solid #262626; border-radius: 7px; background: var(--panel); box-shadow: 0 2px 4px rgba(0,0,0,.16); }
.panel-title { min-height: 48px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; gap: 14px; border-bottom: 1px solid var(--line); }
.panel-title > div { display: flex; align-items: center; gap: 8px; }
.panel-title svg { color: #8c8c8c; }
.panel-title h2 { margin: 0; color: var(--text); font-size: 14px; font-weight: 650; }
.panel-title > span { color: var(--muted); font-size: 10px; }
.button { min-height: 32px; padding: 0 13px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid transparent; border-radius: 4px; font-size: 11px; cursor: pointer; }
.button.secondary { border-color: #424242; background: #1f1f1f; }
.button.secondary:hover { color: #69b1ff; border-color: #1677ff; }
.icon-button { width: 32px; height: 32px; display: grid; place-items: center; border: 1px solid #424242; border-radius: 4px; background: #1f1f1f; cursor: pointer; }
.icon-button:hover { border-color: #1668dc; color: #69b1ff; }
.tag { width: fit-content; display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid #434343; border-radius: 4px; color: #bfbfbf; background: #1f1f1f; font-size: 10px; line-height: 20px; white-space: nowrap; }
.tag-processing { color: #69b1ff; border-color: #15395b; background: #111d2c; }
.tag-success { color: #95de64; border-color: #274916; background: #162312; }
.tag-warning { color: #ffc069; border-color: #594214; background: #2b2111; }
.tag-danger { color: #ff7875; border-color: #5c2223; background: #2a1215; }
.tag-review { color: #b37feb; border-color: #3e2069; background: #1a1325; }

.field-label { display: inline-flex; align-items: center; gap: 5px; color: #8c8c8c; font-size: 11px; font-weight: 500; white-space: nowrap; }
.field-help { position: relative; display: inline-flex; align-items: center; vertical-align: middle; }
.field-help > button { width: 17px; height: 17px; padding: 0; display: grid; place-items: center; border: 1px solid #15395b; border-radius: 50%; color: #69b1ff; background: #111d2c; cursor: help; }
.field-help > button:hover, .field-help.pinned > button { color: white; border-color: #1677ff; background: #1677ff; }
.field-popover { position: absolute; z-index: 90; left: 50%; top: calc(100% + 8px); width: 278px; padding: 12px; display: none; transform: translateX(-50%); border: 1px solid #315a82; border-radius: 6px; color: #d9e8f7; background: #0f1c2a; box-shadow: 0 12px 36px rgba(0,0,0,.52); white-space: normal; }
.field-help:hover .field-popover, .field-help:focus-within .field-popover, .field-help.pinned .field-popover { display: grid; gap: 7px; }
.field-popover::before { content: ""; position: absolute; left: calc(50% - 5px); top: -6px; width: 9px; height: 9px; transform: rotate(45deg); border-top: 1px solid #315a82; border-left: 1px solid #315a82; background: #0f1c2a; }
.field-popover .annotation-kicker { display: inline-flex; align-items: center; gap: 4px; color: #69b1ff; font-size: 9px; letter-spacing: .04em; }
.field-popover > strong { color: white; font-size: 13px; }
.field-popover > span:not(.annotation-kicker) { display: grid; grid-template-columns: 62px 1fr; gap: 7px; color: #b8c5d1; font-size: 10px; line-height: 1.5; }
.field-popover b { color: #7da9d2; font-weight: 600; }

.task-list-panel { min-height: 480px; }
.task-list-title { background: #171717; }
.search-box { width: 300px; height: 32px; padding: 0 10px; display: flex; align-items: center; gap: 8px; border: 1px solid #424242; border-radius: 4px; background: #1f1f1f; }
.search-box input { min-width: 0; width: 100%; border: 0; outline: 0; background: transparent; color: #d9d9d9; font-size: 12px; }
.search-box input::placeholder { color: #686868; }
.filterbar { height: 46px; padding: 0 16px; display: flex; align-items: end; gap: 24px; border-bottom: 1px solid var(--line); }
.filterbar button { height: 46px; padding: 0 1px; display: flex; align-items: center; gap: 7px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: #9a9a9a; font-size: 12px; cursor: pointer; }
.filterbar button span { min-width: 20px; height: 18px; padding: 0 5px; display: grid; place-items: center; border-radius: 9px; color: #999; background: #262626; font-size: 9px; }
.filterbar button.active { color: #69b1ff; border-bottom-color: #1677ff; }
.filterbar button.active span { color: #91caff; background: #112a45; }
.table-scroll { overflow-x: auto; padding: 14px 16px 0; }
.task-table { width: 100%; min-width: 1080px; border-collapse: collapse; table-layout: fixed; }
.task-table th { height: 43px; padding: 0 13px; color: #bfbfbf; background: #1f1f1f; border-bottom: 1px solid #3a3a3a; text-align: left; font-size: 12px; font-weight: 600; }
.task-table th:nth-child(1) { width: 20%; }
.task-table th:nth-child(2) { width: 11%; }
.task-table th:nth-child(3) { width: 28%; }
.task-table th:nth-child(4) { width: 12%; }
.task-table th:nth-child(5) { width: 16%; }
.task-table th:nth-child(6) { width: 13%; }
.task-table th:last-child { width: 34px; }
.task-table th:first-child .field-popover { left: 0; transform: none; }
.task-table th:first-child .field-popover::before { left: 77px; }
.task-table th:nth-child(6) .field-popover { left: auto; right: 0; transform: none; }
.task-table th:nth-child(6) .field-popover::before { left: auto; right: 58px; }
.task-table td { height: 64px; padding: 0 13px; color: #c9c9c9; border-bottom: 1px solid var(--line); font-size: 13px; vertical-align: middle; }
.task-table tbody tr { cursor: pointer; transition: background .15s; }
.task-table tbody tr:hover { background: #1d1d1d; }
.task-table td > *:not(.field-help) { max-width: 100%; }
.cell-main, .package-code { display: flex; align-items: center; gap: 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cell-main svg, .package-code svg { flex: 0 0 auto; color: #6f93b5; }
.project-cell { color: #d2d2d2; }
.task-code { display: inline-block; color: #69b1ff; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; white-space: nowrap; }
.task-name { display: block; color: #f0f0f0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.package-code { color: #d6d6d6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.attention-badge { position: relative; width: fit-content; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; white-space: nowrap; }
.attention-badge.normal { color: #95de64; }
.attention-badge.needs-attention { color: #ff7875; cursor: help; }
.attention-popover { position: absolute; z-index: 80; right: 0; top: calc(100% + 8px); width: 255px; padding: 11px; display: none; border: 1px solid #5c2223; border-radius: 6px; color: #e8b5b4; background: #2a1215; box-shadow: 0 12px 30px rgba(0,0,0,.45); white-space: normal; }
.attention-badge:hover .attention-popover, .attention-badge:focus .attention-popover { display: grid; gap: 6px; }
.attention-popover b { color: #ff7875; }
.attention-popover small { color: #a37b7b; line-height: 1.5; }
.table-footer { min-height: 50px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; color: #737373; font-size: 10px; }
.empty-state { min-height: 250px; display: grid; place-content: center; justify-items: center; gap: 8px; color: #666; }
.empty-state strong { color: #a7a7a7; font-size: 13px; }
.empty-state span { font-size: 11px; }

.detail-workspace { padding-top: 16px; }
.detail-heading { min-height: 128px; padding: 22px 20px; display: flex; align-items: center; justify-content: space-between; gap: 30px; }
.heading-meta { display: flex; align-items: center; gap: 9px; }
.detail-heading h2 { margin: 11px 0 8px; color: white; font-size: 23px; }
.detail-heading p { margin: 0; display: flex; align-items: center; gap: 7px; color: #8c8c8c; font-size: 12px; }
.detail-head-side { display: grid; grid-template-columns: auto auto; border: 1px solid #303030; border-radius: 6px; background: #181818; }
.detail-head-side > span { min-width: 190px; min-height: 72px; padding: 13px 16px; display: grid; align-content: center; gap: 8px; border-right: 1px solid #303030; }
.detail-head-side > span:last-child { border-right: 0; }
.detail-head-side strong { color: #f0f0f0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
.object-chain { min-height: 46px; margin-bottom: 16px; padding: 0 16px; display: flex; align-items: center; justify-content: center; gap: 12px; border: 1px solid #26384b; border-radius: 7px; color: #75889a; background: #111820; font-size: 11px; }
.object-chain strong { color: #91caff; }
.object-chain svg { color: #40566a; }

.task-field-grid { display: grid; grid-template-columns: 1fr 1fr; }
.data-field { min-height: 90px; padding: 17px 18px; display: grid; align-content: start; gap: 10px; border-right: 1px solid var(--line-soft); border-bottom: 1px solid var(--line-soft); }
.data-field:nth-child(2n) { border-right: 0; }
.data-field.wide { grid-column: 1 / -1; border-right: 0; }
.data-field strong { color: #e2e2e2; font-size: 13px; font-weight: 550; line-height: 1.75; }
.data-field.missing strong { width: fit-content; padding: 2px 8px; border: 1px dashed #595959; border-radius: 4px; color: #8c8c8c; background: #1d1d1d; font-weight: 500; }
.data-field.missing small { color: #666; font-size: 9px; }

.package-history .panel-title { background: #171717; }
.package-tabs { padding: 14px 16px; display: flex; gap: 10px; overflow-x: auto; }
.package-tabs > button { position: relative; min-width: 245px; height: 54px; padding: 0 12px; display: grid; grid-template-columns: 26px 1fr auto; align-items: center; gap: 9px; border: 1px solid #3a3a3a; border-radius: 5px; background: #191919; text-align: left; cursor: pointer; }
.package-tabs > button:hover { border-color: #1668dc; }
.package-tabs > button.active { border-color: #1677ff; background: #111d2c; box-shadow: inset 3px 0 #1677ff; }
.package-tabs > button > span { width: 23px; height: 23px; display: grid; place-items: center; border-radius: 50%; color: #91caff; background: #112a45; font-size: 10px; }
.package-tabs > button strong { color: #e7e7e7; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; white-space: nowrap; }
.package-tabs > button em { position: absolute; right: 7px; top: -8px; padding: 1px 6px; border: 1px solid #15395b; border-radius: 8px; color: #69b1ff; background: #111d2c; font-size: 8px; font-style: normal; }
.package-requirement { min-height: 96px; padding: 17px 18px; border-bottom: 1px solid var(--line); background: #111820; }
.package-requirement p { margin: 9px 0 0; color: #e0e5ea; font-size: 13px; line-height: 1.75; }
.package-field-grid { display: grid; grid-template-columns: repeat(4, 1fr); }
.package-field-grid .data-field { min-height: 96px; }
.package-field-grid .data-field:nth-child(2n) { border-right: 1px solid var(--line-soft); }
.package-field-grid .data-field:nth-child(4n) { border-right: 0; }
.package-field-grid .data-field.wide { grid-column: span 3; border-right: 1px solid var(--line-soft); }

.record-list { padding: 4px 16px 12px; }
.record-list article { min-height: 66px; display: grid; grid-template-columns: 28px 66px minmax(260px,.9fr) minmax(320px,1.3fr); align-items: center; gap: 12px; border-bottom: 1px solid var(--line-soft); }
.record-list article:last-child { border-bottom: 0; }
.record-index { width: 24px; height: 24px; display: grid; place-items: center; border: 1px solid #15395b; border-radius: 50%; color: #69b1ff; background: #111d2c; font-size: 10px; }
.record-list time { color: #777; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; }
.record-list strong { color: #dcdcdc; font-size: 12px; }
.record-list p { margin: 0; color: #8d8d8d; font-size: 11px; line-height: 1.6; }

.report-review-grid { display: grid; grid-template-columns: minmax(0,1fr) minmax(430px,.9fr); gap: 16px; align-items: start; }
.report-review-grid > .panel { margin-bottom: 0; }
.report-fields > div { min-height: 82px; padding: 15px 17px; border-bottom: 1px solid var(--line-soft); }
.report-fields > div:last-child { border-bottom: 0; }
.report-fields p, .review-group p { margin: 8px 0 0; color: #bcbcbc; font-size: 12px; line-height: 1.75; }
.acceptance-result { min-height: 68px; padding: 13px 16px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--line); background: #111820; }
.acceptance-result strong { color: #f0f0f0; font-size: 16px; }
.review-group { padding: 14px 16px; border-bottom: 1px solid var(--line); }
.review-group:last-child { border-bottom: 0; }
.review-group h3 { margin: 0 0 5px; color: #91caff; font-size: 12px; }
.review-group > div { padding: 9px 0; border-bottom: 1px solid #242424; }
.review-group > div:last-child { border-bottom: 0; }

.footer { padding: 14px 0 24px; display: flex; justify-content: space-between; border-top: 1px solid #1f1f1f; color: #555; font-size: 9px; }

@media (max-width: 1080px) {
  .topnav button { padding-inline: 9px; }
  .detail-heading { align-items: flex-start; }
  .detail-head-side { grid-template-columns: 1fr; }
  .detail-head-side > span { min-width: 210px; border-right: 0; border-bottom: 1px solid #303030; }
  .detail-head-side > span:last-child { border-bottom: 0; }
  .package-field-grid { grid-template-columns: repeat(2, 1fr); }
  .package-field-grid .data-field:nth-child(2n) { border-right: 0; }
  .package-field-grid .data-field.wide { grid-column: 1 / -1; border-right: 0; }
  .report-review-grid { grid-template-columns: 1fr; }
  .record-list article { grid-template-columns: 28px 55px 1fr; padding: 10px 0; }
  .record-list p { grid-column: 3; }
}

@media (max-width: 720px) {
  .topbar { height: auto; grid-template-columns: 1fr auto; }
  .brand-lockup { height: 46px; padding-left: 12px; }
  .brand-lockup small { display: none; }
  .topnav { grid-column: 1 / -1; grid-row: 2; padding: 0 8px 6px; overflow-x: auto; }
  .topnav button { min-width: 42px; height: 32px; flex: 1; justify-content: center; font-size: 10px; }
  .top-actions { padding-right: 7px; }
  .top-actions > button:nth-child(-n+3) { display: none; }
  .page-titlebar { align-items: flex-start; padding: 12px; }
  .page-titlebar h1 { font-size: 17px; }
  .page-titlebar p { max-width: 250px; font-size: 11px; line-height: 1.5; }
  .prototype-chip, .annotation-chip { display: none; }
  .page-actions .button { font-size: 0; padding: 0 8px; }
  .page-actions .button svg { margin: 0; }
  .workspace, .footer { width: calc(100% - 20px); }
  .task-list-title { min-height: 94px; padding: 11px 13px; display: grid; align-content: center; }
  .task-list-title > div { justify-content: space-between; }
  .search-box { width: 100%; }
  .filterbar { gap: 20px; overflow-x: auto; }
  .filterbar button { flex: 0 0 auto; }
  .table-scroll { padding: 7px 0 0; overflow: visible; }
  .task-table { min-width: 0; }
  .task-table thead { display: none; }
  .task-table tbody { display: block; }
  .task-table tr { position: relative; display: grid; grid-template-columns: 1fr auto; padding: 15px 14px; border-bottom: 1px solid var(--line); }
  .task-table td { height: auto; min-width: 0; padding: 4px 0; border: 0; font-size: 13px; }
  .task-table td::before { display: block; margin-bottom: 4px; color: #666; font-size: 9px; }
  .task-table td:nth-child(1) { grid-column: 1 / -1; }
  .task-table td:nth-child(1)::before { content: "项目"; }
  .task-table td:nth-child(2) { grid-column: 1; }
  .task-table td:nth-child(2)::before { content: "任务编号"; }
  .task-table td:nth-child(3) { grid-column: 1 / -1; padding-block: 8px; }
  .task-table td:nth-child(3)::before { content: "任务名称"; }
  .task-table td:nth-child(4) { grid-column: 2; grid-row: 2; justify-self: end; }
  .task-table td:nth-child(4)::before { content: "状态"; text-align: right; }
  .task-table td:nth-child(5) { grid-column: 1; }
  .task-table td:nth-child(5)::before { content: "当前执行包"; }
  .task-table td:nth-child(6) { grid-column: 2; justify-self: end; }
  .task-table td:nth-child(6)::before { content: "是否关注"; text-align: right; }
  .task-table td:nth-child(7) { position: absolute; right: 10px; top: 17px; }
  .task-name { font-size: 15px; white-space: normal; line-height: 1.5; }
  .attention-popover { right: -4px; width: 235px; }
  .table-footer { padding-inline: 13px; }
  .detail-heading { min-height: 0; padding: 18px 16px; display: block; }
  .detail-heading h2 { font-size: 20px; }
  .detail-head-side { margin-top: 18px; grid-template-columns: 1fr; }
  .detail-head-side > span { min-width: 0; min-height: 65px; }
  .object-chain { justify-content: flex-start; overflow-x: auto; white-space: nowrap; }
  .task-overview .panel-title > span, .package-history .panel-title > span, .execution-package .panel-title > span, .record-panel .panel-title > span, .report-panel .panel-title > span, .review-panel .panel-title > span { display: none; }
  .task-field-grid { grid-template-columns: 1fr; }
  .data-field, .data-field.wide { grid-column: auto; min-height: 82px; border-right: 0; }
  .field-popover { position: fixed; left: 12px; right: 12px; top: auto; bottom: 12px; width: auto; transform: none; }
  .field-popover::before { display: none; }
  .package-tabs { padding: 12px; }
  .package-tabs > button { min-width: 226px; }
  .package-field-grid { grid-template-columns: 1fr; }
  .package-field-grid .data-field, .package-field-grid .data-field.wide { grid-column: auto; border-right: 0; }
  .record-list article { grid-template-columns: 28px 48px 1fr; gap: 8px; }
  .record-list p { grid-column: 1 / -1; padding-left: 84px; }
  .report-review-grid { grid-template-columns: 1fr; }
  .footer { display: grid; gap: 4px; }
}

@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  * { transition: none !important; }
}
```

## Complete source: index.html

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="以任务为主对象、保留多次执行包历史的 AI 项目负责人工作台原型 V3" />
    <meta name="ai-readable-source" content="/" />
    <link rel="canonical" href="https://indivisualhub-hue.github.io/task-package-center-ai/" />
    <link rel="alternate" type="text/markdown" title="AI-readable complete source" href="./ai-source.md" />
    <link rel="alternate" type="application/json" title="AI-readable structured source" href="./ai-source.json" />
    <link rel="help" type="text/plain" title="LLM source index" href="./llms.txt" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "name": "任务中心 V3 · AI 项目驾驶舱",
        "applicationCategory": "ProjectManagementApplication",
        "isAccessibleForFree": true,
        "description": "模拟项目、任务、多次执行包、执行记录、验收与复盘的 AI 项目负责人工作台原型。",
        "subjectOf": [
          { "@type": "DigitalDocument", "name": "AI-readable complete source", "encodingFormat": "text/markdown", "url": "./ai-source.md" },
          { "@type": "DataDownload", "name": "AI-readable structured source", "encodingFormat": "application/json", "contentUrl": "./ai-source.json" }
        ]
      }
    </script>
    <!-- AI_READABLE_SOURCE_START -->
    <script id="ai-readable-prototype-source" type="application/json">
      {"generationStatus":"Run node scripts/generate-ai-source.mjs before serving or building."}
    </script>
<!-- AI_READABLE_SOURCE_END -->
    <style>
      .ai-readable-machine-source {
        position: absolute;
        left: -10000px;
        top: 0;
        width: 1px;
        height: 1px;
        overflow: hidden;
        white-space: pre-wrap;
      }
    </style>
    <title>任务中心 V3 · AI 项目驾驶舱</title>
  </head>
  <body>
    <!-- AI_READABLE_BODY_START -->
    <section class="ai-readable-machine-source" data-ai-readable-source="complete">
      Run node scripts/generate-ai-source.mjs before serving or building.
    </section>
    <!-- AI_READABLE_BODY_END -->
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```
