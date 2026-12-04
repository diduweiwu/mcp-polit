/**
 * 环境中心抽屉（双重抽屉）：
 *
 * - 第一层：当前项目全部环境的浏览 / 选择——网格 / 表格两种视图 + 关键字过滤 +
 *   分页，首项「不使用环境」与顶栏下拉菜单一致；底部「管理环境…」入口。
 * - 第二层：环境变量管理抽屉（EnvironmentManageDrawer，左列表 + 右变量表格）。
 *
 * 环境与项目绑定：store.environments 即当前项目的环境，切换激活环境走
 * switchActiveEnv（写当前项目的 active_env_<projectId>），切项目互不影响。
 * 收编原顶栏「管理环境」弹窗入口：入口统一收敛到本中心，环境编辑能力原样保留。
 */
import { useEffect, useState } from "react";
import { Check, Settings } from "lucide-react";
import { activeEnvName, useAppStore } from "../store";
import { buildEnvOptions, envLabel, type EnvOption } from "../lib/env";
import { PagedPickerDrawer } from "./PickerDrawer";
import { EnvironmentManageDrawer } from "./EnvironmentManageDrawer";

/** 环境中心抽屉属性 */
interface Props {
  /** 是否打开（受控；关闭时复位到列表层） */
  open: boolean;
  /** 关闭回调（列表层 Esc / 遮罩 / × 触发） */
  onClose: () => void;
}

/**
 * 环境中心抽屉。
 *
 * 使用示例：
 * ```tsx
 * const [open, setOpen] = useState(false);
 * <EnvironmentCenterDrawer open={open} onClose={() => setOpen(false)} />
 * ```
 */
export function EnvironmentCenterDrawer({ open, onClose }: Props) {
  const { projects, activeProjectId, environments, switchActiveEnv } = useAppStore();
  /** 当前激活的全局环境名（空串 = 未选择环境） */
  const envName = useAppStore((s) => activeEnvName(s));
  /** 当前项目名（说明行标注：本抽屉切换的是哪个项目的激活环境） */
  const active = projects.find((p) => p.id === activeProjectId) ?? null;
  /** 第二层「环境变量管理」抽屉开关 */
  const [manageOpen, setManageOpen] = useState(false);

  /* 中心关闭时复位到列表层，避免重开后直接落在管理层 */
  useEffect(() => {
    if (!open) setManageOpen(false);
  }, [open]);

  /** 环境选择条目：首项「不使用环境」占位 + 当前项目的环境列表 */
  const envOptions: EnvOption[] = buildEnvOptions(environments);

  return (
    <>
      {/* 第一层：全部环境列表（浏览 / 选择 / 管理入口） */}
      <PagedPickerDrawer
        open={open && !manageOpen}
        title="全部环境"
        subtitle={`环境按项目独立保存：此处切换的是当前项目「${active?.name ?? "—"}」的激活环境。`}
        items={envOptions}
        itemKey={(o) => o.name}
        isPicked={(o) => envName === o.name}
        onPick={(o) => {
          void switchActiveEnv(o.name);
          onClose();
        }}
        match={(o, kw) => envLabel(o).toLowerCase().includes(kw)}
        emptyText="没有匹配的环境"
        renderCard={(o) => (
          <>
            <span className="w-full truncate text-[12.5px] font-medium text-ink">
              {envLabel(o)}
            </span>
            <span className="w-full truncate text-[11px] text-inksoft/70">
              {o.name === "" ? "不引用环境变量" : `${o.varCount} 个变量`}
            </span>
          </>
        )}
        columns={[
          {
            label: "环境",
            className: "w-[40%] font-medium",
            render: (o) => (
              <span className="flex items-center gap-1.5">
                {envName === o.name && (
                  <Check size={13} className="shrink-0 text-primarystrong" />
                )}
                <span className="truncate">{envLabel(o)}</span>
              </span>
            ),
          },
          {
            label: "变量",
            className: "w-[48%]",
            render: (o) => (
              <span className="truncate text-inksoft">
                {o.name === "" ? "不引用环境变量" : `${o.varCount} 个变量`}
              </span>
            ),
          },
        ]}
        footer={
          <button
            className="btn-ghost h-8 flex-1 gap-1.5 text-[12.5px]"
            onClick={() => setManageOpen(true)}
          >
            <Settings size={14} /> 管理环境…
          </button>
        }
        onClose={onClose}
      />

      {/* 第二层：环境变量管理抽屉（保存成功 / 取消后回到列表层） */}
      <EnvironmentManageDrawer open={open && manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
