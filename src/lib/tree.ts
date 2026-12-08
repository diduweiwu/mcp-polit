/**
 * 树结构工具：把扁平节点列表组装成树。
 */
import type { TreeNode } from "../types";

/** 树形条目：节点 + 子节点（排序方式见 buildTree 的 sort 参数） */
export interface TreeEntry {
  node: TreeNode;
  children: TreeEntry[];
}

/**
 * 资源树排序方式（栏头排序按钮的可选项）。
 *
 * - `default`：手动拖拽顺序（sort_order，等价于创建顺序）；
 * - 其余为「字段-方向」组合：name = 名称、created = 创建时间、updated = 更新时间。
 */
export type TreeSort =
  | "default"
  | "name-asc"
  | "name-desc"
  | "created-asc"
  | "created-desc"
  | "updated-asc"
  | "updated-desc";

/** TreeSort 的全部合法取值（从设置恢复时校验用，不在表内的值回退 default） */
export const TREE_SORTS: TreeSort[] = [
  "default",
  "name-asc",
  "name-desc",
  "created-asc",
  "created-desc",
  "updated-asc",
  "updated-desc",
];

/**
 * 组装树。输入不要求有序；孤儿节点（父节点不在列表里）挂到根层兜底。
 *
 * 排序按「每层目录内」递归作用（根层 + 每个目录的直接子级各自排序），
 * `default` 为手动拖拽顺序；选择名称/时间排序时，拖拽改动的 sort_order
 * 在该目录层内不再影响显示顺序（跨目录移动仍然生效）。
 *
 * @example
 * const tree = buildTree(nodes); // nodes 来自 list_nodes 的扁平结果
 * const tree2 = buildTree(nodes, "name-desc"); // 按名称降序（每层内）
 */
export function buildTree(nodes: TreeNode[], sort: TreeSort = "default"): TreeEntry[] {
  const byId = new Map<number, TreeEntry>();
  for (const n of nodes) byId.set(n.id, { node: n, children: [] });

  const roots: TreeEntry[] = [];
  for (const entry of byId.values()) {
    const pid = entry.node.parent_id;
    const parent = pid != null ? byId.get(pid) : undefined;
    if (parent && parent.node.project_id === entry.node.project_id) {
      parent.children.push(entry);
    } else {
      roots.push(entry);
    }
  }

  /**
   * 时间字符串比较（升序）。后端时间是 SQLite datetime('now','localtime') 的
   * 「YYYY-MM-DD HH:MM:SS」定宽零填充格式，字典序即时间序；不用 Date.parse——
   * 该空格分隔格式在 WKWebView（Safari）里解析为 NaN，会导致排序静默失效。
   */
  const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  /** 主维度比较结果（升序语义）；desc 时取反。同值以 id 升序兜底保证稳定 */
  const bySort = (a: TreeNode, b: TreeNode): number => {
    switch (sort) {
      case "name-asc":
      case "name-desc":
        // numeric：名称中的数字串按数值比较（v2 排在 v10 前）
        return a.name.localeCompare(b.name, undefined, { numeric: true });
      case "created-asc":
      case "created-desc":
        return byTime(a.created_at, b.created_at);
      case "updated-asc":
      case "updated-desc":
        return byTime(a.updated_at, b.updated_at);
      default:
        return a.sort_order - b.sort_order;
    }
  };
  const desc = sort.endsWith("-desc");

  const sortRec = (list: TreeEntry[]) => {
    list.sort((a, b) => {
      const r = bySort(a.node, b.node);
      return (desc ? -r : r) || a.node.id - b.node.id;
    });
    for (const e of list) sortRec(e.children);
  };
  sortRec(roots);
  return roots;
}

/** 收集某节点及其全部后代 ID（删除/级联判断用） */
export function collectIds(entries: TreeEntry[]): number[] {
  const out: number[] = [];
  const walk = (list: TreeEntry[]) => {
    for (const e of list) {
      out.push(e.node.id);
      walk(e.children);
    }
  };
  walk(entries);
  return out;
}

