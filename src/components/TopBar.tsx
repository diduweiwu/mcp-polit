/**
 * 顶栏：左上角项目切换器 + 全局环境切换（下拉面板模糊过滤、最多显示前 10 条，
 * 全量浏览与新建 / 编辑 / 删除 / 管理统一走旁边「浏览全部」双重抽屉：
 * 第一层列表 + 第二层表单/管理）；右侧布局均分、设置与风格模式切换。
 */
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Check,
  ChevronDown,
  Columns3,
  LayoutGrid,
  Monitor,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
  X,
  Zap,
} from "lucide-react";
import { activeEnvName, useAppStore } from "../store";
import { THEME_MODE_OPTIONS, type ThemeMode } from "../theme";
import { openRepoPage, REPO_URL } from "../api";
import { buildEnvOptions, envLabel } from "../lib/env";
import { Dropdown, MenuItem, Tooltip } from "./ui";
import { GithubIcon } from "./icons";
import { SettingsModal } from "./SettingsModal";
import { ProjectCenterDrawer } from "./ProjectCenterDrawer";
import { EnvironmentCenterDrawer } from "./EnvironmentCenterDrawer";

/** 风格模式 -> 图标 */
function ModeIcon({ mode }: { mode: ThemeMode }) {
  return mode === "dark" ? (
    <Moon size={14} />
  ) : mode === "system" ? (
    <Monitor size={14} />
  ) : (
    <Sun size={14} />
  );
}

/** 是否 macOS（快捷键提示文案用：macOS 惯例 ⌘,，其余平台 Ctrl+,） */
const IS_MAC = navigator.userAgent.includes("Mac");

/** 下拉面板内最多显示的过滤结果条数；更多条目用顶栏「浏览全部」抽屉（网格/表格分页）查看 */
const DROPDOWN_MAX = 10;

/**
 * 顶栏按下即拖动窗口。
 *
 * 规则：左键按下、且落点不在任何交互元素（按钮/输入框/菜单）内时，
 * 调用系统级 startDragging 进入窗口拖动——比 data-tauri-drag-region
 * 更可靠（后者要求命中元素本身，顶栏子元素会挡住大部分区域）。
 */
function handleDragMouseDown(e: React.MouseEvent<HTMLElement>) {
  if (e.button !== 0) return;
  const target = e.target as HTMLElement;
  if (target.closest("button, input, select, textarea, [role='menu']")) return;
  /* 顶栏里挂载的弹窗（Modal）portal 到 body：React 合成事件仍会沿组件树
     冒泡到 header，但 DOM 上弹窗不在 header 内——按下属正常文本选择等
     交互，必须排除，否则弹窗里拖选文本会误拖窗口 */
  if (!(e.currentTarget as HTMLElement).contains(target)) return;
  void getCurrentWindow().startDragging();
}

