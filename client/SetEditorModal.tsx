import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { projectPathKey } from "../shared/project-path";
import { ProjectReadiness } from "./ProjectReadiness";
import { ProjectDirectoryPicker } from "./ProjectDirectoryPicker";
import { WORKER_RULE_TEMPLATE, type WorkspaceRole, type WorkspaceSet } from "../shared/schema";
import { Button, Glyph, Pill, Press, Switch, useAction, type Ui } from "./ui";

interface ProjectDraft {
  workspaceId?: string;
  alias: string;
  cwd: string;
  branch?: string;
  role: WorkspaceRole;
  intentRule: string;
  workerRule: string;
}

interface SetEditorModalProps {
  open: boolean;
  ui: Ui;
  initialSet?: WorkspaceSet;
  onOpenChange: (open: boolean) => void;
  onSave: (payload: {
    id?: string;
    name: string;
    coordinationWorkspaceName?: string;
    backgroundWorkers: boolean;
    maxConcurrentWorkers: number;
    members: ProjectDraft[];
  }) => Promise<void>;
}

function EditorForm({ ui, initialSet, onOpenChange, onSave }: Omit<SetEditorModalProps, "open">) {
  const [name, setName] = useState(initialSet?.name ?? "");
  const [workspaceName, setWorkspaceName] = useState(initialSet?.coordinationWorkspaceName ?? "");
  const [projects, setProjects] = useState<ProjectDraft[]>(() => (initialSet?.members ?? []).map(member => ({
    workspaceId: member.workspaceId, alias: member.alias, cwd: member.cwd, branch: member.branch,
    role: member.role, intentRule: member.intentRule, workerRule: member.workerRule,
  })));
  const [backgroundWorkers, setBackgroundWorkers] = useState(initialSet?.backgroundWorkers ?? true);
  const [maxWorkers, setMaxWorkers] = useState(String(initialSet?.maxConcurrentWorkers ?? 4));
  const [expandedProject, setExpandedProject] = useState<string | null>(null);
  const [choosingDirectory, setChoosingDirectory] = useState(false);
  const [browseFrom, setBrowseFrom] = useState<string>();
  const [executionOpen, setExecutionOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const action = useAction();

  const concurrency = Number(maxWorkers);
  const validConcurrency = Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 16;
  const nameError = submitted && !name.trim() ? "请输入团队名称。" : "";

  const addProject = ({ path, name: alias, parent }: { path: string; name: string; parent: string | null }) => {
    if (projects.some(project => projectPathKey(project.cwd) === projectPathKey(path))) {
      throw new Error("该项目目录已经添加");
    }
    setProjects([...projects, { alias, cwd: path, role: "worker", intentRule: alias, workerRule: "" }]);
    setBrowseFrom(parent ?? path);
    setChoosingDirectory(false);
  };

  const updateRules = (index: number, field: "intentRule" | "workerRule", value: string) => {
    setProjects(items => items.map((project, itemIndex) => itemIndex === index ? { ...project, [field]: value } : project));
  };

  const handleSave = async () => {
    setSubmitted(true);
    if (!validConcurrency) setExecutionOpen(true);
    if (!name.trim() || !projects.length || !validConcurrency) return;
    const saved = await action.run("save", () => onSave({
      id: initialSet?.id,
      name: name.trim(),
      coordinationWorkspaceName: initialSet?.coordinationWorkspaceId ? undefined : workspaceName.trim(),
      backgroundWorkers,
      maxConcurrentWorkers: concurrency,
      members: projects.map(project => ({
        ...project,
        intentRule: project.intentRule.trim() || project.alias,
        workerRule: project.workerRule.trim(),
      })),
    }));
    if (saved) onOpenChange(false);
  };

  return (
    <Modal open title={choosingDirectory ? "添加项目" : initialSet ? "编辑团队" : "新建团队"}
      icon={<Glyph name={choosingDirectory ? "FolderOpen" : "Layers"} size={18} color={ui.c.accent} />}
      onOpenChange={next => {
        if (action.busy) return;
        if (!next && choosingDirectory) setChoosingDirectory(false);
        else onOpenChange(next);
      }}>
      <Modal.Content contentContainerStyle={{ padding: 18, gap: 18 }}>
        {choosingDirectory ? <ProjectDirectoryPicker ui={ui} action={action} initialPath={browseFrom} onAdd={addProject} onBack={() => setChoosingDirectory(false)} /> : <>
          <View style={{ gap: 6 }}>
            <Text style={ui.label}>团队名称</Text>
            <TextInput accessibilityLabel="团队名称" autoFocus={!ui.compact} editable={!action.busy}
              placeholder="例如：订单系统" placeholderTextColor={ui.c.foregroundMuted}
              style={[ui.input, nameError ? { borderColor: ui.c.statusDanger } : null]} value={name} onChangeText={setName} />
            {nameError ? <Text accessibilityLiveRegion="polite" style={ui.error}>{nameError}</Text> : null}
          </View>

          {!initialSet?.coordinationWorkspaceId ? <View style={{ gap: 6 }}>
            <Text style={ui.label}>协调工作区名称（选填）</Text>
            <TextInput accessibilityLabel="协调工作区名称" editable={!action.busy} maxLength={120}
              placeholder="默认使用团队名称，也可填英文名" placeholderTextColor={ui.c.foregroundMuted}
              style={ui.input} value={workspaceName} onChangeText={setWorkspaceName} />
          </View> : null}

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text accessibilityRole="header" style={ui.title}>项目目录</Text>
                {projects.length ? <Pill ui={ui} tone="muted" label={`${projects.length} 个`} /> : null}
              </View>
              <Button ui={ui} size="sm" title="添加项目目录" icon="FolderPlus" disabled={!!action.busy}
                onPress={() => setChoosingDirectory(true)} />
            </View>
            <Text style={ui.hint}>未就绪的目录可以先保存，执行任务前需完成 Git 首次提交。</Text>
            {initialSet?.sessions?.length ? <Text style={ui.hint}>新增项目用于新会话。移出项目后，历史会话保留记录，在途工单继续执行。</Text> : null}
            {initialSet?.members.filter(m => !projects.some(p => p.workspaceId === m.workspaceId)).map(member => {
              const affected = initialSet.sessions?.filter(s => s.workspaceIds.includes(member.workspaceId)).map(s => s.name);
              return affected?.length ? <Text key={member.workspaceId} style={ui.error}>{member.alias} 将停止接收新任务 · {affected.join("、")}</Text> : null;
            })}
            {!projects.length ? <View style={[ui.inset, { padding: 12 }]}>
              <Text accessibilityLiveRegion="polite" style={submitted ? ui.error : ui.hint}>
                {submitted ? "请至少添加一个项目目录。" : "选择团队要协作的项目所在目录。"}
              </Text>
            </View> : null}
            {projects.map((project, index) => {
              const key = project.workspaceId ?? project.cwd;
              const expanded = expandedProject === key;
              return (
                <View key={key} style={[ui.inset, { padding: 12, gap: 8 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Glyph name="FolderGit2" size={16} color={ui.c.accent} />
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <Text numberOfLines={1} style={ui.bodyStrong}>{project.alias}</Text>
                      <Text numberOfLines={1} ellipsizeMode="middle" style={ui.hint}>{project.cwd}</Text>
                      <ProjectReadiness ui={ui} path={project.cwd} />
                    </View>
                    <Press ui={ui} role="button" label={`${project.alias} 的项目规则`} state={{ expanded }}
                      onPress={() => setExpandedProject(expanded ? null : key)}
                      style={{ flexDirection: "row", alignItems: "center", minHeight: ui.compact ? 44 : 32, gap: 4 }}>
                      <Text style={ui.hint}>规则</Text>
                      <Glyph name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={ui.c.foregroundMuted} />
                    </Press>
                    <Press ui={ui} role="button" label={`移除项目目录 ${project.alias}`} disabled={!!action.busy}
                      onPress={() => { setProjects(items => items.filter((_, itemIndex) => itemIndex !== index)); if (expanded) setExpandedProject(null); }}
                      style={{ alignItems: "center", justifyContent: "center", minWidth: ui.compact ? 44 : 26, minHeight: ui.compact ? 44 : 32 }}>
                      <Glyph name="X" size={16} color={ui.c.foregroundMuted} />
                    </Press>
                  </View>
                  {expanded ? <View style={{ gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: ui.c.border }}>
                    <View style={{ gap: 5 }}>
                      <Text style={ui.label}>路由职责</Text>
                      <TextInput accessibilityLabel={`${project.alias} 路由职责`} editable={!action.busy}
                        placeholder={project.alias} placeholderTextColor={ui.c.foregroundMuted} style={ui.input}
                        value={project.intentRule} onChangeText={value => updateRules(index, "intentRule", value)} />
                    </View>
                    <View style={{ gap: 5 }}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                        <Text style={ui.label}>项目执行规范（选填）</Text>
                        <Button ui={ui} size="sm" variant="ghost" title={project.workerRule.trim() ? "重置模板" : "填入模板"}
                          disabled={!!action.busy} onPress={() => updateRules(index, "workerRule", WORKER_RULE_TEMPLATE)} />
                      </View>
                      <TextInput multiline accessibilityLabel={`${project.alias} 项目执行规范`} editable={!action.busy}
                        placeholder="留空时使用仓库的 AGENTS.md" placeholderTextColor={ui.c.foregroundMuted}
                        style={[ui.input, { minHeight: 100, textAlignVertical: "top" }]}
                        value={project.workerRule} onChangeText={value => updateRules(index, "workerRule", value)} />
                    </View>
                  </View> : null}
                </View>
              );
            })}
          </View>

          <View style={[ui.inset, { paddingHorizontal: 12, gap: 10 }]}>
            <Press ui={ui} role="button" label="执行选项" state={{ expanded: executionOpen }}
              onPress={() => setExecutionOpen(open => !open)}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, gap: 8 }}>
              <Text style={ui.bodyStrong}>执行选项</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {!executionOpen ? <Text style={ui.hint}>{maxWorkers} 并发 · {backgroundWorkers ? "后台运行" : "前台运行"}</Text> : null}
                <Glyph name={executionOpen ? "ChevronUp" : "ChevronDown"} size={16} color={ui.c.foregroundMuted} />
              </View>
            </Press>
            {executionOpen ? <View style={{ gap: 10, paddingBottom: 12 }}>
              <View style={{ gap: 5, maxWidth: 240 }}>
                <Text style={ui.label}>新会话默认并发 Worker（1–16）</Text>
                <TextInput accessibilityLabel="最大并发 Worker" keyboardType="numeric" editable={!action.busy}
                  style={ui.input} value={maxWorkers} onChangeText={setMaxWorkers} />
                {submitted && !validConcurrency ? <Text accessibilityLiveRegion="polite" style={ui.error}>请输入 1–16 的整数。</Text> : null}
              </View>
              <Switch ui={ui} value={backgroundWorkers} accessibilityLabel="后台运行 Worker" label="后台运行 Worker"
                disabled={!!action.busy} detail="Worker 在后台执行，通过报告回传进度。" onChange={setBackgroundWorkers} />
            </View> : null}
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: ui.c.border }}>
            <Button ui={ui} title="取消" variant="ghost" onPress={() => onOpenChange(false)} disabled={!!action.busy} />
            <Button ui={ui} title={initialSet ? "保存团队" : "创建团队"} variant="primary"
              icon={initialSet ? "Save" : "Plus"} busy={action.busy === "save"} disabled={!!action.busy} onPress={handleSave} />
          </View>
        </>}
      </Modal.Content>
    </Modal>
  );
}

export function SetEditorModal({ open, ...props }: SetEditorModalProps) {
  return open ? <EditorForm key={props.initialSet?.id ?? "new"} {...props} /> : null;
}
