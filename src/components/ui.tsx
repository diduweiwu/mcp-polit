/**
 * 通用 UI 原语：模态框、下拉菜单、悬浮提示、状态点、空态占位。
 * 保持零第三方 UI 依赖，风格与整体设计一致。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, X } from "lucide-react";
import type { ConnStatus } from "../types";
import type { TextRange } from "../lib/tree";

/**
 * 判断键盘事件是否处于输入法组合态（IME composing）。
 *
 * 用途：中文/日文等输入法在候选词确认阶段按 Enter/Esc，浏览器仍会派发
 * keydown（e.key 为 "Enter"/"Escape"），若不过滤会把「确认候选词」的回车
 * 误当成「提交表单」，导致输入法还没上屏英文就直接保存（macOS 上必现）。
 *
 * @param e React 键盘事件
 * @returns true = 该按键属于输入法组合过程，业务逻辑应忽略
 * @throws 无
 *
 * @example
 * ```tsx
 * <input onKeyDown={(e) => {
 *   if (isImeComposing(e)) return; // 输入法候选确认的回车不触发提交
 *   if (e.key === "Enter") submit();
 * }} />
 * ```
 */
export function isImeComposing(e: React.KeyboardEvent): boolean {
  // keyCode 229 兜底：部分旧 WebKit 在组合态 keydown 上 isComposing 不可靠
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/** 点击元素外部时触发回调（用于下拉/弹窗关闭） */
export function useClickOutside<T extends HTMLElement>(onOutside: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onOutside]);
  return ref;
}

/** 模态框属性 */
interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 底部按钮区 */
  footer?: ReactNode;
  width?: number;
  /**
   * 固定高度（px，可选）：设置后弹窗整体高度恒定，正文占满剩余空间（flex-1）内部滚动，
   * 适合内容长短不一的多页签弹窗（如设置页），切换页签时弹窗尺寸不跳变；
   * 不传时保持原有行为——高度随内容自适应，正文以 max-h 限高滚动。
   */
  height?: number;
  /**
   * 是否允许 Esc 关闭（默认 true）。嵌套弹窗场景（如管理列表内再弹删除确认）
   * 内层打开期间外层应传 false，避免按一次 Esc 把两层弹窗一起关闭；
   * 点击遮罩关闭不受影响——内层遮罩盖住外层，点击天然只落在最上层。
   */
  escClose?: boolean;
  /**
   * 内容滚动容器 ref（可选）：父组件可借此操作滚动位置，
   * 典型用途是校验错误出现在顶部时把内容滚回去，保证反馈可见。
   */
  bodyRef?: React.RefObject<HTMLDivElement | null>;
}

/** 通用模态框：带淡入/缩放入出场动画、Esc 关闭、点击遮罩关闭 */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = 520,
  height,
  escClose = true,
  bodyRef,
}: ModalProps) {
  /** 退出动画播放中标记（动画结束后才真正回调 onClose 卸载） */
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  /** 请求关闭：先播 150ms 退出动画，再交给父组件卸载 */
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(() => {
      closingRef.current = false;
      setClosing(false);
      onClose();
    }, 150);
  }, [onClose]);

  /* open 状态复位时重置内部状态 */
  useEffect(() => {
    if (!open) {
      closingRef.current = false;
      setClosing(false);
    }
  }, [open]);

  /* Esc 关闭（escClose=false 时跳过；子控件如补全下拉先消费 Esc 并 preventDefault 时不误关弹窗） */
  useEffect(() => {
    if (!open || !escClose) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) {
        requestClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, escClose, requestClose]);

  if (!open) return null;
  /* Portal 到 body：避免渲染在 Allotment 分栏子树内时被 pane 的绘制层盖住 */
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] ${
        closing ? "anim-fade-out" : "anim-fade-in"
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        className={`card flex max-h-[85vh] w-full flex-col overflow-hidden shadow-2xl ${
          closing ? "anim-zoom-out" : "anim-zoom-in"
        }`}
        style={{ maxWidth: width, ...(height ? { height } : {}) }}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="text-[14px] font-semibold">{title}</div>
          <button
            className="rounded p-1 text-inksoft hover:bg-hover hover:text-ink"
            onClick={requestClose}
            title="关闭"
          >
            <X size={16} />
          </button>
        </div>
        {/* selectable：弹窗正文（说明文字等）允许拖选复制；输入框本就可选中。
            固定高度时正文 flex-1 占满剩余空间内部滚动；否则沿用 max-h 自适应限高 */}
        <div
          ref={bodyRef}
          className={`selectable overflow-y-auto px-4 py-3 ${height ? "min-h-0 flex-1" : "max-h-[62vh]"}`}
        >
          {children}
        </div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-line bg-panel2 px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** 简单确认框属性 */
interface ConfirmProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 简单确认框（删除等操作用） */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = "删除",
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmProps) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      width={420}
      footer={
        <>
          <button className="btn-ghost" onClick={onCancel}>
            取消
          </button>
          <button className={danger ? "btn-danger" : "btn-primary"} onClick={onConfirm}>
            {confirmText}
          </button>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed text-inksoft">{message}</p>
    </Modal>
  );
}

