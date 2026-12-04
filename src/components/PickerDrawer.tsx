/**
 * 通用分页选择抽屉：网格（grid）/ 表格（table）两种视图切换 + 关键字过滤 +
 * 前端分页 + 可选条目操作区（编辑 / 删除）+ 底部操作槽（新建 / 管理入口）。
 *
 * 供「项目中心」「环境中心」抽屉复用：条目全量在内存中，过滤与分页均在前端
 * 完成，不发请求。视图偏好（grid/table）写 localStorage 跨会话记忆，各中心
 * 共用同一偏好。顶栏下拉面板（含模糊匹配、前 10 条快速切换）不受影响——
 * 本抽屉是全量浏览与管理的统一入口。
 */
import { useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Search,
  Table2,
  X,
} from "lucide-react";
import { Drawer } from "./ui";

/** 展示视图：grid = 网格卡片（每页 8 项，2 列 4 行）；table = 表格（每页 8 项） */
type PickerView = "grid" | "table";

/** 视图偏好的 localStorage key（grid/table 跨会话记忆，各中心抽屉共用） */
const VIEW_KEY = "mcpilot.pickerView";

/** 各视图的每页条数（grid 2 列 × 4 行，抽屉宽度比弹窗窄一档） */
const PAGE_SIZE: Record<PickerView, number> = { grid: 8, table: 8 };

/**
 * 读取上次使用的视图偏好。
 *
 * @returns "table" | "grid"（无记录 / 值非法 / localStorage 不可用时回退 grid）
 */
function loadViewPref(): PickerView {
  try {
    return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "grid";
  } catch {
    return "grid";
  }
}

/** 表格列定义（table 视图用） */
export interface PickerColumn<T> {
  /** 列标题 */
  label: string;
  /** 单元格内容 */
  render: (item: T) => React.ReactNode;
  /** 单元格附加类名（如列宽 w-[30%]、名称列 font-medium；table-fixed 布局下列宽必填） */
  className?: string;
}

/** 抽屉属性（泛型参数 T = 条目类型，如 Project / 环境视图模型） */
interface PagedPickerDrawerProps<T> {
  /** 是否打开（受控；外层中心在切换到新建 / 编辑层时传 false 隐藏本层，状态保留） */
  open: boolean;
  /** 抽屉标题 */
  title: string;
  /** 标题下的说明行（如环境中心标注所属项目；不传不显示） */
  subtitle?: string;
  /** 全量条目（过滤与分页都在前端完成，不发请求） */
  items: T[];
  /** 条目的 React key */
  itemKey: (item: T) => string | number;
  /** 是否处于选中态（选中卡片 / 表格行高亮） */
  isPicked: (item: T) => boolean;
  /** 选择回调（点击卡片 / 表格行触发；是否关闭抽屉由调用方决定） */
  onPick: (item: T) => void;
  /** 关键字过滤（kw 已 trim + 小写化；不传则不显示搜索框） */
  match?: (item: T, kw: string) => boolean;
  /** 无任何匹配时的占位文案（如「没有匹配的项目」） */
  emptyText: string;
  /** grid 卡片内容（名称行 + 副行；截断由卡片容器统一处理） */
  renderCard: (item: T) => React.ReactNode;
  /** table 列定义（含名称列；不传则隐藏视图切换，仅提供 grid 视图） */
  columns?: Array<PickerColumn<T>>;
  /**
   * 条目操作区（如编辑 / 删除按钮）：table 追加「操作」列、grid 卡片右上角
   * hover 显示。点击操作已由本组件拦截冒泡，不会触发行 / 卡片的选择回调。
   * 不传则不出现操作区。
   */
  renderActions?: (item: T) => React.ReactNode;
  /** 底部操作槽（透传 Drawer footer：如「新建项目」「管理环境」入口按钮） */
  footer?: React.ReactNode;
  /** 是否允许 Esc 关闭（透传 Drawer；上层确认弹窗打开期间外层应传 false 防 Esc 连关两层） */
  escClose?: boolean;
  /** 抽屉层级（双重抽屉场景由中心组件编排：列表固定为第一层 1） */
  layer?: 1 | 2;
  /** 关闭回调（Esc / 点击遮罩 / 头部 × 触发） */
  onClose: () => void;
}

