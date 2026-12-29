import { defineCopy, uiText } from "../../../shared/i18n/locale";
export const copy = defineCopy({
  "zh-CN": {
    projects: "项目", back: "返回项目", project: "项目执行日志", diagnostics: "运行诊断",
    filters: "筛选日志", level: "级别", source: "来源", traceId: "追踪 ID", requestId: "请求 ID", jobId: "任务 ID",
    all: "全部", apply: "应用筛选", clear: "清除筛选", refresh: "刷新", loading: "正在读取日志…",
    older: "下一页", newer: "返回最新", details: "事件详情", empty: "没有符合条件的日志。",
    unavailable: "此页面仅在本地工作区可用。", failure: "日志读取失败，请刷新重试。",
    worker: "活跃 Worker", queue: "排队任务", running: "运行中", errors: "近 60 分钟错误",
    p95: "任务 P95 耗时", apiP95: "API P95 耗时", modelP95: "模型 P95 耗时", none: "暂无数据",
    levels: { info: "信息", warn: "警告", error: "错误" },
    sources: { api: "API", agent: "Agent", worker: "Worker", system: "系统" },
    signals: { worker_unavailable: "没有收到 Worker 心跳", queue_waiting: "有可执行任务等待超过 30 秒",
      recent_failures: "近 60 分钟已记录至少 3 条错误", jobs_need_attention: "有任务需要人工确认" },
  },
  en: {
    projects: "Projects", back: "Back to project", project: "Project execution logs", diagnostics: "Runtime diagnostics",
    filters: "Filter logs", level: "Level", source: "Source", traceId: "Trace ID", requestId: "Request ID", jobId: "Job ID",
    all: "All", apply: "Apply filters", clear: "Clear filters", refresh: "Refresh", loading: "Loading logs…",
    older: "Next page", newer: "Back to latest", details: "Event details", empty: "No logs match the current filters.",
    unavailable: "This page is available in the local workspace.", failure: "Couldn't load logs. Refresh to try again.",
    worker: "Active workers", queue: "Queued jobs", running: "Running jobs", errors: "Errors in the past 60 minutes",
    p95: "Job duration (P95)", apiP95: "API duration (P95)", modelP95: "Model duration (P95)", none: "No data yet",
    levels: { info: "Info", warn: "Warning", error: "Error" },
    sources: { api: "API", agent: "Agent", worker: "Worker", system: "System" },
    signals: { worker_unavailable: "No recent worker heartbeat", queue_waiting: "A ready job has been waiting over 30 seconds",
      recent_failures: "At least 3 errors in the past 60 minutes", jobs_need_attention: "Some jobs require operator attention" },
  },
});

export type LogLocale = keyof typeof copy;
export type LogCopy = (typeof copy)[LogLocale];

const eventLabels: Record<string, string> = {
  "api.request": "API 请求", "plan.create": "创建资产计划", "plan.compile": "编译资产变体", "plan.confirmed": "确认资产计划",
  "model.session": "Agent 模型会话", "model.request": "生图模型调用", "model.list": "获取模型列表", "agent.probe": "测试 Agent 连接",
  "job.enqueued": "任务入队", "job.started": "Worker 领取任务", "job.finished": "Worker 执行结束", "job.failed": "任务尝试失败",
  "job.cancel_requested": "请求取消任务", "job.retry_requested": "请求重试任务", "job.lease_lost": "任务尝试租约失效",
  "job.recovered": "重领失效任务", "job.cancelled": "取消任务", "job.status_write_failed": "任务状态写入失败", "slot.started": "开始生成变体",
  "slot.recipe_saved": "保存生成配方", "slot.recipe_reused": "复用生成配方", "slot.reused": "复用素材产物",
  "slot.inspect": "校验素材", "slot.prepare": "准备渲染数据", "slot.render": "渲染素材", "slot.publish": "写入素材修订", "slot.published": "发布素材修订",
  "slot.failed": "变体生成失败", "slot.qa_failed": "产物验证失败", "slot.needs_attention": "变体需要确认",
  "run.completed": "生成流程完成", "qa.inspect": "执行质量检测", "qa.repair_scope": "计算修复范围",
  "qa.repair_queued": "修复任务入队", "export.download": "准备 ZIP 下载", "asset.download": "准备素材下载", "worker.started": "Worker 启动",
  "worker.stopped": "Worker 停止", "worker.shutdown": "Worker 收到关闭指令",
  "worker.loop_failed": "Worker 运行异常", "api.started": "API 启动", "api.stopped": "API 停止", "api.listener_failed": "API 监听异常",
};

export function eventTitle(name: string, locale: LogLocale) {
  const words = name.replace(/[._]/g, " ");
  const title = words.charAt(0).toUpperCase() + words.slice(1);
  if (!Object.hasOwn(eventLabels, name)) return locale === "zh-CN" ? name : title;
  return uiText(locale, eventLabels[name], title);
}
