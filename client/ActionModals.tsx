import { useSessionRpc as useRpc } from "./SessionScope";
import { usePaseo } from "@getpaseo/plugin/client";
import { Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { ProjectReadiness } from "./ProjectReadiness";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { bindOrchestratorRpc, consoleDispatchRpc } from "../shared/rpc";
import type { WorkspaceSet } from "../shared/schema";
import { selectedSession } from "../shared/sessions";
import { Button, Chip, Glyph, Notice, Pill, Press, errorMessage, useAction, type Ui } from "./ui";

interface HostAgentItem {
  id: string;
  workspaceId?: string;
  title?: string | null;
  name?: string | null;
}

interface HostWorkspaceOption {
  id: string;
  name?: string | null;
}

type AgentListApi = {
  agents?: {
    list?: (input: { page: { limit: number } }) => Promise<{ entries?: HostAgentItem[] }>;
  };
};

export function DispatchModal({
  open,
  ui,
  set,
  initialWorkspaceId,
  onOpenChange,
  onDispatched,
}: {
  open: boolean;
  ui: Ui;
  set: WorkspaceSet;
  initialWorkspaceId?: string;
  onOpenChange: (open: boolean) => void;
  onDispatched?: (result: { ticketId: string; triggerId: string; workspaceId: string }) => void;
}) {
  const dispatch = useRpc(consoleDispatchRpc);
  const action = useAction();
  const session = selectedSession(set, set.selectedSessionId);
  const isMultiProject = session?.mode === "collection";
  const wiredMembers = set.members.filter((m) => m.wireEnabled && !m.manuallyStopped);
  const defaultTarget = initialWorkspaceId ?? (isMultiProject ? "" : wiredMembers[0]?.workspaceId ?? "");
  const targetLabel = isMultiProject ? "派发范围" : "目标项目";
  const [workspaceId, setWorkspaceId] = useState(defaultTarget);
  const [automatic, setAutomatic] = useState(isMultiProject && !initialWorkspaceId);
  const submission = useRef<{ key: string; id: string } | null>(null);
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    submission.current = null;
    setWorkspaceId(defaultTarget);
    setAutomatic(isMultiProject && !initialWorkspaceId);
    setText("");
    setSubmitted(false);
  }, [open, initialWorkspaceId, set.id, set.selectedSessionId]);

  const team = isMultiProject && automatic;
  const selected = wiredMembers.find(member => member.workspaceId === workspaceId);
  const validTarget = team ? wiredMembers.length > 0 : !!selected;
  const targetError = !validTarget && wiredMembers.length ? workspaceId ? "原项目已不可用，请重新选择派发范围。" : submitted ? "请指定一个项目。" : "" : "";
  const textError = submitted && !text.trim() ? "请输入需要派发的任务指令。" : "";

  const handleSubmit = async () => {
    setSubmitted(true);
    const trimmed = text.trim();
    if (!validTarget || !trimmed || !set.orchestratorAgentId) return;
    await action.run("dispatch", async () => {
      const key = JSON.stringify([team ? null : workspaceId, trimmed]);
      if (submission.current?.key !== key) submission.current = { key, id: globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random() };
      const result = await dispatch({ setId: set.id, sessionId: set.selectedSessionId, requestId: submission.current.id,
        target: team ? { kind: "team" } : { kind: "project", workspaceId }, text: trimmed });
      action.toast.show(`任务已入队（工单 ${result.ticketId.slice(0, 8)}）`, { variant: "success" });
      onOpenChange(false);
      onDispatched?.({ ...result, workspaceId: team ? "" : workspaceId });
    });
  };

  return (
    <Modal open={open} title={`向「${set.name}」派发任务`} onOpenChange={onOpenChange}>
      {open ? (
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, gap: 14 }}>
            {!set.orchestratorAgentId ? (
              <Notice
                ui={ui}
                icon="AlertTriangle"
                title="尚未绑定协调者"
                message="请先在协调会话卡片绑定主协调器。"
              />
            ) : null}

            <View style={{ gap: 8 }}>
              <Text style={ui.hint}>协调会话 · {session?.name}</Text>
              <Text style={ui.label}>{targetLabel}</Text>
              {isMultiProject ? <View accessibilityRole="radiogroup" accessibilityLabel={targetLabel}
                style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Chip ui={ui} label="团队自动拆分" selected={team} onPress={() => setAutomatic(true)} />
                <Chip ui={ui} label="仅指定项目" selected={!team} onPress={() => setAutomatic(false)} />
              </View> : null}
              {!wiredMembers.length ? <Text style={ui.error}>本会话没有接收新任务的项目，请先启用项目。</Text>
                : team ? <Text style={ui.hint}>主协调器从 {wiredMembers.length} 个可选项目中拟定分工，等你批准后再逐项委派。</Text>
                : <>
                  {wiredMembers.length > 1 || isMultiProject ? <View accessibilityRole="radiogroup" accessibilityLabel="选择项目"
                    style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {wiredMembers.map(m => <Chip key={m.workspaceId} ui={ui} label={m.alias}
                      selected={workspaceId === m.workspaceId} onPress={() => setWorkspaceId(m.workspaceId)} />)}
                  </View> : <Text style={ui.bodyStrong}>{selected?.alias}</Text>}
                  {selected ? <View style={[ui.inset, { padding: 10, gap: 4 }]}>
                    <Text numberOfLines={1} ellipsizeMode="middle" style={ui.hint}>{selected.cwd}</Text>
                    {isMultiProject && !session?.projects[workspaceId] ? <Text style={ui.hint}>首次委派时创建项目协调器</Text> : null}
                    <ProjectReadiness key={selected.cwd} ui={ui} path={selected.cwd} />
                  </View> : null}
                </>}
              {targetError ? <Text style={ui.error}>{targetError}</Text> : null}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={ui.label}>任务指令</Text>
              <TextInput
                accessibilityLabel="任务指令"
                placeholder={team ? "描述团队目标、约束和验收条件…" : "描述目标项目要执行的具体任务…"}
                placeholderTextColor={ui.c.foregroundMuted}
                multiline
                style={[ui.input, { minHeight: 120, textAlignVertical: "top" }, textError ? { borderColor: ui.c.statusDanger } : null]}
                value={text}
                onChangeText={setText}
              />
              {set.sessionPaused ? <Text style={ui.error}>本会话已暂停，请恢复调度后派发。</Text> : null}
              {textError ? <Text style={ui.error}>{textError}</Text> : null}
              <Text style={ui.hint}>{team ? "只向计划内的项目派发，各项目独立评估和执行。" : isMultiProject
                ? "仅委派给所选项目协调器。项目协调器拆分工单，Worker 在独立 Git 工作树内执行。"
                : "任务进入项目工单队列，Worker 在独立 Git 工作树内执行。"}</Text>
            </View>
          </ScrollView>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, padding: 16, borderTopWidth: 1, borderTopColor: ui.c.border }}>
            <Button ui={ui} title="取消" onPress={() => onOpenChange(false)} disabled={action.busy !== null} />
            <Button
              ui={ui}
              title="立即派发"
              variant="primary"
              icon="Send"
              busy={action.busy === "dispatch"}
              disabled={action.busy !== null || !validTarget || !set.orchestratorAgentId || !!set.sessionPaused}
              onPress={handleSubmit}
            />
          </View>
        </Modal.Content>
      ) : null}
    </Modal>
  );
}