/** 连接状态点：灰=未连接，天蓝呼吸=连接中，绿=已连接，红=错误 */
export function StatusDot({ status }: { status: ConnStatus }) {
  const cls =
    status === "connected"
      ? "bg-ok"
      : status === "connecting"
        ? "bg-primary animate-pulse"
        : status === "error"
          ? "bg-err"
          : "bg-inksoft/40";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

/** 面板空态占位 */
export function EmptyState({
  icon,
  text,
  children,
}: {
  icon?: ReactNode;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center overflow-hidden p-6 text-center">
      {/* 上下弹性块按固定比例（3:4）撑开：icon 锚定在内容区约 43% 高度处。
          文本绝对定位在锚块下方 48px（icon 底 36 + 间距 12），不占弹性流——
          icon 与文字首行的位置均与文本行数无关，并排多个空态面板可水平对齐
          （旧版整组垂直居中，文本长的面板 icon 会被顶高）。
          ⚠ 调用方若面板底部还有常驻占位条（如结果栏的日志条），需自行用负
          margin 补偿其高度，否则锚定区域不等高会残留错位。 */}
      <div className="min-h-2 shrink grow-[3]" />
      <div className="relative w-full shrink-0">
        {icon && (
          <div className="flex h-9 items-center justify-center text-inksoft/50">
            {icon}
          </div>
        )}
        <div className="absolute inset-x-0 top-[48px] flex justify-center">
          <div className="max-w-[260px] text-[13px] leading-relaxed text-inksoft">{text}</div>
        </div>
      </div>
      {children}
      <div className="min-h-2 shrink grow-[4]" />
    </div>
  );
}

/** 折叠容器属性 */
interface CollapseProps {
  /** true 展开（高度过渡到内容高度）/ false 收起（高度过渡到 0） */
  open: boolean;
  /** 折叠内容 */
  children: ReactNode;
  /** 外层容器附加类名（间距等布局用） */
  className?: string;
}

/**
 * 双向动画折叠容器：grid-rows 0fr↔1fr 高度过渡（无需测高），展开收起都有动画。
 *
 * 与条件渲染（`{open && ...}`）的差异：内容在首次展开时才挂载（未开过的条目零 DOM
 * 开销），收起时不卸载——既播放收起动画，也保留内容内部状态（如 JSON 折叠树、
 * 滚动位置），再次展开即时呈现。
 *
 * 使用示例：
 * ```tsx
 * <Collapse open={expanded} className="mt-0.5">
 *   <ResultCard ... />
 * </Collapse>
 * ```
 */
export function Collapse({ open, children, className = "" }: CollapseProps) {
  /** 内容是否已挂载（首次展开置 true 后不再回落，支撑收起动画与状态保留） */
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);
  return (
    <div className={`collapse-box ${open ? "open" : ""} ${className}`}>
      <div>{mounted && children}</div>
    </div>
  );
}

/** 右键菜单定位计算结果 */
export interface ContextMenuPos {
  /** 菜单左上角 X 坐标（px，相对视口） */
  left: number;
  /** 菜单左上角 Y 坐标（px，相对视口） */
  top: number;
  /** 是否向上翻转展开（用于切换对称的入场过渡动画） */
  openUp: boolean;
}

/**
 * 计算右键菜单在视口内的安全定位坐标：默认从点击点向右下方展开，
 * 当下方或右侧空间不足时自动向反方向翻转；双侧都放不下时夹紧在视口边缘留白内。
 *
 * @param anchorX 右键触发点的视口 X 坐标（e.clientX）
 * @param anchorY 右键触发点的视口 Y 坐标（e.clientY）
 * @param menuWidth 菜单实测宽度（建议使用 offsetWidth，不受缩放动画干扰）
 * @param menuHeight 菜单实测高度（建议使用 offsetHeight，不受缩放动画干扰）
 * @param viewportWidth 当前视口宽度（window.innerWidth）
 * @param viewportHeight 当前视口高度（window.innerHeight）
 * @param margin 菜单与视口四边的最小留白距离（px，默认 8）
 * @returns 不会超出视口边界的菜单左上角坐标与垂直展开方向
 * @throws 无
 *
 * @example
 * ```ts
 * const pos = computeContextMenuPos(e.clientX, e.clientY, 160, 220, window.innerWidth, window.innerHeight);
 * // 若点击点靠近窗口底部，pos.openUp === true 且 pos.top + 220 <= window.innerHeight - 8
 * ```
 */
export function computeContextMenuPos(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): ContextMenuPos {
  let top: number;
  let openUp: boolean;
  if (anchorY + menuHeight <= viewportHeight - margin) {
    top = Math.max(margin, anchorY);
    openUp = false;
  } else if (anchorY - menuHeight >= margin) {
    top = Math.min(anchorY - menuHeight, viewportHeight - menuHeight - margin);
    openUp = true;
  } else {
    top = Math.max(margin, viewportHeight - menuHeight - margin);
    openUp = top + menuHeight / 2 < anchorY;
  }

  let left: number;
  if (anchorX + menuWidth <= viewportWidth - margin) {
    left = Math.max(margin, anchorX);
  } else if (anchorX - menuWidth >= margin) {
    left = Math.min(anchorX - menuWidth, viewportWidth - menuWidth - margin);
  } else {
    left = Math.max(margin, viewportWidth - menuWidth - margin);
  }

  return { left, top, openUp };
}

