/**
 * 动态模糊补全文本框（装饰器模式包装 GrowTextarea）：
 *
 * - 完整保留 GrowTextarea 的自动增高、singleLine 禁换行及垂直拖动调高能力；
 * - 下拉面板通过 Portal 挂载到 document.body（fixed z-[60]），避开弹窗 overflow-y-auto 裁切；
 * - 支持视口底部空间不足自动向上翻转、弹窗滚动/输入框高度变化实时跟随重定位；
 * - 支持聚焦展示、模糊匹配片段高亮、↑↓ 导航、Enter 确认填入（保持焦点并将光标停在末尾继续修改）、
 *   Esc 仅关闭下拉（不误关父弹窗）、IME 组合态过滤。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  matchAutocompleteCandidates,
  type AutocompleteCandidate,
  type AutocompleteMatch,
} from "../lib/autocomplete";
import { GrowTextarea, HighlightedText, isImeComposing, type GrowTextareaProps } from "./ui";

/** 下拉面板最大列表高度（px） */
const DROPDOWN_MAX_HEIGHT = 220;
/** 下拉面板与输入框之间的垂直间距（px） */
const DROPDOWN_GAP = 4;
/** 下拉面板与视口四边的最小留白（px） */
const VIEWPORT_MARGIN = 8;
/** 底部提示条估算高度（px），用于在计算列表 max-height 时预留空间 */
const FOOTER_HEIGHT = 28;

/** Portal 下拉面板定位结果 */
interface DropdownPos {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  openUp: boolean;
  listMaxHeight: number;
}

/** 动态补全文本框属性 */
export interface AutocompleteTextareaProps
  extends Omit<GrowTextareaProps, "value" | "onChange" | "textareaRef"> {
  /** 受控文本值 */
  value: string;
  /** 文本更新回调（手动输入与选中补全项均统一经由此回调写回） */
  onValueChange: (value: string) => void;
  /** 补全候选列表（空数组时静默退化为普通 GrowTextarea） */
  candidates: AutocompleteCandidate[];
  /** 下拉面板最小宽度（px，默认 240；避免较窄输入列截断标签） */
  minDropdownWidth?: number;
}

/**
 * 根据输入框视口位置计算下拉面板坐标与展开方向（底部不足时自动向上翻转）。
 *
 * @param anchor 输入框的 getBoundingClientRect()
 * @param viewportW 当前视口宽度
 * @param viewportH 当前视口高度
 * @param minWidth 下拉面板最小宽度
 * @returns 安全落位在视口内的面板坐标与列表最大高度
 * @throws 无
 *
 * @example
 * const pos = computeDropdownPos(el.getBoundingClientRect(), window.innerWidth, window.innerHeight, 240);
 */
function computeDropdownPos(
  anchor: DOMRect,
  viewportW: number,
  viewportH: number,
  minWidth: number,
): DropdownPos {
  const width = Math.min(Math.max(anchor.width, minWidth), Math.max(120, viewportW - VIEWPORT_MARGIN * 2));
  const left = Math.max(VIEWPORT_MARGIN, Math.min(anchor.left, viewportW - width - VIEWPORT_MARGIN));
  const spaceBelow = viewportH - anchor.bottom - DROPDOWN_GAP - VIEWPORT_MARGIN;
  const spaceAbove = anchor.top - DROPDOWN_GAP - VIEWPORT_MARGIN;
  const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
  const avail = openUp ? spaceAbove : spaceBelow;
  const listMaxHeight = Math.max(84, Math.min(DROPDOWN_MAX_HEIGHT, avail - FOOTER_HEIGHT));

  return openUp
    ? { left, width, bottom: viewportH - anchor.top + DROPDOWN_GAP, openUp, listMaxHeight }
    : { left, width, top: anchor.bottom + DROPDOWN_GAP, openUp, listMaxHeight };
}

