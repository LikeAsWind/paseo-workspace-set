import { useSessionRpc as useRpc } from "./SessionScope";
import { usePaseo } from "@getpaseo/plugin/client";
import { Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { bindOrchestratorRpc, consoleDispatchRpc } from "../shared/rpc";
import type { WorkspaceSet } from "../shared/schema";
import { Button, Chip, Glyph, Notice, Pill, Press, errorMessage, memberStatus, useAction, type Ui } from "./ui";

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
  const wiredMembers = set.members.filter((m) => m.wireEnabled);
  const [workspaceId, setWorkspaceId] = useState(
    () => initialWorkspaceId || wiredMembers[0]?.workspaceId || set.members[0]?.workspaceId || "",
  );
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWorkspaceId(initialWorkspaceId || wiredMembers[0]?.workspaceId || set.members[0]?.workspaceId || "");
    setText("");
    setSubmitted(false);
  }, [open, initialWorkspaceId, set.id]);

  const targetError = submitted && !workspaceId ? "请选择目标工作区。" : "";
  const textError = submitted && !text.trim() ? "请输入需要派发的任务指令。" : "";

  const handleSubmit = async () => {
    setSubmitted(true);
    const trimmed = text.trim();
    if (!workspaceId || !trimmed) return;
    await action.run("dispatch", async () => {
      const result = await dispatch({ setId: set.id, workspaceId, text: trimmed });
      action.toast.show(`任务已派发（工单 ${result.ticketId.slice(0, 8)}）`, { variant: "success" });
      onOpenChange(false);
      onDispatched?.({ ...result, workspaceId });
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
                message="建议先绑定 Super-agent 协调者，以便任务评估与结果回传；直接派发仍会创建工单并入队。"
              />
            ) : null}

            <View style={{ gap: 8 }}>
              <Text style={ui.label}>目标工作区（仅已接通连线的工作区可接收派发）</Text>
              {wiredMembers.length === 0 ? (
                <Text style={ui.error}>当前集合没有已接通连线的工作区，请先接通至少一个工作区。</Text>
              ) : (
                <View
                  accessibilityRole="radiogroup"
                  accessibilityLabel="目标工作区"
                  style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                >
                  {wiredMembers.map((m) => {
                    const status = memberStatus(m);
                    return (
                      <View key={m.workspaceId} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Chip
                          ui={ui}
                          label={m.alias}
                          selected={workspaceId === m.workspaceId}
                          onPress={() => setWorkspaceId(m.workspaceId)}
                        />
                        {m.manuallyStopped ? <Pill ui={ui} tone={status.tone} label="暂停" /> : null}
                      </View>
                    );
                  })}
                </View>
              )}
              {targetError ? <Text style={ui.error}>{targetError}</Text> : null}
            </View>

            <View style={{ gap: 6 }}>
              <Text style={ui.label}>任务指令</Text>
              <TextInput
                accessibilityLabel="任务指令"
                placeholder="描述要该工作区执行的具体开发、排查或修复任务…"
                placeholderTextColor={ui.c.foregroundMuted}
                multiline
                style={[ui.input, { minHeight: 120, textAlignVertical: "top" }, textError ? { borderColor: ui.c.statusDanger } : null]}
                value={text}
                onChangeText={setText}
              />
              {textError ? <Text style={ui.error}>{textError}</Text> : null}
              <Text style={ui.hint}>任务会直接进入目标工作区工单队列，并由执行器自动拉起独立 Git 工作树会话。</Text>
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
              disabled={action.busy !== null || wiredMembers.length === 0}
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
  const [workspaceId, setWorkspaceId] = useState(
    () => set.orchestratorWorkspaceId || set.members[0]?.workspaceId || hostWorkspaces[0]?.id || "",
  );
  const [agentId, setAgentId] = useState(set.orchestratorAgentId ?? "");
  const [agents, setAgents] = useState<HostAgentItem[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWorkspaceId(set.orchestratorWorkspaceId || set.members[0]?.workspaceId || hostWorkspaces[0]?.id || "");
    setAgentId(set.orchestratorAgentId ?? "");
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
  }, [open, paseo, set.id, set.orchestratorAgentId, set.orchestratorWorkspaceId, set.members, hostWorkspaces]);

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
    if (!workspaceId || !trimmedAgent) return;
    await action.run("bind", async () => {
      await bindOrchestrator({ setId: set.id, workspaceId, agentId: trimmedAgent });
      await onBound();
      action.toast.show("已绑定 Super-agent 协调者", { variant: "success" });
      onOpenChange(false);
    });
  };

  return (
    <Modal open={open} title="绑定 Super-agent 协调者" onOpenChange={onOpenChange}>
      {open ? (
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 16, gap: 14 }}>
            <Text style={ui.hint}>
              绑定后，该会话将作为集合的 Super-agent 协调者负责候选任务评估、路由与结果汇总。也可以在目标对话中直接发送{" "}
              <Text style={ui.bodyStrong}>/stack bind</Text>。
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
                    onPress={() => setWorkspaceId(ws.id)}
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
              title="确认绑定"
              variant="primary"
              icon="Link"
              busy={action.busy === "bind"}
              disabled={action.busy !== null}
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
  const keyword = filter.trim().toLowerCase();
  const filtered = keyword
    ? sets.filter(
        (s) =>
          s.name.toLowerCase().includes(keyword) ||
          s.members.some((m) => m.alias.toLowerCase().includes(keyword) || m.cwd.toLowerCase().includes(keyword)),
      )
    : sets;

  if (!current) return null;

  return (
    <>
      <Press
        ui={ui}
        role="button"
        disabled={disabled}
        label={`切换协同工作台（当前：${current.name}）`}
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
            paddingHorizontal: 12,
            paddingVertical: 8,
            minHeight: 38,
            maxWidth: ui.compact ? undefined : 380,
          },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <Glyph name="Layers" size={15} color={ui.c.accent} />
          <Text numberOfLines={1} style={[ui.bodyStrong, { flexShrink: 1 }]}>
            {current.name}
          </Text>
          <Pill ui={ui} tone="muted" label={`${current.members.length} 项目`} />
          {sets.length > 1 ? <Text style={ui.hint}>共 {sets.length} 个</Text> : null}
        </View>
        <Glyph name="ChevronDown" size={15} color={ui.c.foregroundMuted} />
      </Press>

      <Modal open={open} onOpenChange={setOpen} title={`切换协同工作台（共 ${sets.length} 个）`}>
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <View style={{ padding: 14, gap: 10, borderBottomWidth: 1, borderBottomColor: ui.c.border }}>
            <TextInput
              accessibilityLabel="搜索协同工作台"
              placeholder="输入工作台名称、项目别名或路径关键词筛选…"
              placeholderTextColor={ui.c.foregroundMuted}
              style={ui.input}
              value={filter}
              onChangeText={setFilter}
            />
          </View>
          <ScrollView style={{ maxHeight: 380, minHeight: 120 }} contentContainerStyle={{ padding: 14, gap: 8 }}>
            {filtered.length === 0 ? (
              <Text style={ui.hint}>没有匹配「{filter.trim()}」的工作台。</Text>
            ) : (
              filtered.map((s) => {
                const selected = s.id === activeSetId;
                const memberNames = s.members.map((m) => m.alias).join(" · ");
                return (
                  <Press
                    key={s.id}
                    ui={ui}
                    role="button"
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
                        borderWidth: selected ? 1.5 : 1,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={ui.bodyStrong}>
                          {s.name}
                        </Text>
                        {selected ? <Pill ui={ui} tone="neutral" label="当前" /> : null}
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Pill ui={ui} tone="neutral" label={`${s.members.length} 项目`} />
                        <Pill
                          ui={ui}
                          tone={s.orchestratorAgentId ? "success" : "warning"}
                          label={s.orchestratorAgentId ? "在线" : "未绑定"}
                        />
                      </View>
                    </View>
                    <Text numberOfLines={1} style={ui.hint}>
                      {memberNames || "暂无项目"}
                    </Text>
                  </Press>
                );
              })
            )}
          </ScrollView>
          <View
            style={{
              flexDirection: "row",
              justifyContent: onCreate ? "space-between" : "flex-end",
              alignItems: "center",
              gap: 8,
              padding: 14,
              borderTopWidth: 1,
              borderTopColor: ui.c.border,
            }}
          >
            {onCreate ? (
              <Button
                ui={ui}
                size="sm"
                title="新建协同工作台"
                icon="Plus"
                onPress={() => {
                  setOpen(false);
                  onCreate();
                }}
              />
            ) : null}
            <Button ui={ui} size="sm" title="关闭" variant="ghost" onPress={() => setOpen(false)} />
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}
