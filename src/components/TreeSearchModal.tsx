/**
 * 资源树搜索弹窗（Quick Open 风格）：
 *
 * - 关键字过滤当前项目的目录与 Server（匹配名称或目录路径，空格分隔多关键字 AND）；
 * - 结果为列表，逐条显示图标、名称与所在路径，命中片段高亮；
 * - ↑↓ 选择、Enter（或点击）选定：Server 切换选中并定位，目录展开祖先层级后定位；
 * - 定位动作由父组件（TreePane）完成：本组件只负责过滤展示与键盘交互。
 *
 * 选定流程：本组件展开层级/切换选中 -> onPick 回调父组件 -> 父组件关闭弹窗、
 * 高亮并滚动到树中对应条目。
 *
 * @example
 * {searchOpen && (
 *   <TreeSearchModal onClose={() => setSearchOpen(false)} onPick={handleLocate} />
 * )}
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Folder, Globe, Search, Terminal } from "lucide-react";
import { useAppStore } from "../store";
import { searchTreeNodes, type TextRange, type TreeSearchHit } from "../lib/tree";
import { nodeIconByKey } from "../lib/node-icons";
import type { TreeNode } from "../types";
import { isImeComposing, StatusDot } from "./ui";

/** 结果行固定高度（px）：键盘导航按行步进滚动用 */
const HIT_ROW_HEIGHT = 44;

/**
 * 按区间高亮文本：命中片段加主色底，其余原样显示。
 *
 * @example
 * <HighlightedText text="GitHub API" ranges={[{ start: 0, end: 3 }]} />
 */
function HighlightedText({ text, ranges }: { text: string; ranges: TextRange[] }) {
  if (ranges.length === 0 || !text) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.start > cursor) parts.push(text.slice(cursor, r.start));
    parts.push(
      <span key={r.start} className="rounded-[3px] bg-primary/30 font-semibold text-primarystrong">
        {text.slice(r.start, r.end)}
      </span>,
    );
    cursor = r.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/**
 * 结果行图标：目录=自定义图标或展开箭头旁的文件夹（此处固定 Folder 简化），
 * Server=自定义图标或按传输协议着色（stdio=终端绿 / HTTP=地球紫），与树中标识一致。
 */
function HitIcon({ node }: { node: TreeNode }) {
  const custom = nodeIconByKey(node.icon);
  if (node.node_type === "folder") {
    const Icon = custom?.Icon ?? Folder;
    return <Icon size={14} className="shrink-0 text-inksoft" />;
  }
  if (custom) {
    return (
      <custom.Icon
        size={14}
        className={`shrink-0 ${node.transport_type === "streamable_http" ? "text-violet-500" : "text-emerald-500"}`}
      />
    );
  }
  return node.transport_type === "streamable_http" ? (
    <Globe size={14} className="shrink-0 text-violet-500" />
  ) : (
    <Terminal size={14} className="shrink-0 text-emerald-500" />
  );
}

/** 单条结果行属性 */
interface HitRowProps {
  hit: TreeSearchHit;
  /** 是否为当前键盘活动项（主色底高亮） */
  active: boolean;
  /** 回调：鼠标悬停时同步活动项（键盘/鼠标高亮一致） */
  onHover: () => void;
  /** 回调：点击选定 */
  onPick: () => void;
}