export function BindOrchestratorModal({
  open,
  ui,
  set,
  hostWorkspaces,
  onOpenChange,
  onBound,
}: {
  open: boolean;
  ui: Ui;
  set: WorkspaceSet;
  hostWorkspaces: HostWorkspaceOption[];
  onOpenChange: (open: boolean) => void;
  onBound: () => Promise<void>;
}) {
  const paseo = usePaseo();
  const bindOrchestrator = useRpc(bindOrchestratorRpc);
  const action = useAction();
  const session = set.sessions?.find(item => item.id === set.selectedSessionId);
  const currentAgentId = session ? session.agentId || session.id : set.orchestratorAgentId;
  const currentWorkspaceId = session?.workspaceId || set.orchestratorWorkspaceId;
  const [workspaceId, setWorkspaceId] = useState(
    () => currentWorkspaceId || set.members[0]?.workspaceId || hostWorkspaces[0]?.id || "",
  );
  const [agentId, setAgentId] = useState("");
  const [agents, setAgents] = useState<HostAgentItem[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWorkspaceId(currentWorkspaceId || set.members[0]?.workspaceId || hostWorkspaces[0]?.id || "");
    setAgentId("");
    setSubmitted(false);

    const api = paseo as unknown as AgentListApi;
    if (typeof api.agents?.list === "function") {
      setLoadingAgents(true);
      api.agents
        .list({ page: { limit: 50 } })
        .then((res) => setAgents(res.entries ?? []))
        .catch(() => setAgents([]))
        .finally(() => setLoadingAgents(false));
    }
  }, [open, paseo, set.id, set.selectedSessionId, currentWorkspaceId, set.members, hostWorkspaces]);

  const workspaceOptions: HostWorkspaceOption[] =
    hostWorkspaces.length > 0
      ? hostWorkspaces
      : set.members.map((m) => ({ id: m.workspaceId, name: m.alias }));

  const filteredAgents = agents.filter((a) => !a.workspaceId || a.workspaceId === workspaceId);
  const wsError = submitted && !workspaceId ? "请选择协调者所在工作区。" : "";
  const agentError = submitted && !agentId.trim() ? "请选择或输入协调者 Agent ID。" : "";

  const handleBind = async () => {
    setSubmitted(true);
    const trimmedAgent = agentId.trim();
    if (!set.selectedSessionId || !workspaceId || !trimmedAgent || trimmedAgent === currentAgentId) return;
    await action.run("bind", async () => {
      await bindOrchestrator({ setId: set.id, sessionId: set.selectedSessionId, workspaceId, agentId: trimmedAgent });
      await onBound();
      action.toast.show("已更换当前会话的主协调器", { variant: "success" });
      onOpenChange(false);
    });
  };

  return (
    <Modal open={open} title={session ? `更换主协调器 · ${session.name}` : "更换主协调器"} onOpenChange={onOpenChange}>
      {open ? (
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, gap: 14 }}>
            <Text style={ui.hint}>
              所选对话将担任当前协调会话的主协调器，负责评估任务、委派项目和汇总结果。
            </Text>

            <View style={{ gap: 8 }}>
              <Text style={ui.label}>协调者所属工作区</Text>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="协调者所属工作区"
                style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
              >
                {workspaceOptions.map((ws) => (
                  <Chip
                    key={ws.id}
                    ui={ui}
                    label={ws.name || ws.id}
                    selected={workspaceId === ws.id}
                  onPress={() => { setWorkspaceId(ws.id); setAgentId(""); }}
                  />
                ))}
              </View>
              {wsError ? <Text style={ui.error}>{wsError}</Text> : null}
            </View>

            {loadingAgents ? (
              <Text style={ui.hint}>正在读取可用 Agent 会话…</Text>
            ) : filteredAgents.length > 0 ? (
              <View style={{ gap: 8 }}>
                <Text style={ui.label}>快速选择该工作区下的 Agent 会话</Text>
                <View
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Agent 会话"
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                >
                  {filteredAgents.map((a) => (
                    <Chip
                      key={a.id}
                      ui={ui}
                      label={a.title || a.name || a.id.slice(0, 12)}
                      selected={agentId === a.id}
                      onPress={() => setAgentId(a.id)}
                    />
                  ))}
                </View>
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Text style={ui.label}>协调者 Agent ID</Text>
              <TextInput
                accessibilityLabel="协调者 Agent ID"
                placeholder="输入 Agent ID（例如 ag_...）"
                placeholderTextColor={ui.c.foregroundMuted}
                style={[ui.input, agentError ? { borderColor: ui.c.statusDanger } : null]}
                value={agentId}
                onChangeText={setAgentId}
              />
              {agentError ? <Text style={ui.error}>{agentError}</Text> : null}
            </View>
          </ScrollView>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, padding: 16, borderTopWidth: 1, borderTopColor: ui.c.border }}>
            <Button ui={ui} title="取消" onPress={() => onOpenChange(false)} disabled={action.busy !== null} />
            <Button
              ui={ui}
              title="确认更换"
              variant="primary"
              icon="Link"
              busy={action.busy === "bind"}
              disabled={action.busy !== null || !agentId.trim() || agentId.trim() === currentAgentId}
              onPress={handleBind}
            />
          </View>
        </Modal.Content>
      ) : null}
    </Modal>
  );
}

