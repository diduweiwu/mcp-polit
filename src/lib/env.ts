/**
 * 全局环境的选择项视图模型与展示工具。
 *
 * 顶栏环境下拉面板与环境中心抽屉（浏览 / 选择）共用：把「不使用环境」占位项
 * 与项目环境列表统一成同一份视图模型，显示名与变量计数逻辑只写一处。
 */
import type { Environment } from "../types";

/** 环境选择条目的视图模型：name 为空串 = 「不使用环境」占位项（与下拉菜单首项一致） */
export interface EnvOption {
  /** 环境名（空串 = 不使用环境） */
  name: string;
  /** 变量个数（variables JSON 解析失败按 0，脏数据不阻塞展示与选择） */
  varCount: number;
}

/**
 * 解析环境变量的 JSON 得到变量个数（解析失败按 0：脏数据不阻塞展示）。
 *
 * @example
 * envVarCount('{"TOKEN":"x","HOST":"y"}'); // 2
 */
export function envVarCount(variables: string): number {
  try {
    return Object.keys(JSON.parse(variables) as Record<string, unknown>).length;
  } catch {
    return 0;
  }
}

/**
 * 环境条目的显示名：空串占位项显示为「不使用环境」，其余原样显示环境名。
 *
 * @example
 * envLabel({ name: "", varCount: 0 });       // "不使用环境"
 * envLabel({ name: "dev", varCount: 3 });    // "dev"
 */
export function envLabel(o: EnvOption): string {
  return o.name === "" ? "不使用环境" : o.name;
}

/**
 * 组装环境选择条目列表：首项「不使用环境」占位 + 当前项目的环境列表。
 *
 * @param environments 当前项目的环境列表（store.environments）
 * @returns 选择条目视图模型（首项固定 name=""，其余按传入顺序）
 *
 * @example
 * const options = buildEnvOptions(useAppStore.getState().environments);
 * options[0].name; // ""（不使用环境）
 */
export function buildEnvOptions(environments: Environment[]): EnvOption[] {
  return [
    { name: "", varCount: 0 },
    ...environments.map((e) => ({ name: e.name, varCount: envVarCount(e.variables) })),
  ];
}