/** 单条结果行：图标 + 名称（高亮）+ 所在路径（高亮）+ Server 连接状态点 */
function HitRow({ hit, active, onHover, onPick }: HitRowProps) {
  const status = useAppStore((s) =>
    hit.node.node_type === "server" ? s.connStates[hit.node.id] : undefined,
  );
  return (
    <div
      className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition-colors ${
        active ? "bg-primarysoft" : "hover:bg-hover"
      }`}
      style={{ height: HIT_ROW_HEIGHT }}
      onMouseEnter={onHover}
      onClick={onPick}
    >
      <HitIcon node={hit.node} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium leading-[18px] text-ink">
          <HighlightedText text={hit.node.name} ranges={hit.nameRanges} />
        </div>
        <div className="truncate text-[11px] leading-[16px] text-inksoft">
          {hit.path ? (
            <span className="font-mono text-[10.5px]">
              <HighlightedText text={hit.path} ranges={hit.pathRanges} />
            </span>
          ) : (
            <span className="opacity-60">根目录</span>
          )}
        </div>
      </div>
      {hit.node.node_type === "server" && status && <StatusDot status={status} />}
    </div>
  );
}

/** 资源树搜索弹窗属性 */
interface TreeSearchModalProps {
  /** 关闭弹窗（点背景 / Esc / 选定后由父组件调用） */
  onClose: () => void;
  /** 选定一条结果（展开层级/切换选中已在本组件内完成，父组件负责关闭与滚动定位） */
  onPick: (node: TreeNode) => void;
}

/** 资源树搜索弹窗（Portal 到 body，顶部弹出，不受分栏裁剪） */
export function TreeSearchModal({ onClose, onPick }: TreeSearchModalProps) {
  const nodes = useAppStore((s) => s.nodes);
  const [kw, setKw] = useState("");
  /** 当前键盘活动项下标（↑↓ 移动、Enter 选定、悬停跟随） */
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  /** 搜索结果（空关键字 = 全部节点按树序，快速浏览模式） */
  const hits = useMemo(() => searchTreeNodes(nodes, kw), [nodes, kw]);

  /* 关键字变化后活动项归位到首条（结果集已变，原下标可能越界） */
  useEffect(() => setActive(0), [kw]);

  /* 活动项变化时滚动进可视区（键盘导航用；悬停触发时该项本就在可视区，nearest 无副作用） */
  useEffect(() => {
    listRef.current
      ?.querySelectorAll("[data-hit-row]")
      [active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  /** 键盘活动项下标收敛到有效范围（结果为空时归 0） */
  const clampIndex = (i: number) => Math.max(0, Math.min(i, hits.length - 1));

  /** 选定一条结果：Server 切换选中；目录展开祖先层级并展开自身，随后交给父组件定位 */
  const pick = (hit: TreeSearchHit) => {
    const { selectNode, revealNode, expandNode } = useAppStore.getState();
    if (hit.node.node_type === "server") {
      void selectNode(hit.node.id);
    } else {
      revealNode(hit.node.id);
      expandNode(hit.node.id);
    }
    onPick(hit.node);
  };

  /** 输入框键盘导航：↑↓ 移动活动项 / Enter 选定 / Esc 关闭（组合态一律不响应） */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isImeComposing(e)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => clampIndex(i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => clampIndex(i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = hits[clampIndex(active)];
      if (hit) pick(hit);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <div
      className="anim-fade-in fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card anim-pop-in absolute left-1/2 top-[10vh] w-[540px] max-w-[92vw] -translate-x-1/2 overflow-hidden shadow-2xl">
        {/* 搜索输入：打开即聚焦，直接输入即可过滤 */}
        <div className="relative border-b border-line">
          <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-inksoft" />
          <input
            className="w-full bg-transparent py-3 pl-10 pr-3 text-[14px] text-ink outline-none placeholder:text-inksoft/60"
            autoFocus
            placeholder="搜索目录 / Server（支持路径，空格分隔多个关键字）"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>

        {/* 结果列表：命中名称与路径，命中片段高亮 */}
        <div ref={listRef} className="max-h-[46vh] overflow-y-auto p-1.5">
          {hits.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-inksoft">
              没有匹配的目录 / Server
            </div>
          ) : (
            hits.map((h, i) => (
              <div key={h.node.id} data-hit-row>
                <HitRow
                  hit={h}
                  active={i === active}
                  onHover={() => setActive(i)}
                  onPick={() => pick(h)}
                />
              </div>
            ))
          )}
        </div>

        {/* 底部操作提示 + 结果计数 */}
        <div className="flex items-center gap-3 border-t border-line bg-panel2 px-3 py-1.5 text-[11px] text-inksoft/80">
          <span>↑↓ 选择</span>
          <span>↩ 定位</span>
          <span>Esc 关闭</span>
          <span className="flex-1" />
          <span>{hits.length} 项</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