/** 右键菜单容器属性 */
interface ContextMenuProps {
  /** 右键触发点 X 坐标（e.clientX） */
  x: number;
  /** 右键触发点 Y 坐标（e.clientY） */
  y: number;
  /** 关闭回调（点击遮罩、再次右键遮罩或按 Escape 时触发） */
  onClose: () => void;
  /** 菜单项内容 */
  children: ReactNode;
  /** 额外样式类名（可选，默认已含 card / 最小宽度 / 阴影 / 视口限高） */
  className?: string;
}

/**
 * 视口自适应右键菜单容器：Portal 到 body，自动避开窗口底边与右边裁切。
 *
 * 定位机制：首次渲染隐藏测量真实布局尺寸（offsetWidth/offsetHeight，不受动画 scale 干扰），
 * 在浏览器首帧绘制前通过 useLayoutEffect 同步计算出不溢出的坐标并决定向上/向下入场动画；
 * 极端矮窗口下通过 max-h + overflow-y-auto 兜底可滚动访问全部菜单项。
 *
 * @param props 菜单坐标、关闭回调与子项内容
 * @returns 挂载到 document.body 的右键菜单 Portal
 * @throws 无
 *
 * @example
 * ```tsx
 * {ctx && (
 *   <ContextMenu x={ctx.x} y={ctx.y} onClose={() => setCtx(null)}>
 *     <MenuItem label="编辑" onClick={handleEdit} />
 *   </ContextMenu>
 * )}
 * ```
 */