/**
 * 计算开启斑马纹时应着色的目录 ID 集合（可见顺序中处于偶数序位——第 2、4、6…
 * 个目录，0 起算下标为奇数）。按目录条目自身的可见次序（深度优先、折叠目录不
 * 下钻）交替编号，夹在目录之间的 Server 行不参与计数，保证任意相邻两个目录
 * 条目颜色必然交替；展开/收起目录后按新可见顺序重算。
 *
 * @param tree 组装好的树（buildTree 输出）
 * @param expandedIds 当前展开的目录 ID 表（store.expandedIds）
 * @returns 需要加斑马纹底色的目录节点 ID 集合
 *
 * @example
 * const zebraIds = zebraFolderIds(tree, expandedIds);
 * const painted = zebraIds.has(folderId); // 该目录行是否上底色
 */
export function zebraFolderIds(
  tree: TreeEntry[],
  expandedIds: Record<number, boolean>,
): Set<number> {
  const out = new Set<number>();
  let seq = 0;
  const walk = (entries: TreeEntry[]) => {
    for (const e of entries) {
      if (e.node.node_type === "folder") {
        if (seq % 2 === 1) out.add(e.node.id);
        seq += 1;
        // 展开的目录其子级参与可见顺序；折叠则跳过子树
        if (expandedIds[e.node.id]) walk(e.children);
      }
    }
  };
  walk(tree);
  return out;
}

/** 文本高亮区间（半开区间 [start, end)），下标基于原始文本（未小写化） */
export interface TextRange {
  start: number;
  end: number;
}

/** 资源树搜索的单条命中结果 */
export interface TreeSearchHit {
  /** 命中的节点 */
  node: TreeNode;
  /** 从根到父目录的路径文本（不含自身名；根层节点为空串），如「数据工具 / 内网服务」 */
  path: string;
  /** 名称中命中关键字的高亮区间（未命中名称时为空数组） */
  nameRanges: TextRange[];
  /** 路径中命中关键字的高亮区间（未命中路径时为空数组） */
  pathRanges: TextRange[];
}

/**
 * 找出 tokens 在文本中的全部出现位置（不区分大小写），并合并重叠区间。
 *
 * @param text 原始文本
 * @param tokens 已小写化的关键字列表（空列表返回空区间）
 * @returns 合并后的高亮区间列表（按起始下标升序）
 *
 * @example
 * collectMatchRanges("GitHub API", ["git"]); // [{ start: 0, end: 3 }]
 */
function collectMatchRanges(text: string, tokens: string[]): TextRange[] {
  const lower = text.toLowerCase();
  const raw: TextRange[] = [];
  for (const t of tokens) {
    let from = 0;
    for (;;) {
      const i = lower.indexOf(t, from);
      if (i === -1) break;
      raw.push({ start: i, end: i + t.length });
      from = i + t.length;
    }
  }
  // 合并重叠/相邻区间（多个关键字命中同一段文本时避免重复高亮）
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/**
 * 计算每个节点从根到父目录的路径文本（不含自身名，用「 / 」连接）。
 *
 * 路径只含目录层级；孤儿节点（父节点不在列表里）按根层处理（路径为空串）。
 *
 * @param nodes 当前项目的扁平节点列表（store.nodes）
 * @returns 节点 ID -> 路径文本（根层节点为空串）
 *
 * @example
 * const paths = buildNodePaths(nodes);
 * paths.get(serverId); // "数据工具 / 内网服务"
 */
export function buildNodePaths(nodes: TreeNode[]): Map<number, string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const paths = new Map<number, string>();
  for (const n of nodes) {
    const parts: string[] = [];
    // visited 防御脏数据成环导致死循环
    const visited = new Set<number>();
    let cur = n.parent_id;
    while (cur != null && !visited.has(cur)) {
      visited.add(cur);
      const parent = byId.get(cur);
      if (!parent) break;
      parts.unshift(parent.name.trim());
      cur = parent.parent_id;
    }
    paths.set(n.id, parts.join(" / "));
  }
  return paths;
}