export { errorMessage };


export function SetPicker({
  ui,
  sets,
  activeSetId,
  onSelect,
  onCreate,
  disabled = false,
}: {
  ui: Ui;
  sets: WorkspaceSet[];
  activeSetId: string;
  onSelect: (setId: string) => void;
  onCreate?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const current = sets.find((s) => s.id === activeSetId) ?? sets[0];
  const showSearch = sets.length > 5;
  const keyword = showSearch ? filter.trim().toLowerCase() : "";
  const filtered = keyword
    ? sets.filter(
        (s) =>
          s.name.toLowerCase().includes(keyword) ||
          (s.collectionMembers ?? s.members).some((m) => m.alias.toLowerCase().includes(keyword) || m.cwd.toLowerCase().includes(keyword)),
      )
    : sets;

  if (!current) return null;

  return (
    <>
      <Press
        ui={ui}
        role="button"
        disabled={disabled}
        label={`切换团队，当前为 ${current.name}`}
        onPress={() => {
          setFilter("");
          setOpen(true);
        }}
        style={[
          ui.card,
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderWidth: 0,
            paddingVertical: 4,
            minHeight: 40,
            maxWidth: "100%",
          },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <View style={{ backgroundColor: ui.c.accent, padding: 8, borderRadius: 10 }}>
            <Glyph name="Layers" size={17} color={ui.c.accentForeground} />
          </View>
          <Text numberOfLines={1} style={[ui.compact ? ui.title : ui.heading, { flexShrink: 1 }]}>
            {current.name}
          </Text>
          {!ui.compact ? <Pill ui={ui} tone="muted" label={`${(current.collectionMembers ?? current.members).length} 项目`} /> : null}
        </View>
        <Glyph name="ChevronDown" size={15} color={ui.c.foregroundMuted} />
      </Press>

      <Modal open={open} onOpenChange={setOpen} title="切换团队">
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
          {showSearch ? (
            <TextInput
              accessibilityLabel="搜索团队"
              placeholder="搜索团队或项目…"
              placeholderTextColor={ui.c.foregroundMuted}
              style={ui.input}
              value={filter}
              onChangeText={setFilter}
            />
          ) : null}
          <View style={{ gap: 6 }}>
            {filtered.length === 0 ? (
              <Text style={ui.hint}>没有匹配的团队。</Text>
            ) : (
              filtered.map((s) => {
                const selected = s.id === activeSetId;
                const members = s.collectionMembers ?? s.members;
                const memberNames = members.map((m) => m.alias).join(" · ");
                return (
                  <Press
                    key={s.id}
                    ui={ui}
                    role="button"
                    state={{ selected }}
                    label={`切换到 ${s.name}`}
                    onPress={() => {
                      setOpen(false);
                      if (s.id !== activeSetId) onSelect(s.id);
                    }}
                    style={[
                      ui.inset,
                      {
                        padding: 12,
                        gap: 6,
                        borderColor: selected ? ui.c.accent : ui.c.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={[ui.bodyStrong, { flexShrink: 1 }]}>
                          {s.name}
                        </Text>
                        {selected ? <Pill ui={ui} tone="neutral" label="当前" /> : null}
                      </View>
                      <Text style={ui.hint}>{members.length} 个项目</Text>
                    </View>
                    <Text numberOfLines={1} style={ui.hint}>
                      {memberNames || "暂无项目"}
                    </Text>
                  </Press>
                );
              })
            )}
          </View>
          {onCreate ? (
            <View style={{ alignItems: "flex-start" }}>
              <Button
                ui={ui}
                size="sm"
                title="新建团队"
                icon="Plus"
                onPress={() => {
                  setOpen(false);
                  onCreate();
                }}
              />
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </>
  );
}