export function ContextMenu({ x, y, onClose, children, className = "" }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [pos, setPos] = useState<ContextMenuPos | null>(null);

  /** 按当前菜单实测尺寸与视口尺寸重新计算坐标 */
  const reposition = useCallback(() => {
    const el = menuRef.current;
    if (!el) return;
    const next = computeContextMenuPos(
      x,
      y,
      el.offsetWidth,
      el.offsetHeight,
      window.innerWidth,
      window.innerHeight,
    );
    setPos((prev) =>
      prev && prev.left === next.left && prev.top === next.top && prev.openUp === next.openUp
        ? prev
        : next,
    );
  }, [x, y]);

  /* 绘制前同步测量并落位，避免先画在视口外再跳回的闪烁 */
  useLayoutEffect(() => {
    reposition();
  }, [reposition]);

  /* 窗口缩放时重新收拢进视口；按 Escape 关闭菜单（过滤输入法组合态） */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
        onCloseRef.current();
      }
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [reposition]);

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        className={`card fixed z-50 max-h-[calc(100vh-16px)] min-w-[150px] overflow-y-auto py-1 shadow-xl ${
          pos ? (pos.openUp ? "anim-pop-up" : "anim-pop-in") : ""
        } ${className}`}
        style={{
          left: pos ? pos.left : x,
          top: pos ? pos.top : y,
          visibility: pos ? "visible" : "hidden",
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

/** 下拉菜单容器（带点击外部关闭） */
export function Dropdown({
  trigger,
  children,
  align = "left",
  panelClassName = "min-w-[96px]",
}: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  /** 面板附加类名（默认 min-w-[96px]：面板基本贴住菜单内容，只保留菜单项自身内边距；需要更宽的面板传 w-xxx 覆盖） */
  panelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      {trigger(open, () => setOpen((v) => !v))}
      {open && (
        <div
          className={`card anim-pop-in absolute top-full z-40 mt-1 overflow-hidden py-1 shadow-xl ${panelClassName} ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** 下拉菜单项 */
export function MenuItem({
  icon,
  label,
  danger,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-hover ${
        danger ? "text-err" : "text-ink"
      }`}
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
}

/** 悬浮提示属性 */
interface TooltipProps {
  /** 提示内容（较长时自动换行） */
  content: string;
  /** 触发元素（悬浮在其上时显示气泡） */
  children: ReactNode;
  /** 弹出方位：bottom 在触发元素下方 / top 在上方；默认 bottom */
  side?: "bottom" | "top";
  /** 水平对齐：start 左对齐 / end 右对齐（触发元素靠右缘时防气泡溢出窗口）；默认 start */
  align?: "start" | "end";
  /** 置 true 时禁用悬浮提示（如点击已弹出内容相同的面板时避免重复展示）；默认 false */
  disabled?: boolean;
}

/**
 * 悬浮提示气泡：替代原生 title 属性的自定义提示。
 *
 * 背景：macOS 的 WKWebView（Tauri）不渲染原生 title tooltip（WebKit 已知限制，
 * WebView2 正常），导致 title 写的信息全平台表现不一致，故用本组件统一实现。
 *
 * 实现：气泡通过 Portal 渲染到 body 并用 fixed 定位——Allotment 分栏容器有
 * overflow-hidden，absolute 气泡溢出栏宽会被裁剪（弹窗/右键菜单 Portal 的同一原因）。
 * 显示时按触发元素位置计算坐标，再用气泡自身 offsetWidth/offsetHeight（布局尺寸，
 * 不受入场 scale 动画影响）做视口边缘收拢，保证长文本不被窗口边缘截断。
 *
 * 交互：悬浮约 250ms 后显示（快速滑过不闪现），移开后约 120ms 隐藏（缓冲气泡
 * 与触发元素之间的间隙）；页面滚动/窗口缩放时气泡跟随触发元素重新定位
 * （fixed 定位不随文档滚动），触发元素滚出视口则隐藏；
 * 气泡为纯展示（pointer-events-none），不阻挡下方点击。
 *
 * 使用示例：
 * ```tsx
 * <Tooltip content="推送：导出当前配置并 commit + push">
 *   <button><Upload size={13} /></button>
 * </Tooltip>
 * ```
 */
export function Tooltip({
  content,
  children,
  side = "bottom",
  align = "start",
  disabled = false,
}: TooltipProps) {
  const [show, setShow] = useState(false);
  /** 气泡 fixed 定位坐标（显示后由布局 effect 按气泡实际尺寸精修） */
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  /** 延迟显示定时器 */
  const showTimer = useRef<number | undefined>(undefined);
  /** 延迟隐藏定时器 */
  const hideTimer = useRef<number | undefined>(undefined);
  /** 触发元素包装层（测量锚点） */
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  /** 气泡元素（测量实际宽高用） */
  const bubbleRef = useRef<HTMLSpanElement | null>(null);

  /** 清理两个定时器 */
  const clearTimers = () => {
    window.clearTimeout(showTimer.current);
    window.clearTimeout(hideTimer.current);
  };

  /* 卸载时清理定时器，防止对已卸载组件 setState */
  useEffect(() => clearTimers, []);

  /**
   * 依据触发元素与气泡实际尺寸计算气泡坐标，并收拢进视口边缘。
   * 气泡未挂载时（显示前）宽高按最大宽度估算，挂载后的布局 effect 会精修。
   */
  const placeBubble = (): { top: number; left: number } | null => {
    const el = wrapRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const w = bubbleRef.current?.offsetWidth ?? 320;
    const h = bubbleRef.current?.offsetHeight ?? 40;
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    const top = side === "bottom" ? r.bottom + 5 : r.top - h - 5;
    return { top, left };
  };

  /* 显示后按气泡实际尺寸精修位置（挂载前布局 effect 先于绘制执行，无跳位） */
  useLayoutEffect(() => {
    if (!show) return;
    const p = placeBubble();
    if (p && (p.top !== pos?.top || p.left !== pos?.left)) setPos(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, side, align]);

  /* 气泡显示期间页面滚动/窗口缩放时跟随触发元素重新定位（fixed 定位不随文档滚动）；
     触发元素滚出视口则隐藏，避免气泡悬空指向不可见内容 */
  useEffect(() => {
    if (!show) return;
    const reposition = () => {
      const el = wrapRef.current;
      if (!el) return setShow(false);
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
        setShow(false);
        return;
      }
      setPos(placeBubble());
    };
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, side, align]);

  /** 悬浮进入：清除待执行的隐藏后延迟显示（先按估算坐标放置，挂载后精修） */
  const handleEnter = () => {
    clearTimers();
    showTimer.current = window.setTimeout(() => {
      setPos(placeBubble());
      setShow(true);
    }, 250);
  };

  /** 悬浮离开：延迟隐藏（给滑过间隙留缓冲） */
  const handleLeave = () => {
    clearTimers();
    hideTimer.current = window.setTimeout(() => setShow(false), 120);
  };

  return (
    <span className="relative inline-flex" ref={wrapRef} onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      {children}
      {show && !disabled && pos &&
        createPortal(
          <span
            role="tooltip"
            ref={bubbleRef}
            style={{ position: "fixed", top: pos.top, left: pos.left, zIndex: 45 }}
            className={`${
              side === "top" ? "anim-pop-up" : "anim-pop-in"
            } pointer-events-none w-max max-w-[320px] whitespace-pre-wrap rounded-md border border-line bg-panel px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink shadow-lg`}
          >
            {content}
          </span>,
          document.body,
        )}
    </span>
  );
}

/** 抽屉属性 */
interface DrawerProps {
  /** 是否打开（受控；同一实例关闭再打开可保留内部搜索词 / 页码等状态） */
  open: boolean;
  /** 头部标题（面板顶栏，左侧显示） */
  title: React.ReactNode;
  /** 关闭回调（Esc / 点击遮罩 / 点头部 × 触发；先播退出动画再回调卸载） */
  onClose: () => void;
  children: React.ReactNode;
  /** 底部按钮区（保存 / 取消等操作行；不传则无底栏） */
  footer?: React.ReactNode;
  /** 面板宽度 px（默认 460；超窄窗口按 94vw 收敛） */
  width?: number;
  /**
   * 固定高度 px（可选）：传入后面板高度恒定（如环境管理的左右栏布局需要确定高度）；
   * 不传时高度随内容自适应，超过 92vh 由 max-h 收敛、内容区内部滚动。
   */
  height?: number;
  /**
   * 层级：1 = 第一层抽屉（z-30）；2 = 第二层（z-[34]，叠在第一层之上）。
   * 两层都低于 Modal 的 z-50：抽屉内再弹的删除确认 / 冲突选择等弹窗（Modal）
   * 能正常盖住抽屉；双层抽屉叠开时第二层遮罩自然盖住第一层。
   */
  layer?: 1 | 2;
  /**
   * 内容区是否内部滚动（默认 true = body 区域 overflow-y-auto）。
   * 嵌套自管理滚动布局（列表滚动 + 底部分页条常驻）的调用方传 false，
   * 由 children 自行 flex 布局与滚动。
   */
  bodyScroll?: boolean;
  /** 是否允许 Esc 关闭（默认 true；双重抽屉时外层应传 false，Esc 只关最上层） */
  escClose?: boolean;
}

/**
 * 顶部居中抽屉（面板水平居中贴顶，自顶向下滑入、向上退场对称，
 * Esc / 点击遮罩 / 头部 × 关闭）。
 *
 * 关闭先播 150ms 退出动画再回调卸载（与 Modal 同款 requestClose 节流）；
 * 水平居中由入场/退场 keyframes 内的 translateX(-50%) 承担（避免与位移类冲突）。
 * 支持双层叠开（layer 1 / 2），外层抽屉在第二层打开期间应传 escClose={false}。
 *
 * @example
 * <Drawer open={open} title="选择项目" onClose={close} footer={<button>保存</button>}>
 *   ...列表内容...
 * </Drawer>
 */
export function Drawer({
  open,
  title,
  onClose,
  children,
  footer,
  width = 460,
  height,
  layer = 1,
  bodyScroll = true,
  escClose = true,
}: DrawerProps) {
  /** 退出动画播放中标记（动画结束后才真正回调 onClose 卸载） */
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);

  /** 请求关闭：先播 150ms 退出动画，再交给父组件卸载 */
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(() => {
      closingRef.current = false;
      setClosing(false);
      onClose();
    }, 150);
  }, [onClose]);

  /* open 状态复位时重置内部状态 */
  useEffect(() => {
    if (!open) {
      closingRef.current = false;
      setClosing(false);
    }
  }, [open]);

  /* Esc 关闭（escClose=false 时跳过；双层抽屉场景由最上层消费 Esc） */
  useEffect(() => {
    if (!open || !escClose) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) {
        requestClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, escClose, requestClose]);

  if (!open) return null;
  const z = layer === 1 ? "z-30" : "z-[34]";
  return createPortal(
    <>
      {/* 遮罩：点击关闭 */}
      <div
        className={`fixed inset-0 bg-black/40 backdrop-blur-[2px] ${z} ${
          closing ? "anim-fade-out" : "anim-fade-in"
        }`}
        onClick={requestClose}
      />
      {/* 面板：顶部居中下滑，关闭时向上退场；overflow-hidden 让内容裁切随底部圆角 */}
      <aside
        className={`fixed left-1/2 top-0 flex max-h-[92vh] w-full flex-col overflow-hidden rounded-b-xl border-x border-b border-line bg-panel shadow-2xl ${z} ${
          closing ? "anim-top-drawer-out" : "anim-top-drawer-in"
        }`}
        style={{
          maxWidth: `min(${width}px, 94vw)`,
          ...(height ? { height } : {}),
        }}
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pl-4 pr-2.5">
          <div className="min-w-0 truncate text-[14px] font-semibold">{title}</div>
          <button
            className="rounded p-1.5 text-inksoft hover:bg-hover hover:text-ink"
            onClick={requestClose}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>
        {/* selectable：正文说明文字允许拖选复制；bodyScroll=false 时由内容自管滚动 */}
        <div
          className={`min-h-0 flex-1 px-4 py-3 ${
            bodyScroll ? "selectable overflow-y-auto" : "selectable flex flex-col"
          }`}
        >
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2.5">
            {footer}
          </div>
        )}
      </aside>
    </>,
    document.body,
  );
}