/** 检查锚点元素是否已滚出视口或其最近纵向滚动容器的可视范围 */
function isAnchorOutOfView(el: HTMLElement, rect: DOMRect): boolean {
  if (rect.bottom < 0 || rect.top > window.innerHeight) return true;
  let parent = el.parentElement;
  while (parent && parent !== document.body) {
    const oy = getComputedStyle(parent).overflowY;
    if (oy === "auto" || oy === "scroll") {
      const pr = parent.getBoundingClientRect();
      if (rect.bottom <= pr.top || rect.top >= pr.bottom) return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

/**
 * 跟随输入框坐标与尺寸的定位 Hook：在滚动、窗口缩放或文本框增高/拖高时实时更新浮层坐标；
 * 当输入框滚出可视容器时主动关闭下拉。
 */
function useDropdownPosition(
  visible: boolean,
  anchorRef: RefObject<HTMLTextAreaElement | null>,
  listRef: RefObject<HTMLDivElement | null>,
  minWidth: number,
  syncDep: string,
  onOutOfView: () => void,
): DropdownPos | null {
  const [pos, setPos] = useState<DropdownPos | null>(null);

  const reposition = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (isAnchorOutOfView(el, rect)) {
      onOutOfView();
      return;
    }
    setPos(computeDropdownPos(rect, window.innerWidth, window.innerHeight, minWidth));
  }, [anchorRef, minWidth, onOutOfView]);

  useLayoutEffect(() => {
    if (visible) reposition();
  }, [visible, syncDep, reposition]);

  useEffect(() => {
    if (!visible) return;
    const onScroll = (e: Event) => {
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) return;
      reposition();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", reposition);
    const el = anchorRef.current;
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(reposition) : null;
    if (el && ro) ro.observe(el);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", reposition);
      ro?.disconnect();
    };
  }, [visible, anchorRef, listRef, reposition]);

  return pos;
}

