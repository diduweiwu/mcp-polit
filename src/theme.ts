/**
 * 主题：明暗模式与主题色管理。
 *
 * 主题色（accent color）为可选项（设置 → 外观），色值写入根元素 CSS 变量
 * --c-primary；按钮、选中高亮、悬浮反馈等全部从该变量派生（见 index.css）。
 * 明暗模式支持 亮色 / 暗色 / 跟随系统 三态，选择持久化到后端 settings。
 */

/** 明暗模式：system = 跟随系统 */
export type ThemeMode = "light" | "dark" | "system";

/** 主题色选项（设置 → 外观）：key 持久化到 settings，color 写入 --c-primary */
export const ACCENT_COLOR_OPTIONS: Array<{ key: string; label: string; color: string }> = [
  { key: "sky", label: "天蓝", color: "#38bdf8" },
  { key: "cyan", label: "青碧", color: "#06b6d4" },
  { key: "indigo", label: "靛蓝", color: "#6366f1" },
  { key: "violet", label: "紫罗兰", color: "#8b5cf6" },
  { key: "rose", label: "玫红", color: "#f43f5e" },
  { key: "emerald", label: "翠绿", color: "#10b981" },
  { key: "amber", label: "琥珀", color: "#f59e0b" },
];

/** 主题色默认 key（未设置 / 设置了未知 key 时回退） */
export const DEFAULT_ACCENT_KEY = "sky";

/**
 * 按 key 解析主题色色值；未知 key 返回 undefined（回退默认色）。
 *
 * @example
 * applyAccentColor(resolveAccentColor(settings["accent_color"])); // 启动恢复
 */
export function resolveAccentColor(key: string | undefined): string | undefined {
  return ACCENT_COLOR_OPTIONS.find((o) => o.key === key)?.color;
}

/**
 * 应用主题色：把色值写入根元素内联 CSS 变量 --c-primary（优先级高于 :root 默认值）。
 *
 * 色值非法（非 6 位 hex）时不写入并清除内联值回退默认，防止 color-mix 派生链
 * （--c-primary-strong / --c-hover）整体失效。
 *
 * @example
 * applyAccentColor("#f43f5e"); // 玫红
 * applyAccentColor(undefined); // 回退默认天蓝
 */
export function applyAccentColor(color: string | undefined) {
  const root = document.documentElement;
  const valid = color != null && /^#[0-9a-fA-F]{6}$/.test(color.trim());
  if (valid) root.style.setProperty("--c-primary", color!.trim());
  else root.style.removeProperty("--c-primary");
}

/** 三态选项（顶栏下拉与设置弹窗共用） */
export const THEME_MODE_OPTIONS: Array<{ key: ThemeMode; label: string }> = [
  { key: "light", label: "亮色" },
  { key: "dark", label: "暗色" },
  { key: "system", label: "跟随系统" },
];

/** 明暗模式对应的图标名（UI 层映射 lucide 图标用） */
export function modeIconName(mode: ThemeMode): "sun" | "moon" | "monitor" {
  return mode === "dark" ? "moon" : mode === "system" ? "monitor" : "sun";
}

/** 切换明暗模式（system 时查询系统偏好；给 html 加/去掉 dark 类） */
export function applyThemeMode(mode: ThemeMode) {
  const dark =
    mode === "dark" ||
    (mode === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** 订阅系统明暗变化（themeMode = system 时实时生效） */
export function watchSystemTheme(cb: () => void): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** 明暗模式循环顺序：亮色 -> 暗色 -> 跟随系统 */
export function nextThemeMode(mode: ThemeMode): ThemeMode {
  return mode === "light" ? "dark" : mode === "dark" ? "system" : "light";
}