/** 可搜索下拉选择器的选项 */
export interface SearchSelectOption {
  /** 选项值（选中后回调给 onSelect） */
  value: string;
  /** 选项显示文本（同时参与关键字过滤） */
  label: string;
}

/** 可搜索下拉选择器属性 */
interface SearchSelectProps {
  /** 未选中时触发按钮上显示的占位文本 */
  placeholder: string;
  /** 选项列表（为空时触发按钮禁用） */
  options: SearchSelectOption[];
  /** 选中某个选项后的回调（value 为选项值） */
  onSelect: (value: string) => void;
  /** 触发按钮固定宽度（px）；未传且无 className 时默认 220，传 className 时随容器自适应 */
  width?: number;
  /** 面板对齐方向：靠窗口/栏右缘的触发器传 right，防止面板溢出；默认 left */
  align?: "left" | "right";
  /** 面板首选弹出方向：bottom 向下（默认）/ top 向上（适合底部工具栏） */
  side?: "bottom" | "top";
  /** 外层容器附加类名（如弹性伸缩 min-w-0 flex-1） */
  className?: string;
  /** 触发按钮附加类名（如 h-8 对齐底部栏按钮高度） */
  buttonClassName?: string;
}

/** 可搜索下拉面板在视口内的安全定位参数 */
export interface SearchSelectPos {
  /** 面板左上角 X 坐标（px，相对视口） */
  left: number;
  /** 面板宽度（px） */
  width: number;
  /** 向下展开时的顶部坐标（px，与 bottom 互斥） */
  top?: number;
  /** 向上展开时距视口底部的距离（px，与 top 互斥） */
  bottom?: number;
  /** 是否向上展开（用于切换对称入场动画） */
  openUp: boolean;
  /** 选项列表区域最大高度（px，避免面板溢出视口） */
  listMaxHeight: number;
}

