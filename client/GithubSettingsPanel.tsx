import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { GithubInputSchema, GithubSettingsSchema } from "../shared/github";
import { checkGithubRpc, discoverGithubRpc, githubStatusRpc, saveGithubRpc } from "../shared/rpc";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { Button, Notice, Pill, SectionHeader, Switch, errorMessage, useAction, type Ui } from "./ui";

type Status = { workspaceId: string; status: string; detail: string; login: string };

function RepositoryForm({
  setId,
  member,
  ui,
  status,
  onSaved,
}: {
  setId: string;
  member: WorkspaceMember;
  ui: Ui;
  status?: Status;
  onSaved(): Promise<void>;
}) {
  const discover = useRpc(discoverGithubRpc);
  const check = useRpc(checkGithubRpc);
  const save = useRpc(saveGithubRpc);
  const [draft, setDraft] = useState(() => GithubSettingsSchema.parse(member.github || {}));
  const [allowed, setAllowed] = useState(draft.allowed.join(", "));
  const [poll, setPoll] = useState(String(draft.pollSeconds));
  const [checked, setChecked] = useState("");
  const action = useAction();

  const config = () =>
    GithubInputSchema.parse({
      ...draft,
      allowed: allowed.split(/[\s,，]+/).filter(Boolean),
      pollSeconds: Number(poll),
    });

  const fields = [
    ["observeIssues", "接收新 Issue"],
    ["observePulls", "接收新 PR"],
    ["observeComments", "接收全部评论"],
    ["observeCi", "接收默认分支 CI"],
  ] as const;

  const statusTone =
    status?.status === "error"
      ? "danger"
      : status?.status === "ready"
        ? "success"
        : status?.status === "starting"
          ? "warning"
          : "muted";
  const statusLabel =
    status?.status === "ready"
      ? "监听中"
      : status?.status === "error"
        ? "监听异常"
        : status?.status === "starting"
          ? "检查中"
          : "未监听";

  return (
    <View style={[ui.card, { padding: 14, gap: 12 }]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Text style={ui.title}>{member.alias}</Text>
          <Pill ui={ui} tone="neutral" label="执行节点" />
          <Pill ui={ui} tone={statusTone} label={statusLabel} />
          {status?.login ? <Text style={ui.hint}>@{status.login}</Text> : null}
        </View>
      </View>

      <Text style={status?.status === "error" ? ui.error : ui.hint}>
        {status?.detail || "尚未配置监听"}
      </Text>

      <View style={[ui.inset, { padding: 12, gap: 10 }]}>
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>GitHub 仓库（owner/repo）</Text>
          <View style={{ flexDirection: ui.compact ? "column" : "row", gap: 8 }}>
            <TextInput
              accessibilityLabel={`${member.alias} GitHub 仓库`}
              style={[ui.input, { flex: 1 }]}
              value={draft.repository}
              placeholder="owner/repo"
              placeholderTextColor={ui.c.foregroundMuted}
              onChangeText={(repository) => {
                setDraft({ ...draft, repository });
                setChecked("");
              }}
            />
            <Button
              ui={ui}
              title="从 origin 发现"
              icon="Search"
              disabled={action.busy !== null}
              busy={action.busy === "discover"}
              onPress={() => {
                void action.run("discover", async () => {
                  const result = await discover({ setId, workspaceId: member.workspaceId });
                  if (!result.repository) throw new Error("此工作区的 origin 不是支持的 GitHub 仓库");
                  setDraft((current) => ({ ...current, repository: result.repository! }));
                  setChecked("");
                });
              }}
            />
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={ui.label}>允许发起工作的 GitHub 账号</Text>
          <TextInput
            accessibilityLabel={`${member.alias} 允许的 GitHub 账号`}
            style={ui.input}
            value={allowed}
            placeholder="alice, bob"
            placeholderTextColor={ui.c.foregroundMuted}
            onChangeText={setAllowed}
          />
          <Text style={ui.hint}>
            用空格或逗号分隔。默认只有名单账号明确 @ 监听账号才会接单；建议使用独立机器人账号。
          </Text>
        </View>

        <View style={{ flexDirection: ui.compact ? "column" : "row", gap: 10 }}>
          <View style={{ flex: 2, gap: 6 }}>
            <Text style={ui.label}>GitHub CLI 命令或路径</Text>
            <TextInput
              accessibilityLabel={`${member.alias} GitHub CLI`}
              style={ui.input}
              value={draft.cli}
              onChangeText={(cli) => {
                setDraft({ ...draft, cli });
                setChecked("");
              }}
            />
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={ui.label}>轮询间隔（60–3600 秒）</Text>
            <TextInput
              accessibilityLabel={`${member.alias} 轮询间隔`}
              style={ui.input}
              value={poll}
              keyboardType="numeric"
              onChangeText={setPoll}
            />
          </View>
        </View>
        <Text style={ui.hint}>使用该 CLI 已登录的账号，不在插件中填写或保存 Token。</Text>
      </View>

      <View style={[ui.inset, { padding: 12, gap: 6 }]}>
        <Switch
          ui={ui}
          value={draft.enabled}
          label="启用此仓库监听"
          detail="启用后会处理已授权请求并回复原 GitHub 讨论；断开连线或暂停集合会停单"
          accessibilityLabel={`${member.alias} 启用 GitHub 监听`}
          onChange={(enabled) => setDraft({ ...draft, enabled })}
        />
        <View style={{ flexDirection: ui.compact ? "column" : "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
          {fields.map(([field, label]) => (
            <View key={field} style={{ minWidth: ui.compact ? undefined : "46%" }}>
              <Switch
                ui={ui}
                value={draft[field]}
                label={label}
                accessibilityLabel={`${member.alias} ${label}`}
                onChange={(value) => setDraft({ ...draft, [field]: value })}
              />
            </View>
          ))}
        </View>
        <Text style={ui.hint}>观察开关用于接收没有 @ 的事件，默认仅观察，不自动创建新任务。</Text>
      </View>

      {checked ? <Pill ui={ui} tone="success" icon="Check" label={checked} /> : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
        <Button
          ui={ui}
          title="检查连接"
          icon="Plug"
          disabled={action.busy !== null}
          busy={action.busy === "check"}
          onPress={() => {
            void action.run("check", async () => {
              const result = await check({ setId, workspaceId: member.workspaceId, config: config() });
              setChecked(`连接正常：@${result.login} · ${result.repository}`);
            });
          }}
        />
        <Button
          ui={ui}
          title="保存监听配置"
          variant="primary"
          icon="Save"
          disabled={action.busy !== null}
          busy={action.busy === "save"}
          onPress={() => {
            void action.run("save", async () => {
              await save({ setId, workspaceId: member.workspaceId, config: config() });
              await onSaved();
              action.toast.show("GitHub 监听配置已保存", { variant: "success" });
            });
          }}
        />
      </View>
    </View>
  );
}

export function GithubSettingsPanel({
  set,
  ui,
  onSaved,
}: {
  set: WorkspaceSet;
  ui: Ui;
  onSaved(): Promise<void>;
}) {
  const readStatus = useRpc(githubStatusRpc);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatuses(await readStatus({ setId: set.id }));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [readStatus, set.id]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <View style={{ gap: 12 }}>
      <SectionHeader
        ui={ui}
        title="GitHub 仓库监听"
        count={set.members.length}
        right={
          <Button
            ui={ui}
            size="sm"
            title="刷新状态"
            icon="RefreshCw"
            onPress={() => {
              void refresh();
            }}
          />
        }
      />
      <Text style={ui.hint}>
        每个仓库分别监听，任务交给对应工作区。配置保存前会检查本地 origin、gh 身份及仓库权限。
      </Text>
      {error ? <Notice ui={ui} message={error} danger /> : null}
      {set.members.map((member) => (
        <RepositoryForm
          key={member.workspaceId + JSON.stringify(member.github)}
          setId={set.id}
          member={member}
          ui={ui}
          status={statuses.find((status) => status.workspaceId === member.workspaceId)}
          onSaved={async () => {
            await onSaved();
            await refresh();
          }}
        />
      ))}
    </View>
  );
}
