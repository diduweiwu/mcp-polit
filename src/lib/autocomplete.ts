/**
 * Server 表单动态补全纯逻辑：URL 公共路径前缀提炼、候选组装与分层模糊匹配。
 *
 * 匹配采用策略链（Strategy Pattern），按命中紧密度分层打分：
 * 1. 前缀匹配（startsWith）
 * 2. 连续子串匹配（includes，路径/连字符边界加权）
 * 3. 空格多关键字 AND 匹配（与资源树搜索一致）
 * 4. 子序列边界加权模糊匹配（支持缩写式输入，如 `xak` 命中 `X-API-Key`）
 */
import type { SuggestionEntry } from "../types";
import type { TextRange } from "./tree";

/** 补全候选分类：公共路径前缀 / 已有完整地址 / 已有请求头名称 */
export type AutocompleteKind = "prefix" | "url" | "header";

/** 单条补全候选元数据（供通用 AutocompleteTextarea 消费） */
export interface AutocompleteCandidate {
  /** 选定后填入输入框的原文 */
  value: string;
  /** 候选分类（决定右侧提示标签与基础排序优先级） */
  kind: AutocompleteKind;
  /** 是否在当前激活项目中出现过（true 优先排前） */
  inCurrentProject: boolean;
  /** 当前项目中出现次数 */
  projectCount: number;
  /** 全部项目中出现总次数 */
  totalCount: number;
  /** 公共前缀覆盖的不同完整地址数量（仅 kind === "prefix" 时有值） */
  sharedCount?: number;
}

/** 匹配结果：候选条目 + 合并后的高亮区间 + 综合排序分（越小越靠前） */
export interface AutocompleteMatch {
  candidate: AutocompleteCandidate;
  /** 命中区间（基于 candidate.value 原文下标，升序无重叠） */
  ranges: TextRange[];
  /** 分层综合排序分（越小越靠前） */
  score: number;
}

/** 内部策略返回结构：null 表示该策略未命中 */
interface StrategyResult {
  ranges: TextRange[];
  score: number;
}

/** 子序列 DP 匹配的最大查询长度上限（超长粘贴退化为线性贪心以保证实时流畅） */
const SUBSEQ_DP_MAX_QUERY = 40;

/**
 * 合并重叠或相邻的高亮区间，输出按起始下标升序的无重叠区间数组。
 *
 * @param raw 原始区间列表（不要求有序）
 * @returns 合并后的区间列表
 * @throws 无
 *
 * @example
 * mergeRanges([{ start: 0, end: 2 }, { start: 2, end: 4 }]); // => [{ start: 0, end: 4 }]
 */