/**
 * 计算可搜索下拉面板在视口内的安全定位：优先沿 side 指定方向弹出，
 * 空间不足时自动翻转，并在视口左右边距内夹紧防裁切。
 *
 * @param rect 触发按钮的视口边界矩形
 * @param viewportWidth 当前视口宽度（px）
 * @param viewportHeight 当前视口高度（px）
 * @param side 首选弹出方向（bottom / top）
 * @param align 水平对齐方式（left / right）
 * @param minWidth 面板最小宽度（px，默认 220）
 * @returns 可直接用于 fixed Portal 的定位与限高参数
 * @throws 无
 *
 * @example
 * ```ts
 * const pos = computeSearchSelectPos(btn.getBoundingClientRect(), window.innerWidth, window.innerHeight, "top", "left");
 * ```
 */
export function computeSearchSelectPos(
  rect: Pick<DOMRect, "left" | "right" | "top" | "bottom" | "width">,
  viewportWidth: number,
  viewportHeight: number,
  side: "bottom" | "top",
  align: "left" | "right",
  minWidth = 220,
): SearchSelectPos {
  const margin = 8;
  const gap = 4;
  const searchHeaderH = 40;
  const panelWidth = Math.min(Math.max(rect.width, minWidth), Math.max(160, viewportWidth - margin * 2));
  const rawLeft = align === "right" ? rect.right - panelWidth : rect.left;
  const left = Math.max(margin, Math.min(rawLeft, viewportWidth - panelWidth - margin));

  const spaceBelow = viewportHeight - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  const preferUp = side === "top";
  const openUp = preferUp
    ? spaceAbove >= 140 || spaceAbove >= spaceBelow
    : spaceBelow < 140 && spaceAbove > spaceBelow;

  const avail = openUp ? spaceAbove : spaceBelow;
  const listMaxHeight = Math.max(88, Math.min(220, avail - searchHeaderH));

  return openUp
    ? { left, width: panelWidth, bottom: viewportHeight - rect.top + gap, openUp: true, listMaxHeight }
    : { left, width: panelWidth, top: rect.bottom + gap, openUp: false, listMaxHeight };
}