/** 顶栏 */
export function TopBar() {
  const {
    projects,
    activeProjectId,
    themeMode,
    setActiveProject,
    setThemeMode,
    environments,
    switchActiveEnv,
  } = useAppStore();
  /** 当前激活的全局环境名（空串 = 未选择环境，配置里的 {{}} 引用会在连接时报错引导） */
  const envName = useAppStore((s) => activeEnvName(s));

  const active = projects.find((p) => p.id === activeProjectId) ?? null;
  /* 设置弹窗开关放全局 store：原生菜单「检查更新」需要从 App 层远程打开弹窗 */
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  /** 「全部项目」中心抽屉开关（浏览 / 选择 / 新建 / 编辑 / 删除统一入口，双重抽屉） */
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  /** 「全部环境」中心抽屉开关（浏览 / 选择 / 管理环境统一入口） */
  const [envPickerOpen, setEnvPickerOpen] = useState(false);
  /** 项目下拉的关键字过滤（每次打开下拉时清空） */
  const [projectKw, setProjectKw] = useState("");
  /** 环境下拉的关键字过滤（每次打开下拉时清空；与项目下拉同款模糊匹配） */
  const [envKw, setEnvKw] = useState("");
  /** 按关键字过滤后的项目列表（不区分大小写，匹配项目名） */
  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(projectKw.trim().toLowerCase()),
  );
  /** 环境选择条目：首项「不使用环境」占位 + 当前项目的环境列表（环境与项目绑定） */
  const envOptions = buildEnvOptions(environments);
  /** 按关键字过滤后的环境选项（不区分大小写匹配显示名） */
  const filteredEnvOptions = envOptions.filter((o) =>
    envLabel(o).toLowerCase().includes(envKw.trim().toLowerCase()),
  );

  /* 全局快捷键：⌘,（macOS）/ Ctrl+,（其他平台）打开设置（桌面应用惯例键位）；
     ⌘⇧F / Ctrl+Shift+F 打开资源树搜索（对齐 IDE「全局搜索」键位习惯）。
     已打开时重复触发幂等；Esc 关闭由 Modal 自带 */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        useAppStore.getState().openSettings();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "f" || e.key === "F")) {
        // 输入法组合态不响应；存在全屏遮罩（Modal 弹窗、结果放大抽屉、右键菜单、
        // 搜索弹窗自身）时不在主界面，不触发——全屏 fixed 遮罩是它们的共同特征
        if (e.isComposing || e.keyCode === 229) return;
        if (document.querySelector(".fixed.inset-0")) return;
        if (useAppStore.getState().activeProjectId == null) return;
        e.preventDefault();
        useAppStore.getState().openTreeSearch();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  /** 当前模式的中文名（下拉按钮显示） */
  const modeLabel =
    THEME_MODE_OPTIONS.find((o) => o.key === themeMode)?.label ?? "亮色";

  return (
    // 整条顶栏可拖动窗口（onMouseDown 里排除按钮等交互元素）
    // pl-[84px]：为 macOS Overlay 模式下系统原生红绿灯的默认位置留白
    <header
      onMouseDown={handleDragMouseDown}
      className="flex h-12 shrink-0 cursor-default items-center justify-between border-b border-line bg-panel pl-[84px] pr-3"
    >
      {/* 左侧：Logo + 项目切换（左侧留白是 macOS 悬浮红绿灯的区域） */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 pr-1">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-md text-white"
            style={{ background: "linear-gradient(135deg, #FB7185, #E11D48)" }}
            title="MCPilot"
          >
            <Zap size={14} />
          </span>
          <span className="text-[14px] font-bold tracking-wide">MCPilot</span>
        </div>

        {/* 项目组：切换下拉 + 全量浏览入口连成一个按钮组（中缝共享边线，圆角只在两端） */}
        <div className="flex items-center">
        <Dropdown
          panelClassName="w-[220px]"
          trigger={(open, toggle) => (
            <button
              className="btn-ghost h-8 gap-2 !px-2.5 rounded-r-none"
              onClick={() => {
                setProjectKw("");
                toggle();
              }}
              title="切换项目"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: active ? "var(--c-ok)" : "var(--c-ink-soft)" }}
              />
              <span className="max-w-[160px] truncate">
                {active ? active.name : "未选择项目"}
              </span>
              <ChevronDown
                size={14}
                className={`text-inksoft transition-transform ${open ? "rotate-180" : ""}`}
              />
            </button>
          )}
        >
          {(close) => (
            <>
              {/* 关键字过滤：模糊匹配项目名；结果最多显示前 10 条（placeholder 注明），
                  新建 / 编辑 / 删除 / 全量浏览统一走顶栏「浏览全部项目」双重抽屉 */}
              <div className="px-2 pb-1 pt-1.5">
                <div className="relative">
                  <input
                    className={`field !py-1 text-[12.5px] ${projectKw ? "pr-7" : ""}`}
                    autoFocus
                    placeholder="搜索（最多显示10条）"
                    value={projectKw}
                    onChange={(e) => setProjectKw(e.target.value)}
                  />
                  {projectKw && (
                    <button
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-inksoft transition-colors hover:bg-hover hover:text-ink"
                      aria-label="清空搜索"
                      onClick={() => setProjectKw("")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-[320px] overflow-y-auto pb-1">
                {filteredProjects.slice(0, DROPDOWN_MAX).map((p) => (
                  <MenuItem
                    key={p.id}
                    label={p.name}
                    icon={
                      p.id === activeProjectId ? (
                        <Check size={14} className="text-primarystrong" />
                      ) : (
                        <span className="w-[14px]" />
                      )
                    }
                    onClick={() => {
                      void setActiveProject(p.id);
                      close();
                    }}
                  />
                ))}
                {filteredProjects.length === 0 && (
                  <div className="px-3 py-2 text-[12px] text-inksoft/70">
                    没有匹配的项目
                  </div>
                )}
                {filteredProjects.length > DROPDOWN_MAX && (
                  <p className="px-3 pb-1.5 pt-1 text-[11px] leading-relaxed text-inksoft/70">
                    其余 {filteredProjects.length - DROPDOWN_MAX} 个未显示，可点击右侧按钮浏览全部项目
                  </p>
                )}
              </div>
            </>
          )}
        </Dropdown>

        {/* 浏览全部项目：独立入口（下拉面板只保留前 10 条快速切换，全量浏览走弹窗） */}
        <Tooltip content="浏览全部项目（网格 / 表格）">
          <button
            className="btn-ghost h-8 !px-2 rounded-l-none border-l-0"
            aria-label="浏览全部项目"
            onClick={() => setProjectPickerOpen(true)}
          >
            <LayoutGrid size={15} />
          </button>
        </Tooltip>
        </div>
      </div>

      {/* 右侧：环境切换/管理 + 均分布局 + 设置 + 明暗切换 + GitHub 仓库 */}
      <div className="flex items-center gap-1.5">
        {/* 环境组：切换下拉 + 全量浏览/管理入口连成一个按钮组（中缝共享边线，圆角只在两端） */}
        <div className="flex items-center">
        {/* 全局环境切换：一处切换影响项目内全部 Server 的 {{}} 引用解析（Apifox 式） */}
        <Dropdown
          panelClassName="w-[220px]"
          trigger={(open, toggle) => (
            <button
              className="btn-ghost h-8 gap-1.5 !px-2.5 rounded-r-none"
              onClick={() => {
                setEnvKw("");
                toggle();
              }}
              title="切换全局环境（Server 配置里的 {{变量名}} 按此环境解析）"
            >
              <SlidersHorizontal size={14} />
              <span className="max-w-[120px] truncate">
                {envName ? `环境：${envName}` : "环境：未选择"}
              </span>
              <ChevronDown
                size={14}
                className={`text-inksoft transition-transform ${open ? "rotate-180" : ""}`}
              />
            </button>
          )}
        >
          {(close) => (
            <>
              {/* 关键字过滤（模糊匹配显示名，「不使用环境」占位项参与过滤）：
                  结果最多显示前 10 条（placeholder 注明），浏览 / 管理 / 切换
                  统一走顶栏「浏览全部环境」双重抽屉 */}
              <div className="px-2 pb-1 pt-1.5">
                <div className="relative">
                  <input
                    className={`field !py-1 text-[12.5px] ${envKw ? "pr-7" : ""}`}
                    autoFocus
                    placeholder="搜索（最多显示10条）"
                    value={envKw}
                    onChange={(e) => setEnvKw(e.target.value)}
                  />
                  {envKw && (
                    <button
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-inksoft transition-colors hover:bg-hover hover:text-ink"
                      aria-label="清空搜索"
                      onClick={() => setEnvKw("")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-[320px] overflow-y-auto pb-1">
                {filteredEnvOptions.slice(0, DROPDOWN_MAX).map((o) => (
                  <MenuItem
                    key={o.name}
                    label={envLabel(o)}
                    icon={
                      envName === o.name ? (
                        <Check size={14} className="text-primarystrong" />
                      ) : (
                        <span className="w-[14px]" />
                      )
                    }
                    onClick={() => {
                      void switchActiveEnv(o.name);
                      close();
                    }}
                  />
                ))}
                {filteredEnvOptions.length === 0 && (
                  <div className="px-3 py-2 text-[12px] text-inksoft/70">
                    没有匹配的环境
                  </div>
                )}
                {filteredEnvOptions.length > DROPDOWN_MAX && (
                  <p className="px-3 pb-1.5 pt-1 text-[11px] leading-relaxed text-inksoft/70">
                    其余 {filteredEnvOptions.length - DROPDOWN_MAX} 个未显示，可点击右侧按钮浏览全部环境
                  </p>
                )}
              </div>
            </>
          )}
        </Dropdown>

        {/* 浏览全部环境：独立入口（下拉面板只保留前 10 条快速切换，浏览 / 管理 / 切换统一走双重抽屉） */}
        <Tooltip content="浏览全部环境（网格 / 表格）">
          <button
            className="btn-ghost h-8 !px-2 rounded-l-none border-l-0"
            aria-label="浏览全部环境"
            onClick={() => setEnvPickerOpen(true)}
          >
            <LayoutGrid size={15} />
          </button>
        </Tooltip>
        </div>

        <Tooltip content="四栏均分宽度（有折叠栏时先全部展开）">
          <button
            className="btn-ghost h-8 !px-2"
            onClick={() => useAppStore.getState().equalizeLayout()}
          >
            <Columns3 size={15} />
          </button>
        </Tooltip>
        <Tooltip content={IS_MAC ? "设置（⌘,）" : "设置（Ctrl+,）"}>
          <button
            className="btn-ghost h-8 !px-2"
            onClick={() => useAppStore.getState().openSettings()}
          >
            <Settings size={15} />
          </button>
        </Tooltip>
        {/* 风格模式：下拉选择（亮色 / 暗色 / 系统）；面板左缘与按钮左缘对齐（面板比按钮宽，右对齐会向左伸出） */}
        <Dropdown
          trigger={(open, toggle) => (
            <button
              className="btn-ghost h-8 gap-1.5 !px-2.5"
              onClick={toggle}
            >
            <ModeIcon mode={themeMode} />
            <span className="text-[12px]">{modeLabel}</span>
            <ChevronDown
              size={12}
              className={`text-inksoft transition-transform ${open ? "rotate-180" : ""}`}
            />
            </button>
          )}
        >
          {(close) => (
            <>
              {THEME_MODE_OPTIONS.map((o) => (
                <MenuItem
                  key={o.key}
                  label={o.label}
                  icon={
                    themeMode === o.key ? (
                      <Check size={13} className="text-primarystrong" />
                    ) : (
                      <ModeIcon mode={o.key} />
                    )
                  }
                  onClick={() => {
                    void setThemeMode(o.key);
                    close();
                  }}
                />
              ))}
            </>
          )}
        </Dropdown>
        {/* GitHub 仓库主页：系统默认浏览器打开 */}
        <Tooltip content={`GitHub 仓库（${REPO_URL}）`}>
          <button
            className="btn-ghost h-8 !px-2"
            onClick={() => void openRepoPage()}
          >
            <GithubIcon size={15} />
          </button>
        </Tooltip>
      </div>

      {/* 全部项目中心抽屉（双重抽屉）：浏览 / 切换 / 新建 / 编辑 / 删除统一入口；
          原独立「新建项目」「管理项目」弹窗已收编于此 */}
      <ProjectCenterDrawer open={projectPickerOpen} onClose={() => setProjectPickerOpen(false)} />

      {/* 全部环境中心抽屉（双重抽屉）：浏览 / 切换 / 管理环境统一入口（环境按项目绑定） */}
      <EnvironmentCenterDrawer open={envPickerOpen} onClose={() => setEnvPickerOpen(false)} />

      {/* 设置弹窗（关闭走 store：顺带清除菜单触发的自动检查标记） */}
      <SettingsModal open={settingsOpen} onClose={() => useAppStore.getState().closeSettings()} />
    </header>
  );
}