/**
 * 通用分页选择抽屉。
 *
 * 结构：头部（Drawer）→ 说明行 → 工具条（关键字过滤 + grid/table 视图切换）→
 * 内容区（网格卡片 / 表格，内部滚动）→ 分页条（常驻底部）→ 底部操作槽。
 * 切换视图 / 修改关键字自动回到第一页；过滤后无条目时显示占位文案并隐藏分页条。
 *
 * @example
 * <PagedPickerDrawer
 *   open={open} title="选择项目" items={projects}
 *   itemKey={(p) => p.id} isPicked={(p) => p.id === activeId}
 *   onPick={(p) => setActiveProject(p.id)} onClose={close}
 *   match={(p, kw) => p.name.toLowerCase().includes(kw)}
 *   emptyText="没有匹配的项目"
 *   renderCard={(p) => <span className="truncate">{p.name}</span>}
 *   columns={[{ label: "名称", render: (p) => p.name, className: "w-[30%]" }]}
 *   footer={<button onClick={startCreate}>新建项目</button>}
 * />
 */
export function PagedPickerDrawer<T>({
  open,
  title,
  subtitle,
  items,
  itemKey,
  isPicked,
  onPick,
  match,
  emptyText,
  renderCard,
  columns,
  renderActions,
  footer,
  escClose = true,
  layer = 1,
  onClose,
}: PagedPickerDrawerProps<T>) {
  /** 当前视图（跨会话记忆上次偏好；table 视图需传入 columns 才可用） */
  const [view, setView] = useState<PickerView>(loadViewPref);
  /** 过滤关键字（工具条搜索框；仅与 match 同传时显示） */
  const [kw, setKw] = useState("");
  /** 当前页（0 起算；切视图 / 改关键字时复位） */
  const [page, setPage] = useState(0);

  /** 关键字过滤后的条目（match 未传 = 全量） */
  const filtered = useMemo(() => {
    const k = kw.trim().toLowerCase();
    if (!k || !match) return items;
    return items.filter((it) => match(it, k));
  }, [items, kw, match]);

  /** 总页数与安全页码（视图切换 / 外部条目减少后页码越界时收敛到末页） */
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE[view]));
  const safePage = Math.min(page, pages - 1);
  /** 当前页要渲染的条目切片 */
  const pageItems = filtered.slice(safePage * PAGE_SIZE[view], (safePage + 1) * PAGE_SIZE[view]);

  /** 切换视图：复位页码并把偏好写 localStorage（写失败仅影响下次启动的记忆） */
  const switchView = (v: PickerView) => {
    setView(v);
    setPage(0);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* localStorage 不可用时忽略 */
    }
  };

  const hasColumns = columns != null && columns.length > 0;

  return (
    <Drawer
      open={open}
      title={title}
      onClose={onClose}
      width={480}
      layer={layer}
      bodyScroll={false}
      footer={footer}
      escClose={escClose}
    >
      <div className="flex h-full min-h-0 flex-col">
        {subtitle && <p className="mb-2 text-[11.5px] leading-relaxed text-inksoft">{subtitle}</p>}

        {/* 工具条：关键字过滤（有输入显示一键清空 ×）+ 视图切换分段按钮 */}
        <div className="mb-2 flex shrink-0 items-center gap-2">
          {match && (
            <div className="relative min-w-0 flex-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-inksoft" />
              <input
                className={`field !py-1 pl-7 text-[12.5px] ${kw ? "pr-7" : ""}`}
                placeholder="搜索…"
                value={kw}
                onChange={(e) => {
                  setKw(e.target.value);
                  setPage(0); // 关键字变化后从头翻起，避免停留在越界 / 非首页位置
                }}
              />
              {kw && (
                <button
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-inksoft transition-colors hover:bg-hover hover:text-ink"
                  aria-label="清空搜索"
                  onClick={() => {
                    setKw("");
                    setPage(0);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}
          {hasColumns && (
            <div className="flex shrink-0 rounded-md border border-line p-0.5">
              {(
                [
                  { v: "grid", Icon: LayoutGrid, label: "网格视图" },
                  { v: "table", Icon: Table2, label: "表格视图" },
                ] as Array<{ v: PickerView; Icon: typeof LayoutGrid; label: string }>
              ).map(({ v, Icon, label }) => (
                <button
                  key={v}
                  aria-label={label}
                  className={`flex h-6 w-7 items-center justify-center rounded transition-colors ${
                    view === v ? "bg-primarysoft text-primarystrong" : "text-inksoft hover:bg-hover hover:text-ink"
                  }`}
                  onClick={() => switchView(v)}
                >
                  <Icon size={13} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 内容区：无匹配显示占位；grid = 卡片网格 / table = 表格，超出内部滚动 */}
        {filtered.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-[12px] text-inksoft">
            {emptyText}
          </div>
        ) : view === "grid" ? (
          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            <div className="grid grid-cols-2 gap-1.5">
              {pageItems.map((it) => {
                const picked = isPicked(it);
                return (
                  /* div + role=button：卡片内要嵌操作按钮（HTML 不允许 button 嵌套），
                     交互语义与 TreeItem 相同（Enter / Space 等价单击） */
                  <div
                    key={itemKey(it)}
                    role="button"
                    tabIndex={0}
                    onClick={() => onPick(it)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onPick(it);
                      }
                    }}
                    className={`group relative flex h-[52px] min-w-0 cursor-pointer flex-col justify-center gap-0.5 rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                      picked ? "border-primary bg-primarysoft" : "border-line hover:bg-hover"
                    }`}
                  >
                    {renderCard(it)}
                    {/* 条目操作区：hover 显示，右上角叠放（panel 实底防文字穿透）；
                        拦截点击冒泡（不触发行选中） */}
                    {renderActions && (
                      <div
                        className="absolute right-1 top-1 flex items-center gap-0.5 rounded-md border border-line bg-panel p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {renderActions(it)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            {/* table-fixed：列宽由 className 固定分配，长文本列内 truncate 生效 */}
            <table className="w-full table-fixed border-separate border-spacing-0 text-[12.5px]">
              <thead>
                <tr>
                  {columns!.map((c) => (
                    <th
                      key={c.label}
                      className={`border-b border-line px-2.5 pb-1.5 text-left text-[11.5px] font-medium text-inksoft ${c.className ?? ""}`}
                    >
                      {c.label}
                    </th>
                  ))}
                  {renderActions && (
                    <th className="w-[84px] border-b border-line px-2.5 pb-1.5 text-left text-[11.5px] font-medium text-inksoft">
                      操作
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {pageItems.map((it) => (
                  <tr
                    key={itemKey(it)}
                    className={`cursor-pointer transition-colors ${
                      isPicked(it) ? "bg-primarysoft" : "hover:bg-hover"
                    }`}
                    onClick={() => onPick(it)}
                  >
                    {columns!.map((c) => (
                      <td
                        key={c.label}
                        className={`min-w-0 truncate border-b border-line/60 px-2.5 py-1.5 ${c.className ?? ""}`}
                      >
                        {c.render(it)}
                      </td>
                    ))}
                    {renderActions && (
                      <td className="border-b border-line/60 px-2.5 py-1.5">
                        {/* 拦截点击冒泡：操作行内按钮不触发该行的选择回调 */}
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {renderActions(it)}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 分页条：总数 + 页码居左，前后翻页居右（无匹配时整条隐藏） */}
        {filtered.length > 0 && (
          <div className="mt-2.5 flex shrink-0 items-center justify-between border-t border-line pt-2.5">
            <span className="text-[11.5px] text-inksoft">
              共 {filtered.length} 项 · 第 {safePage + 1} / {pages} 页
            </span>
            <div className="flex items-center gap-1">
              <button
                className="btn-ghost h-7 w-7 !px-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                aria-label="上一页"
                disabled={safePage === 0}
                onClick={() => setPage(safePage - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                className="btn-ghost h-7 w-7 !px-0 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                aria-label="下一页"
                disabled={safePage >= pages - 1}
                onClick={() => setPage(safePage + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