/** 单条补全选项行：原文命中片段高亮 + 右侧精简分类/来源徽标 */
function SuggestionRow({
  match,
  active,
  onHover,
  onPick,
}: {
  match: AutocompleteMatch;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const { candidate, ranges } = match;
  return (
    <button
      type="button"
      data-ac-item
      className={`flex w-full items-start gap-2 px-2.5 py-1.5 text-left transition-colors ${
        active ? "bg-primarysoft text-ink" : "text-inksoft hover:bg-hover hover:text-ink"
      }`}
      onMouseEnter={onHover}
      // mousedown 先于 textarea blur：preventDefault 保持输入焦点，保证选中动作稳定触发
      onMouseDown={(e) => {
        e.preventDefault();
        onPick();
      }}
    >
      <span className="min-w-0 flex-1 break-all font-mono text-[12px] leading-[1.45] text-ink">
        <HighlightedText text={candidate.value} ranges={ranges} />
      </span>
      <span className="mt-0.5 flex shrink-0 items-center gap-1">
        {candidate.kind === "prefix" && (
          <span className="rounded bg-primarysoft px-1.5 py-0.5 text-[10px] font-medium leading-none text-primarystrong dark:text-primary">
            公共前缀
          </span>
        )}
        {!candidate.inCurrentProject && (
          <span className="rounded border border-line/70 bg-panel2 px-1.5 py-0.5 text-[10px] leading-none text-inksoft">
            其他项目
          </span>
        )}
      </span>
    </button>
  );
}

/** 挂载到 body 的补全下拉面板（z-[60]，高于 Modal 的 z-50） */
function SuggestionPortal({
  pos,
  matches,
  activeIdx,
  listRef,
  onHover,
  onPick,
}: {
  pos: DropdownPos;
  matches: AutocompleteMatch[];
  activeIdx: number;
  listRef: RefObject<HTMLDivElement | null>;
  onHover: (idx: number) => void;
  onPick: (value: string) => void;
}) {
  return createPortal(
    <div
      role="listbox"
      data-autocomplete-panel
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
      <div ref={listRef} className="overflow-y-auto py-1" style={{ maxHeight: pos.listMaxHeight }}>
        {matches.map((m, idx) => (
          <SuggestionRow
            key={`${m.candidate.kind}:${m.candidate.value}`}
            match={m}
            active={idx === activeIdx}
            onHover={() => onHover(idx)}
            onPick={() => onPick(m.candidate.value)}
          />
        ))}
      </div>
      <div className="flex items-center gap-2.5 border-t border-line bg-panel2 px-2.5 py-1 text-[10.5px] text-inksoft/80">
        <span>↑↓ 选择</span>
        <span>↩ 填入</span>
        <span>Esc 关闭</span>
        <span className="flex-1" />
        <span>{matches.length} 项</span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 动态模糊补全文本框：适用于服务地址 URL、请求头名称等需复用历史配置并继续编辑的输入场景。
 *
 * @param props 见 {@link AutocompleteTextareaProps}
 * @returns 包装后的 GrowTextarea 及按需挂载到 body 的补全下拉 Portal
 * @throws 无
 *
 * @example
 * ```tsx
 * <AutocompleteTextarea
 *   className="field font-mono"
 *   minRows={1}
 *   placeholder="http://127.0.0.1:3000/mcp"
 *   value={url}
 *   onValueChange={(v) => patch({ url: v })}
 *   candidates={urlCandidates}
 * />
 * ```
 */
export function AutocompleteTextarea({
  value,
  onValueChange,
  candidates,
  minDropdownWidth = 240,
  onFocus,
  onBlur,
  onKeyDown,
  onClick,
  ...rest
}: AutocompleteTextareaProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const matches = useMemo(
    () => matchAutocompleteCandidates(candidates, value),
    [candidates, value],
  );
  // 仅剩唯一一条且与当前输入完全一致时隐藏下拉，避免填完仍残留冗余浮层
  const exactOnly = matches.length === 1 && matches[0].candidate.value === value;
  const visible = open && matches.length > 0 && !exactOnly;
  const closeDropdown = useCallback(() => setOpen(false), []);

  const pos = useDropdownPosition(
    visible,
    textareaRef,
    listRef,
    minDropdownWidth,
    `${value}:${matches.length}`,
    closeDropdown,
  );

  useEffect(() => {
    setActiveIdx(0);
  }, [value, matches.length]);

  useEffect(() => {
    if (!visible) return;
    listRef.current?.querySelectorAll("[data-ac-item]")[activeIdx]?.scrollIntoView({ block: "nearest" });
  }, [visible, activeIdx]);

  /** 选定一条候选：写回文本、关闭下拉，并保持焦点且把光标落到末尾方便继续改写路径 */
  const pickItem = (nextVal: string) => {
    onValueChange(nextVal);
    setOpen(false);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextVal.length, nextVal.length);
      el.scrollTop = el.scrollHeight;
    });
  };

  /** 键盘导航：↑↓ 选择 / Enter 确认 / Esc 仅关下拉（preventDefault 阻止冒泡关闭父 Modal） */
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isImeComposing(e)) {
      if (visible) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIdx((i) => Math.min(i + 1, matches.length - 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIdx((i) => Math.max(i - 1, 0));
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          const chosen = matches[Math.min(activeIdx, matches.length - 1)];
          if (chosen) pickItem(chosen.candidate.value);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setOpen(false);
          return;
        }
      } else if (e.key === "ArrowDown" && matches.length > 0 && !exactOnly) {
        e.preventDefault();
        setOpen(true);
        return;
      }
    }
    onKeyDown?.(e);
  };

  const handleFocus = (e: FocusEvent<HTMLTextAreaElement>) => {
    setOpen(true);
    onFocus?.(e);
  };

  const handleBlur = (e: FocusEvent<HTMLTextAreaElement>) => {
    setOpen(false);
    onBlur?.(e);
  };

  return (
    <>
      <GrowTextarea
        {...rest}
        textareaRef={textareaRef}
        value={value}
        onChange={(e) => {
          onValueChange(e.target.value);
          setOpen(true);
        }}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClick={(e) => {
          if (!open) setOpen(true);
          onClick?.(e);
        }}
        onKeyDown={handleKeyDown}
      />
      {visible && pos && (
        <SuggestionPortal
          pos={pos}
          matches={matches}
          activeIdx={activeIdx}
          listRef={listRef}
          onHover={setActiveIdx}
          onPick={pickItem}
        />
      )}
    </>
  );
}