/**
 * 按关键字搜索资源树的目录与 Server。
 *
 * 匹配规则：
 * - 不区分大小写的子串匹配；空格分隔多个关键字，每个关键字在「名称或路径」
 *   任一处命中即可（可分散：如「远程 github」= 路径含远程 + 名称含 github）；
 * - 空关键字 = 按树序列出全部节点（快速浏览模式，无高亮区间）。
 *
 * 排序规则：名称命中越多的关键字排得越前（名称全命中 > 混合命中 > 仅路径命中）；
 * 同分保持树的先根遍历顺序（父目录排在其子节点前，与树中视觉顺序一致）。
 *
 * @param nodes 当前项目的扁平节点列表（store.nodes）
 * @param query 用户输入的搜索关键字
 * @returns 命中结果列表（含名称/路径的高亮区间，供结果列表渲染）
 *
 * @example
 * const hits = searchTreeNodes(nodes, "数据 github");
 * hits[0].node.name;    // "GitHub API"
 * hits[0].nameRanges;   // [{ start: 0, end: 3 }]
 */
export function searchTreeNodes(nodes: TreeNode[], query: string): TreeSearchHit[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const paths = buildNodePaths(nodes);
  /** 中间结果（附排序分值：未命中名称的关键字数，0 = 名称全命中） */
  const scored: Array<{ hit: TreeSearchHit; score: number }> = [];

  // 先根遍历树，保证同级结果与树中视觉顺序一致
  const walk = (entries: TreeEntry[]) => {
    for (const e of entries) {
      const path = paths.get(e.node.id) ?? "";
      const nameLower = e.node.name.toLowerCase();
      const pathLower = path.toLowerCase();
      /** 命中名称 / 路径的关键字子集（用于计算各自的高亮区间） */
      const nameTokens: string[] = [];
      const pathTokens: string[] = [];
      let hit = true;
      for (const t of tokens) {
        const inName = nameLower.includes(t);
        const inPath = pathLower.includes(t);
        // 关键字在名称和路径都不存在：整条不命中
        if (!inName && !inPath) {
          hit = false;
          break;
        }
        if (inName) nameTokens.push(t);
        if (inPath) pathTokens.push(t);
      }
      if (hit) {
        scored.push({
          hit: {
            node: e.node,
            path,
            nameRanges: collectMatchRanges(e.node.name, nameTokens),
            pathRanges: collectMatchRanges(path, pathTokens),
          },
          score: tokens.length - nameTokens.length,
        });
      }
      walk(e.children);
    }
  };
  walk(buildTree(nodes));

  // 分值升序（名称命中在前）；Array#sort 稳定，同分保持树顺序
  return scored
    .sort((a, b) => a.score - b.score)
    .map((s) => s.hit);
}

/**
 * 检查同一父目录下是否已存在同名同类型节点。
 *
 * 同步目录是资源树的树形镜像（分组 = 子目录、Server = 分组目录下的 `<别名>.json`），
 * 同目录同名会在磁盘上互相覆盖，因此新建 / 重命名 / 移动前需要实时检查；
 * 目录与 Server 同名不冲突（磁盘上一个目录一个文件），跨目录同名完全合法。
 *
 * @param nodes 当前项目的扁平节点列表（store.nodes）
 * @param parentId 目标父目录 ID；null 表示根层
 * @param name 待检名称（内部 trim，空名返回 false，由必填校验另行拦截）
 * @param nodeType 节点类型：只与同类型比较
 * @param excludeId 需排除的节点 ID（重命名 / 移动时排除自身）
 * @returns true = 存在同名冲突
 *
 * @example
 * // 新建 Server 前检查目标目录
 * siblingNameConflict(nodes, parentId, name, "server");
 * // 重命名时排除自身
 * siblingNameConflict(nodes, node.parent_id, name, node.node_type, node.id);
 */
export function siblingNameConflict(
  nodes: TreeNode[],
  parentId: number | null,
  name: string,
  nodeType: TreeNode["node_type"],
  excludeId?: number,
): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return nodes.some(
    (n) =>
      n.id !== excludeId &&
      n.node_type === nodeType &&
      (n.parent_id ?? null) === (parentId ?? null) &&
      n.name.trim() === trimmed,
  );
}