export function mergeRanges(raw: TextRange[]): TextRange[] {
  if (raw.length <= 1) return raw.map((r) => ({ ...r }));
  const sorted = [...raw].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/**
 * 判断文本下标 `pos` 是否位于词/路径分隔边界（行首、分隔符之后、或驼峰大写起点）。
 *
 * @param text 原始文本
 * @param pos 字符下标
 * @returns true 表示边界位置
 * @throws 无
 *
 * @example
 * isBoundary("X-API-Key", 2); // => true（紧跟 '-'）
 */
function isBoundary(text: string, pos: number): boolean {
  if (pos <= 0) return true;
  const prev = text[pos - 1];
  if (prev === "/" || prev === "-" || prev === "_" || prev === "." || prev === ":" || prev === " ") {
    return true;
  }
  const curr = text[pos];
  return prev >= "a" && prev <= "z" && curr >= "A" && curr <= "Z";
}

/**
 * 将一条服务地址按 `/` 路径段拆解出全部可用的目录级前缀（均以 `/` 结尾，不含查询串与锚点）。
 *
 * 兼容标准 `http(s)://host/a/b/c` 以及含环境变量引用的 `{{BASE_URL}}/a/b`。
 *
 * @param url 服务地址原文
 * @returns 目录前缀列表（按由短到长排列；不含与原 URL 相同的项）
 * @throws 无
 *
 * @example
 * splitUrlDirPrefixes("https://gw.corp.com/mcp/v1/order");
 * // => ["https://gw.corp.com/", "https://gw.corp.com/mcp/", "https://gw.corp.com/mcp/v1/"]
 */
export function splitUrlDirPrefixes(url: string): string[] {
  const base = url.trim().split(/[?#]/, 1)[0];
  if (!base) return [];
  const prefixes: string[] = [];

  const httpMatch = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(base);
  if (httpMatch) {
    const origin = httpMatch[1];
    const segs = (httpMatch[2] ?? "").split("/").filter(Boolean);
    if (segs.length === 0) return [];
    // 若 URL 本身以 `/` 结尾且无后续段，最多取到上一级；否则取 origin/ 及各中间目录
    const end = base.endsWith("/") ? segs.length : segs.length - 1;
    let acc = `${origin}/`;
    if (acc !== url.trim()) prefixes.push(acc);
    for (let i = 0; i < end; i++) {
      acc += `${segs[i]}/`;
      if (acc !== url.trim()) prefixes.push(acc);
    }
    return prefixes;
  }

  // 非 http(s) 开头（如 {{BASE_URL}}/v1/github）：按斜杠逐段生成目录前缀
  const parts = base.split("/").filter(Boolean);
  if (parts.length < 2) return [];
  const end = base.endsWith("/") ? parts.length : parts.length - 1;
  let acc = "";
  for (let i = 0; i < end; i++) {
    acc += `${parts[i]}/`;
    if (acc !== url.trim()) prefixes.push(acc);
  }
  return prefixes;
}

/**
 * 从已有 URL 统计列表提炼被多条不同地址共用的目录前缀，并自动剪枝冗余短前缀。
 *
 * 剪枝规则：若较短前缀 `P` 与更长前缀 `Q`（`Q.startsWith(P)`）覆盖的完整地址集合大小完全一致，
 * 则 `P` 属于无信息增量的冗余前缀，仅保留更精确的 `Q`。
 *
 * @param entries 后端聚合返回的已有服务地址列表（每项对应一条去重后的完整 URL）
 * @returns 提炼并排序后的公共前缀候选列表
 * @throws 无
 *
 * @example
 * extractUrlPrefixCandidates([
 *   { value: "https://gw.corp.com/mcp/order", project_count: 1, total_count: 1 },
 *   { value: "https://gw.corp.com/mcp/user", project_count: 1, total_count: 1 },
 * ]);
 * // => [{ value: "https://gw.corp.com/mcp/", kind: "prefix", sharedCount: 2, ... }]
 */
export function extractUrlPrefixCandidates(entries: SuggestionEntry[]): AutocompleteCandidate[] {
  const existingUrls = new Set(entries.map((e) => e.value.trim()));
  const stats = new Map<
    string,
    { urlCount: number; projectUrlCount: number; projectCount: number; totalCount: number }
  >();

  for (const entry of entries) {
    for (const prefix of splitUrlDirPrefixes(entry.value)) {
      if (existingUrls.has(prefix)) continue;
      const cur = stats.get(prefix) ?? {
        urlCount: 0,
        projectUrlCount: 0,
        projectCount: 0,
        totalCount: 0,
      };
      cur.urlCount += 1;
      if (entry.project_count > 0) cur.projectUrlCount += 1;
      cur.projectCount += entry.project_count;
      cur.totalCount += entry.total_count;
      stats.set(prefix, cur);
    }
  }

  // 仅保留至少被 2 条不同地址共用的前缀
  const shared = [...stats.entries()].filter(([, s]) => s.urlCount >= 2);
  // 剪枝冗余短前缀：若存在更长前缀覆盖完全相同数量的地址，丢弃较短者
  const pruned = shared.filter(
    ([p, sp]) =>
      !shared.some(
        ([q, sq]) =>
          q.length > p.length &&
          q.startsWith(p) &&
          sq.urlCount === sp.urlCount &&
          sq.projectUrlCount === sp.projectUrlCount,
      ),
  );

  return pruned
    .map(([value, s]) => ({
      value,
      kind: "prefix" as const,
      inCurrentProject: s.projectCount > 0,
      projectCount: s.projectCount,
      totalCount: s.totalCount,
      sharedCount: s.urlCount,
    }))
    .sort(
      (a, b) =>
        Number(b.inCurrentProject) - Number(a.inCurrentProject) ||
        b.projectCount - a.projectCount ||
        b.totalCount - a.totalCount ||
        b.value.length - a.value.length ||
        a.value.localeCompare(b.value),
    );
}

/**
 * 组装服务地址补全候选列表：当前项目（公共前缀 → 完整地址）优先，其次其他项目（公共前缀 → 完整地址）。
 *
 * @param entries 后端返回的已有服务地址列表
 * @returns 排序就绪的 URL 补全候选列表
 * @throws 无
 *
 * @example
 * const candidates = buildUrlCandidates(suggestions.urls);
 */
export function buildUrlCandidates(entries: SuggestionEntry[]): AutocompleteCandidate[] {
  const prefixes = extractUrlPrefixCandidates(entries);
  const fullUrls: AutocompleteCandidate[] = entries.map((e) => ({
    value: e.value,
    kind: "url",
    inCurrentProject: e.project_count > 0,
    projectCount: e.project_count,
    totalCount: e.total_count,
  }));

  return [
    ...prefixes.filter((c) => c.inCurrentProject),
    ...fullUrls.filter((c) => c.inCurrentProject),
    ...prefixes.filter((c) => !c.inCurrentProject),
    ...fullUrls.filter((c) => !c.inCurrentProject),
  ];
}

/**
 * 组装自定义请求头名称补全候选列表（严格来源已有配置，保持当前项目优先与频次序）。
 *
 * @param entries 后端返回的已有请求头名称列表
 * @returns 排序就绪的请求头名称候选列表
 * @throws 无
 *
 * @example
 * const candidates = buildHeaderCandidates(suggestions.header_names);
 */
export function buildHeaderCandidates(entries: SuggestionEntry[]): AutocompleteCandidate[] {
  return entries.map((e) => ({
    value: e.value,
    kind: "header",
    inCurrentProject: e.project_count > 0,
    projectCount: e.project_count,
    totalCount: e.total_count,
  }));
}

/** 策略 1 & 2：连续子串匹配（前缀命中得分最优，边界起点次之） */
function matchContiguous(text: string, lower: string, queryLower: string): StrategyResult | null {
  const idx = lower.indexOf(queryLower);
  if (idx === -1) return null;
  const ranges = [{ start: idx, end: idx + queryLower.length }];
  if (idx === 0) return { ranges, score: 100 };
  const boundaryBonus = isBoundary(text, idx) ? 0 : 40;
  return { ranges, score: 200 + boundaryBonus + Math.min(idx, 50) };
}

/** 策略 3：空格分隔多关键字 AND 匹配（全部关键字须在候选文本中出现） */
function matchMultiTokens(lower: string, tokens: string[]): StrategyResult | null {
  if (tokens.length < 2) return null;
  const raw: TextRange[] = [];
  let sumIdx = 0;
  for (const t of tokens) {
    const idx = lower.indexOf(t);
    if (idx === -1) return null;
    raw.push({ start: idx, end: idx + t.length });
    sumIdx += idx;
  }
  return { ranges: mergeRanges(raw), score: 350 + Math.min(sumIdx, 100) };
}

/** 策略 4a：超长查询的线性贪心子序列兜底（避免 O(N*M) 过大） */
function matchSubseqGreedy(lower: string, queryLower: string): StrategyResult | null {
  const raw: TextRange[] = [];
  let qi = 0;
  for (let i = 0; i < lower.length && qi < queryLower.length; i++) {
    if (lower[i] === queryLower[qi]) {
      raw.push({ start: i, end: i + 1 });
      qi += 1;
    }
  }
  if (qi < queryLower.length) return null;
  const span = raw[raw.length - 1].end - raw[0].start;
  return { ranges: mergeRanges(raw), score: 650 + span };
}

/** 子序列 DP 间隔罚分系数（每跳过 1 个非连续字符扣 1.5 分） */
const SUBSEQ_GAP_PENALTY = 1.5;

/** 计算子序列 DP 的单行转移，返回当前查询字符在文本各位置的最高得分与前驱下标 */
function stepSubseqDp(
  text: string,
  lower: string,
  targetChar: string,
  prevBest: number[],
): { currBest: number[]; prevIdx: Int16Array } {
  const n = lower.length;
  const NEG = -1e9;
  const currBest = new Array<number>(n).fill(NEG);
  const prevIdx = new Int16Array(n).fill(-1);
  // 用 prevBest[k] + k * GAP 维护非相邻前驱最优项，O(1) 选出含间隔罚分的全局最优转移
  let bestNonAdjKey = NEG;
  let bestNonAdjIdx = -1;

  for (let j = 0; j < n; j++) {
    if (j >= 2 && prevBest[j - 2] > NEG / 2) {
      const key = prevBest[j - 2] + (j - 2) * SUBSEQ_GAP_PENALTY;
      if (key > bestNonAdjKey) {
        bestNonAdjKey = key;
        bestNonAdjIdx = j - 2;
      }
    }
    if (lower[j] !== targetChar) continue;
    let score = NEG;
    let from = -1;
    if (j >= 1 && prevBest[j - 1] > NEG / 2) {
      score = prevBest[j - 1] + 24;
      from = j - 1;
    }
    if (bestNonAdjIdx >= 0) {
      const cand =
        bestNonAdjKey + (isBoundary(text, j) ? 16 : 0) - (j - 1) * SUBSEQ_GAP_PENALTY;
      if (cand > score) {
        score = cand;
        from = bestNonAdjIdx;
      }
    }
    currBest[j] = score;
    prevIdx[j] = from;
  }
  return { currBest, prevIdx };
}

/**
 * 策略 4b：边界与连续命中加权的动态规划子序列模糊匹配。
 * 优先把匹配字符贴合到路径/连字符边界并连成连续片段（如 `gwpay` 命中 `gw` + `pay`）。
 */
function matchSubseqDp(text: string, lower: string, queryLower: string): StrategyResult | null {
  const n = lower.length;
  const m = queryLower.length;
  if (m === 0 || m > n) return null;
  if (m > SUBSEQ_DP_MAX_QUERY) return matchSubseqGreedy(lower, queryLower);

  const NEG = -1e9;
  let prevBest = new Array<number>(n).fill(NEG);
  const parents: Int16Array[] = [new Int16Array(n).fill(-1)];
  for (let j = 0; j < n; j++) {
    if (lower[j] === queryLower[0]) {
      prevBest[j] = (isBoundary(text, j) ? 20 : 0) - j * 0.25;
    }
  }
  for (let i = 1; i < m; i++) {
    const { currBest, prevIdx } = stepSubseqDp(text, lower, queryLower[i], prevBest);
    prevBest = currBest;
    parents.push(prevIdx);
  }

  let endIdx = -1;
  let maxScore = NEG;
  for (let j = 0; j < n; j++) {
    if (prevBest[j] > maxScore) {
      maxScore = prevBest[j];
      endIdx = j;
    }
  }
  if (endIdx < 0 || maxScore <= NEG / 2) return null;

  const raw: TextRange[] = [];
  for (let i = m - 1, cur = endIdx; i >= 0; i--) {
    raw.push({ start: cur, end: cur + 1 });
    cur = parents[i][cur];
  }
  return { ranges: mergeRanges(raw), score: 550 - Math.min(maxScore, 200) * 0.25 };
}

/** 按策略链计算单条候选与查询词的匹配结果 */
function scoreCandidate(text: string, queryLower: string, tokens: string[]): StrategyResult | null {
  const lower = text.toLowerCase();
  return (
    matchContiguous(text, lower, queryLower) ??
    matchMultiTokens(lower, tokens) ??
    (tokens.length === 1 ? matchSubseqDp(text, lower, tokens[0]) : null)
  );
}

/**
 * 对补全候选执行分层模糊匹配并排序。
 *
 * - 空输入：返回全部候选（保留基础排序：当前项目优先 → 公共前缀/频次）；
 * - 非空输入：按「匹配分层得分 → 当前项目优先 → 前缀优先 → 使用频次 → 字典序」排序，
 *   并返回每条候选的高亮区间。
 *
 * @param candidates 候选列表
 * @param query 当前输入框内容
 * @returns 排序后的命中结果列表
 * @throws 无
 *
 * @example
 * const hits = matchAutocompleteCandidates(urlCandidates, "gw order");
 * hits[0]?.candidate.value; // "https://gw.corp.com/mcp/order"
 */
export function matchAutocompleteCandidates(
  candidates: AutocompleteCandidate[],
  query: string,
): AutocompleteMatch[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return candidates.map((candidate, idx) => ({ candidate, ranges: [], score: idx }));
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const hits: AutocompleteMatch[] = [];
  for (const candidate of candidates) {
    const res = scoreCandidate(candidate.value, trimmed, tokens);
    if (!res) continue;
    hits.push({ candidate, ranges: res.ranges, score: res.score });
  }

  return hits.sort(
    (a, b) =>
      a.score - b.score ||
      Number(b.candidate.inCurrentProject) - Number(a.candidate.inCurrentProject) ||
      Number(b.candidate.kind === "prefix") - Number(a.candidate.kind === "prefix") ||
      b.candidate.projectCount - a.candidate.projectCount ||
      b.candidate.totalCount - a.candidate.totalCount ||
      a.candidate.value.length - b.candidate.value.length ||
      a.candidate.value.localeCompare(b.candidate.value),
  );
}
