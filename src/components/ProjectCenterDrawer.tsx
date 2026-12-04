/**
 * 项目中心抽屉（双重抽屉）：
 *
 * - 第一层：全部项目的浏览 / 选择 / 管理——网格 / 表格两种视图 + 关键字过滤 +
 *   分页；点击卡片或行切换项目，条目 hover（表格为操作列）出「编辑 / 删除」，
 *   底部「新建项目」入口。
 * - 第二层：新建 / 编辑表单抽屉（项目名称 + 同步目录，叠在列表层之上）。
 *
 * 收编原「新建项目弹窗」与「管理项目弹窗」的全部能力：同步目录绑定前检测
 * （非同步仓库拦截 / 已有数据仓库弹冲突选择）、删除二次确认、编辑按需保存
 * （无变化的字段不发请求）均原样保留；数据流复用 store 既有 actions
 * （createProject / renameProject / updateProjectSyncDir / deleteProject）。
 */
import { useEffect, useState } from "react";
import { Check, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { useAppStore } from "../store";
import { syncDirStatus } from "../api";
import type { Project, SyncDirResolve } from "../types";
import { ConfirmDialog, Drawer, GrowTextarea, isImeComposing, Tooltip } from "./ui";
import { PagedPickerDrawer } from "./PickerDrawer";
import { SyncDirField } from "./SyncDirField";
import { SyncDirConflictDialog } from "./SyncDirConflictDialog";

/** 视图模式：browse = 列表层（浏览 / 选择 / 管理入口）；create / edit = 第二层表单抽屉 */
type CenterMode = "browse" | "create" | "edit";

/** 项目中心抽屉属性 */
interface Props {
  /** 是否打开（受控；关闭时复位到列表层并丢弃表单草稿） */
  open: boolean;
  /** 关闭回调（列表层 Esc / 遮罩 / × 触发） */
  onClose: () => void;
}

/**
 * 项目中心抽屉。
 *
 * 使用示例：
 * ```tsx
 * const [open, setOpen] = useState(false);
 * <ProjectCenterDrawer open={open} onClose={() => setOpen(false)} />
 * ```
 */
export function ProjectCenterDrawer({ open, onClose }: Props) {
  const {
    projects,
    activeProjectId,
    setActiveProject,
    createProject,
    renameProject,
    updateProjectSyncDir,
    deleteProject,
  } = useAppStore();

  /** 当前视图：列表层 / 新建表单 / 编辑表单（open=false 时复位 browse） */
  const [mode, setMode] = useState<CenterMode>("browse");
  /** 编辑目标项目（仅 mode === "edit" 时有效） */
  const [editTarget, setEditTarget] = useState<Project | null>(null);
  /** 表单草稿：项目名称 / 同步目录（新建与编辑共用同一组草稿状态） */
  const [formName, setFormName] = useState("");
  const [formSyncDir, setFormSyncDir] = useState("");
  /** 表单校验 / 保存失败的错误信息（展示在表单内，不写日志面板——抽屉开着看不到日志） */
  const [formError, setFormError] = useState("");
  /** 保存提交中标记：防双击 / 回车重复提交 */
  const [saving, setSaving] = useState(false);
  /**
   * 同步目录数据冲突：目录是已有数据的 MCPilot 同步仓库，等待用户选择数据方向。
   * 非 null 时弹冲突选择弹窗（Modal 层级高于抽屉，表单层 Esc 让位）。
   */
  const [conflict, setConflict] = useState<string | null>(null);
  /** 待删除的项目（非 null 时显示删除确认框） */
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);

  /* 中心关闭时复位到列表层并清掉表单 / 冲突 / 删除的残留状态 */
  useEffect(() => {
    if (!open) {
      setMode("browse");
      setEditTarget(null);
      setFormError("");
      setConflict(null);
      setDeleteTarget(null);
    }
  }, [open]);

  /** 进入新建表单层：清空上一次的草稿与错误，避免残留到本次填写 */
  const startCreate = () => {
    setMode("create");
    setEditTarget(null);
    setFormName("");
    setFormSyncDir("");
    setFormError("");
    setConflict(null);
  };

  /** 进入编辑表单层：带入该项目当前的基础信息 */
  const startEdit = (p: Project) => {
    setMode("edit");
    setEditTarget(p);
    setFormName(p.name);
    setFormSyncDir(p.sync_dir ?? "");
    setFormError("");
    setConflict(null);
  };

  /** 回到列表层（表单取消 / Esc / 保存成功后） */
  const backToBrowse = () => {
    setMode("browse");
    setEditTarget(null);
    setFormError("");
    setConflict(null);
  };

  /**
   * 提交表单（新建 / 编辑共用；目录绑定前先检测 sync_dir_status）：
   * - 有内容且不是 MCPilot 同步仓库：错误留在表单内（后端 prepare_sync_dir 同样会拦）；
   * - 有内容且是同步仓库：暂缓提交，弹冲突选择弹窗；用户选定数据方向后
   *   带 resolve 重新走本函数完成保存。
   * 新建走 createProject；编辑按需保存（名称 / 目录分别比对，无变化不发请求，
   * 空目录传 null 解除绑定），复用 renameProject / updateProjectSyncDir。
   */
  const submitForm = async (resolve?: SyncDirResolve) => {
    const name = formName.trim();
    const dir = formSyncDir.trim();
    if (!name) {
      setFormError("请填写项目名称");
      return;
    }
    if (saving) return;
    setSaving(true);
    setFormError("");
    try {
      if (dir && resolve === undefined) {
        const st = await syncDirStatus(dir);
        if (st.has_content && !st.is_repo) {
          setFormError(`目录已有内容且不是 MCPilot 同步仓库，无法绑定：${dir}`);
          return;
        }
        if (st.has_content && st.is_repo) {
          setConflict(dir);
          return;
        }
      }
      if (mode === "create") {
        await createProject(name, dir || undefined, resolve);
      } else {
        const target = editTarget;
        if (!target) {
          backToBrowse();
          return;
        }
        if (name !== target.name) await renameProject(target.id, name);
        if (dir !== (target.sync_dir ?? "")) {
          // 空串传 null：解除绑定（Git 同步条随之隐藏，原有仓库内容不受影响）
          await updateProjectSyncDir(target.id, dir || null, resolve);
        }
      }
      backToBrowse();
    } catch (e) {
      setFormError(String(e));
    } finally {
      setSaving(false);
    }
  };

  /** 冲突选择回调：记录数据方向后回到表单流程完成保存 */
  const resolveConflict = (resolve: SyncDirResolve) => {
    setConflict(null);
    void submitForm(resolve);
  };

  /** 确认删除（二次确认回调）；删除激活项目时 store 会自动切换到剩余第一个项目 */
  const confirmDelete = () => {
    if (deleteTarget) void deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <>
      {/* 第一层：全部项目列表（浏览 / 选择 / 管理入口） */}
      <PagedPickerDrawer
        open={open && mode === "browse"}
        title="全部项目"
        escClose={deleteTarget == null}
        items={projects}
        itemKey={(p) => p.id}
        isPicked={(p) => p.id === activeProjectId}
        onPick={(p) => {
          void setActiveProject(p.id);
          onClose();
        }}
        match={(p, kw) => p.name.toLowerCase().includes(kw)}
        emptyText="没有匹配的项目"
        renderCard={(p) => (
          <>
            <span className="w-full truncate text-[12.5px] font-medium text-ink">{p.name}</span>
            <span className="w-full truncate text-[11px] text-inksoft/70">
              {p.sync_dir || "未绑定同步目录"}
            </span>
          </>
        )}
        columns={[
          {
            label: "项目名称",
            className: "w-[30%] font-medium",
            render: (p) => (
              <span className="flex items-center gap-1.5">
                {p.id === activeProjectId && (
                  <Check size={13} className="shrink-0 text-primarystrong" />
                )}
                <span className="truncate">{p.name}</span>
              </span>
            ),
          },
          {
            label: "同步目录",
            className: "w-[58%]",
            render: (p) =>
              p.sync_dir ? (
                /* 外层 div 承担截断省略：Tooltip 包装层是 inline-flex，直接截断会失效 */
                <div className="truncate">
                  <Tooltip content={p.sync_dir}>
                    <span className="font-mono text-[11.5px] text-inksoft">{p.sync_dir}</span>
                  </Tooltip>
                </div>
              ) : (
                <span className="text-inksoft/60">未绑定</span>
              ),
          },
        ]}
        renderActions={(p) => (
          <>
            <Tooltip content="编辑项目信息（名称 / 同步目录）">
              <button
                className="rounded p-1.5 text-inksoft transition-colors hover:bg-hover hover:text-ink"
                aria-label={`编辑项目 ${p.name}`}
                onClick={() => startEdit(p)}
              >
                <Pencil size={13} />
              </button>
            </Tooltip>
            <Tooltip content="删除项目（其下目录与 Server 配置一并删除）">
              <button
                className="rounded p-1.5 text-inksoft transition-colors hover:bg-err/10 hover:text-err"
                aria-label={`删除项目 ${p.name}`}
                onClick={() => setDeleteTarget(p)}
              >
                <Trash2 size={13} />
              </button>
            </Tooltip>
          </>
        )}
        footer={
          <button className="btn-ghost h-8 flex-1 gap-1.5 text-[12.5px]" onClick={startCreate}>
            <FolderPlus size={14} /> 新建项目
          </button>
        }
        onClose={onClose}
      />

      {/* 第二层：新建 / 编辑表单抽屉（叠在列表层之上；冲突弹窗打开期间 Esc 让位） */}
      <Drawer
        open={open && (mode === "create" || mode === "edit")}
        title={mode === "create" ? "新建项目" : "编辑项目"}
        width={460}
        layer={2}
        onClose={backToBrowse}
        escClose={conflict == null}
        footer={
          <>
            <span className="min-w-0 flex-1" />
            <button className="btn-ghost" onClick={backToBrowse}>
              取消
            </button>
            <button className="btn-primary" disabled={saving} onClick={() => void submitForm()}>
              {saving ? "保存中…" : mode === "create" ? "创建" : "保存"}
            </button>
          </>
        }
      >
        <label className="label">
          项目名称
          <span className="ml-0.5 text-err">*</span>
        </label>
        <GrowTextarea
          singleLine
          className="field"
          autoFocus
          value={formName}
          onChange={(e) => setFormName(e.target.value)}
          onKeyDown={(e) => !isImeComposing(e) && e.key === "Enter" && void submitForm()}
        />
        <div className="mt-3">
          <label className="label">同步目录（可选，开启 Git 同步）</label>
          <SyncDirField
            value={formSyncDir}
            onChange={setFormSyncDir}
            onEnter={() => void submitForm()}
          />
          <p className="mt-1.5 text-[12px] leading-relaxed text-inksoft">
            {mode === "create" ? (
              /* 新建说明：与原「新建项目」弹窗一致 */
              <>
                填写后该项目与此目录绑定：目录必须是<b>空目录</b>（不存在会自动创建，非 git 目录会自动
                <span className="font-mono"> git init</span>；已 init 过的空仓库可直接用）；已有数据的 MCPilot
                同步仓库可接管，创建时会让你选择以哪边数据为准。开启后可在资源树切换分支、推送/拉取配置。
              </>
            ) : (
              /* 编辑说明：与原「管理项目」内联表单一致 */
              <>
                目录必须是<b>空目录</b>（不存在会自动创建，非 git 目录会自动
                <span className="font-mono"> git init</span>）；已有数据的 MCPilot
                同步仓库可接管，保存时会让你选择以哪边数据为准。保存后当前项目的数据会按所选方向处理并创建初始提交。清空此字段并保存即解除绑定（原有仓库内容不受影响）。
              </>
            )}
          </p>
        </div>
        {formError && (
          <div className="mt-2 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-[12px] leading-relaxed text-err">
            {formError}
          </div>
        )}
      </Drawer>

      {/* 同步目录数据冲突选择（Modal 层级高于抽屉，正常盖住第二层；选定后带 resolve 回到表单） */}
      {conflict != null && (
        <SyncDirConflictDialog
          dir={conflict}
          onResolve={resolveConflict}
          onCancel={() => setConflict(null)}
        />
      )}

      {/* 删除项目二次确认（Modal 层级高于第一层抽屉；删除激活项目时 store 自动切换到剩余第一个项目） */}
      <ConfirmDialog
        open={deleteTarget != null}
        title="删除项目"
        message={`确定删除项目「${deleteTarget?.name}」吗？其下全部目录、Server 配置将被一并删除，且不可恢复。`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </>
  );
}