/** 可搜索下拉的 Portal 浮层内容（搜索输入框 + 滚动选项列表） */
function SearchSelectPanel({
  panelRef,
  pos,
  kw,
  onKwChange,
  filtered,
  onSelect,
  onClose,
}: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  pos: SearchSelectPos;
  kw: string;
  onKwChange: (v: string) => void;
  filtered: SearchSelectOption[];
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  return createPortal(
    <div
      ref={panelRef}
      className={`card fixed z-[60] overflow-hidden shadow-xl ${
        pos.openUp ? "anim-pop-up" : "anim-pop-in"
      }`}
      style={{
        left: pos.left,
        width: pos.width,
        ...(pos.top !== undefined ? { top: pos.top } : {}),
        ...(pos.bottom !== undefined ? { bottom: pos.bottom } : {}),
      }}
    >
      {/* 搜索框：打开即聚焦，直接输入即可过滤 */}
      <div className="relative border-b border-line p-1.5">
        <Search
          size={12}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-inksoft"
        />
        <input
          className="field h-6 !py-0 pl-7 text-[12px]"
          autoFocus
          placeholder="输入关键字过滤…"
          value={kw}
          onChange={(e) => onKwChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !isImeComposing(e)) {
              e.preventDefault();
              onClose();
            }
          }}
        />
      </div>
      {/* 选项列表 */}
      <div className="overflow-y-auto py-1" style={{ maxHeight: pos.listMaxHeight }}>
        {filtered.length === 0 ? (
          <div className="px-3 py-2 text-[12px] text-inksoft">无匹配的选项</div>
        ) : (
          filtered.map((o) => (
            <button
              key={o.value}
              type="button"
              className="flex w-full items-center gap-2 truncate px-3 py-1.5 text-left font-mono text-[12px] text-ink hover:bg-hover"
              title={o.label}
              onClick={() => {
                onSelect(o.value);
                onClose();
              }}
            >
              {o.label}
            </button>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * 可搜索下拉选择器：替代原生 <select> 的项目风格下拉，支持关键字过滤与 Portal 定位。
 *
 * 交互：点击触发按钮通过 Portal 展开浮层（免疫父级 overflow-hidden 裁切），支持
 * 向上/向下弹出与空间不足自动翻转；顶部搜索框自动聚焦，输入即时过滤选项
 * （匹配 label/value，不区分大小写），点击选项回调并关闭；Esc / 点击外部关闭并清空过滤词。
 *
 * @param props 见 {@link SearchSelectProps}
 * @returns 可搜索下拉选择器组件
 * @throws 无
 *
 * @example
 * ```tsx
 * <SearchSelect
 *   placeholder="选择 Case…"
 *   side="top"
 *   className="min-w-0 flex-1 max-w-[200px]"
 *   buttonClassName="h-8"
 *   options={[{ value: "a", label: "case-a" }]}
 *   onSelect={(v) => applyCase(v)}
 * />
 * ```
 */
export function SearchSelect({
  placeholder,
  options,
  onSelect,
  width,
  align = "left",
  side = "bottom",
  className = "",
  buttonClassName = "",
}: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  /** 过滤关键字 */
  const [kw, setKw] = useState("");
  /** Portal 面板定位坐标 */
  const [pos, setPos] = useState<SearchSelectPos | null>(null);
  const triggerWrapRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  /** 关闭面板并清空过滤词（下次打开是完整列表） */
  const close = useCallback(() => {
    setOpen(false);
    setKw("");
  }, []);

  /** 按触发器当前坐标重算浮层位置 */
  const reposition = useCallback(() => {
    const el = triggerWrapRef.current;
    if (!el) return;
    setPos(
      computeSearchSelectPos(
        el.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
        side,
        align,
        Math.max(width ?? 220, 220),
      ),
    );
  }, [side, align, width]);

  /* 展开前同步定位，避免首帧闪烁 */
  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition]);

  /* 展开期间监听外部点击、窗口缩放与外部滚动（忽略面板自身内部滚动） */
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerWrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      close();
    };
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      reposition();
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, close, reposition]);

  /** 按关键字过滤选项（匹配显示文本或值，不区分大小写） */
  const filtered = useMemo(() => {
    const k = kw.trim().toLowerCase();
    if (!k) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(k) || o.value.toLowerCase().includes(k),
    );
  }, [options, kw]);

  /** 未传 className 且未显式指定 width 时保持原 220px 默认宽度；传了 className 时交由容器弹性布局 */
  const resolvedWidth = width !== undefined ? width : className ? undefined : 220;

  return (
    <div className={`relative ${className}`} ref={triggerWrapRef}>
      {/* 触发按钮：复用 .field 外观（与原 <select> 视觉一致）+ 旋转箭头 */}
      <button
        type="button"
        className={`field flex h-7 w-full items-center justify-between gap-1.5 !py-0 text-left text-[12px] disabled:cursor-default disabled:opacity-60 ${buttonClassName}`}
        style={resolvedWidth !== undefined ? { width: resolvedWidth } : undefined}
        disabled={options.length === 0}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="truncate text-inksoft">{placeholder}</span>
        <ChevronDown
          size={12}
          className={`shrink-0 text-inksoft transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && pos && (
        <SearchSelectPanel
          panelRef={panelRef}
          pos={pos}
          kw={kw}
          onKwChange={setKw}
          filtered={filtered}
          onSelect={onSelect}
          onClose={close}
        />
      )}
    </div>
  );
}

/**
 * 按区间高亮文本片段：命中区间加主色淡底与粗体，其余原样显示（用于搜索与动态补全）。
 *
 * @param props.text 原始文本
 * @param props.ranges 升序无重叠的命中区间列表
 * @returns 带高亮片段的 React 节点
 * @throws 无
 *
 * @example
 * ```tsx
 * <HighlightedText text="X-API-Key" ranges={[{ start: 0, end: 1 }, { start: 2, end: 5 }]} />
 * ```
 */
export function HighlightedText({ text, ranges }: { text: string; ranges: TextRange[] }) {
  if (ranges.length === 0 || !text) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) parts.push(text.slice(cursor, r.start));
    parts.push(
      <span
        key={r.start}
        className="rounded-[3px] bg-primary/25 font-semibold text-primarystrong dark:bg-primary/30 dark:text-primary"
      >
        {text.slice(r.start, r.end)}
      </span>,
    );
    cursor = r.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** 自动增高文本框的高度上限（px，约 12 行；超出后内部滚动） */
const GROW_TEXTAREA_MAX = 240;

/** 自动增高文本框的默认起步行数（空内容 / 短内容时的最小高度） */
const GROW_TEXTAREA_DEFAULT_MIN_ROWS = 3;

/** 自动增高文本框的属性 */
export interface GrowTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** 最小行数（普通模式默认 3；singleLine 模式默认 1） */
  minRows?: number;
  /**
   * 是否启用单行可拖动模式（默认 false）。
   * 开启后默认保持单行高度且禁止输入/粘贴换行符，但仍保留右下角 resize-y 手柄允许用户随时手动拖动高度。
   */
  singleLine?: boolean;
  /** 可选外部 textarea DOM 引用（用于锚定悬浮补全菜单与设置光标位置，不影响既有调用方） */
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

/**
 * 计算文本框按指定行数展示时的最小像素高度（含内边距与边框）。
 *
 * @param el 目标 textarea DOM 元素
 * @param rows 目标行数
 * @returns 最小像素高度（px）；无法解析行高时返回 0
 * @throws 无
 *
 * @example
 * ```ts
 * const minH = measureTextareaMinHeight(textareaEl, 1);
 * ```
 */
function measureTextareaMinHeight(el: HTMLTextAreaElement, rows: number): number {
  const border = el.offsetHeight - el.clientHeight;
  const cs = getComputedStyle(el);
  const line = parseFloat(cs.lineHeight);
  return Number.isFinite(line)
    ? Math.ceil(line * rows + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + border)
    : 0;
}

/**
 * 可调高度的文本框：支持自动增高（多行/长文本）与单行可拖动（singleLine）两种模式。
 *
 * 行为：
 * - 配合 `.field` 类使用，外观与原生输入框一致；
 * - 普通模式：默认 3 行起步（`minRows` 可调），内容变化时自动增高（上限 240px），且保留用户手动拖出的高度；
 * - `singleLine` 模式：默认 1 行起步、不自动撑高（切换明文/打码或同行对齐不跳变）、拦截回车与粘贴换行，
 *   但仍保留右下角 `resize-y` 拖拽手柄，允许用户随时拖高查看/编辑长内容；
 * - 无空格长内容（如 JWT 令牌）按需强制折行，拖高即可看全。
 *
 * @param props 见 {@link GrowTextareaProps}
 * @returns 支持垂直拖动高度的 textarea 元素
 * @throws 无
 *
 * @example
 * ```tsx
 * // 单行起步、防换行、但允许用户拖动高度：
 * <GrowTextarea
 *   singleLine
 *   className="field font-mono"
 *   placeholder="npx / uvx / node …"
 *   value={command}
 *   onChange={(e) => patch({ command: e.target.value })}
 * />
 * ```
 */
export function GrowTextarea({
  minRows,
  singleLine = false,
  textareaRef,
  onKeyDown,
  onChange,
  ...props
}: GrowTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** 同步内部 ref 与外部可选 textareaRef，保持组件内外均可访问 DOM 元素 */
  const bindRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      ref.current = el;
      if (textareaRef) textareaRef.current = el;
    },
    [textareaRef],
  );
  const autoHeightRef = useRef<number | null>(null);
  const userHeightRef = useRef<number | null>(null);
  const effectiveMinRows = minRows ?? (singleLine ? 1 : GROW_TEXTAREA_DEFAULT_MIN_ROWS);

  // 单行模式：仅初始化单行高度与最小高度限制，不随输入覆盖用户手动拖出的高度
  useLayoutEffect(() => {
    if (!singleLine) return;
    const el = ref.current;
    if (!el) return;
    const minH = measureTextareaMinHeight(el, effectiveMinRows);
    if (minH > 0) {
      el.style.minHeight = `${minH}px`;
      if (!el.style.height) el.style.height = `${minH}px`;
    }
  }, [singleLine, effectiveMinRows]);

  // 自动增高模式：测量内容高度并兼顾用户手动拖出的高度（拖高后继续输入不再弹回）
  useLayoutEffect(() => {
    if (singleLine) return;
    const el = ref.current;
    if (!el) return;
    if (autoHeightRef.current !== null && Math.abs(el.offsetHeight - autoHeightRef.current) > 2) {
      userHeightRef.current = el.offsetHeight;
    }
    el.style.height = "auto";
    const border = el.offsetHeight - el.clientHeight;
    const minH = measureTextareaMinHeight(el, effectiveMinRows);
    if (minH > 0) el.style.minHeight = `${minH}px`;
    const autoH = Math.max(Math.min(el.scrollHeight + border, GROW_TEXTAREA_MAX), minH);
    const finalH = Math.max(autoH, userHeightRef.current ?? 0);
    el.style.height = `${finalH}px`;
    autoHeightRef.current = finalH;
  }, [singleLine, props.value, effectiveMinRows]);

  /** 单行模式下拦截非 IME 的回车换行，并照常透传给外部按键处理（如表单提交 / 补全确认） */
  const handleKeyDown: KeyboardEventHandler<HTMLTextAreaElement> = (e) => {
    if (singleLine && e.key === "Enter" && !isImeComposing(e)) {
      e.preventDefault();
    }
    onKeyDown?.(e);
  };

  /** 单行模式下清理粘贴带入的换行符，确保单行配置值不含 \r\n */
  const handleChange: ChangeEventHandler<HTMLTextAreaElement> = (e) => {
    if (singleLine && /[\r\n]/.test(e.target.value)) {
      e.target.value = e.target.value.replace(/[\r\n]+/g, "");
    }
    onChange?.(e);
  };

  return (
    <textarea
      {...props}
      ref={bindRef}
      rows={1}
      onKeyDown={handleKeyDown}
      onChange={handleChange}
      className={`${props.className ?? ""} block resize-y leading-[1.5] [overflow-wrap:anywhere]`}
      style={{ overflowY: "auto", ...props.style }}
    />
  );
}
