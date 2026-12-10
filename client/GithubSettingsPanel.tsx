import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { checkGithubRpc, discoverGithubRpc, githubStatusRpc, saveGithubRpc } from "../shared/rpc";
import { GithubInputSchema, GithubSettingsSchema } from "../shared/github";
import type { WorkspaceMember, WorkspaceSet } from "../shared/schema";
import { Button, Notice, Pill, Switch, errorMessage, useAction, type Ui } from "./ui";

type Status = { workspaceId: string; status: string; detail: string; login: string };
function RepositoryForm({ setId, member, ui, status, onSaved }: { setId: string; member: WorkspaceMember; ui: Ui; status?: Status; onSaved(): Promise<void> }) {
  const discover = useRpc(discoverGithubRpc), check = useRpc(checkGithubRpc), save = useRpc(saveGithubRpc);
  const [draft, setDraft] = useState(() => GithubSettingsSchema.parse(member.github || {}));
  const [allowed, setAllowed] = useState(draft.allowed.join(", "));
  const [poll, setPoll] = useState(String(draft.pollSeconds));
  const [checked, setChecked] = useState("");
  const action = useAction();
  const config = () => GithubInputSchema.parse({ ...draft, allowed: allowed.split(/[\s,，]+/).filter(Boolean), pollSeconds: Number(poll) });
  const fields = [["observeIssues", "接收新 Issue"], ["observePulls", "接收新 PR"], ["observeComments", "接收全部评论"], ["observeCi", "接收默认分支 CI"]] as const;
  return <View style={[ui.card, { padding: 12, gap: 10 }]}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <Text style={ui.bodyStrong}>{member.alias}</Text>
      <Pill ui={ui} tone={status?.status === "error" ? "danger" : status?.status === "ready" ? "success" : "muted"}
        label={status?.status === "ready" ? "监听中" : status?.status === "error" ? "监听异常" : status?.status === "starting" ? "检查中" : "未监听"} />
    </View>
    <Text style={ui.hint}>{status?.detail || "尚未配置监听"}</Text>
    <Text style={ui.label}>GitHub 仓库（owner/repo）</Text>
    <TextInput accessibilityLabel={member.alias + " GitHub 仓库"} style={ui.input} value={draft.repository} placeholder="owner/repo"
      onChangeText={repository => { setDraft({ ...draft, repository }); setChecked(""); }} />
    <Button ui={ui} title="从 origin 发现仓库" disabled={action.busy !== null} busy={action.busy === "discover"}
      onPress={() => { void action.run("discover", async () => {
        const result = await discover({ setId, workspaceId: member.workspaceId });
        if (!result.repository) throw new Error("此工作区的 origin 不是支持的 GitHub 仓库");
        setDraft(current => ({ ...current, repository: result.repository! })); setChecked("");
      }); }} />
    <Text style={ui.label}>允许发起工作的 GitHub 账号</Text>
    <TextInput accessibilityLabel={member.alias + " 允许的 GitHub 账号"} style={ui.input} value={allowed} placeholder="alice, bob" onChangeText={setAllowed} />
    <Text style={ui.hint}>用空格或逗号分隔。默认只有名单账号明确 @ 监听账号才会接单；监听账号自己的评论不会接单，建议使用独立机器人账号。</Text>
    <Text style={ui.label}>GitHub CLI 命令或可执行文件路径</Text>
    <TextInput accessibilityLabel={member.alias + " GitHub CLI"} style={ui.input} value={draft.cli}
      onChangeText={cli => { setDraft({ ...draft, cli }); setChecked(""); }} />
    <Text style={ui.hint}>使用该 CLI 已登录的账号，不在插件中填写或保存 Token。</Text>
    <Text style={ui.label}>轮询间隔（60–3600 秒）</Text>
    <TextInput accessibilityLabel={member.alias + " 轮询间隔"} style={ui.input} value={poll} keyboardType="numeric" onChangeText={setPoll} />
    <Switch ui={ui} value={draft.enabled} label="启用此仓库监听" accessibilityLabel={member.alias + " 启用 GitHub 监听"}
      onChange={enabled => setDraft({ ...draft, enabled })} />
    <Text style={ui.hint}>启用后会处理已授权请求并回复原 GitHub 讨论。断开工作区连线或暂停集合会停止接单。</Text>
    {fields.map(([field, label]) => <Switch key={field} ui={ui} value={draft[field]} label={label} accessibilityLabel={member.alias + " " + label}
      onChange={value => setDraft({ ...draft, [field]: value })} />)}
    <Text style={ui.hint}>观察开关用于接收没有 @ 的事件，默认仅观察，不自动创建新任务；订阅中的任务追问会按官方规则续接。</Text>
    {checked ? <Text style={ui.hint}>{checked}</Text> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Button ui={ui} title="检查连接" disabled={action.busy !== null} busy={action.busy === "check"} onPress={() => { void action.run("check", async () => {
        const result = await check({ setId, workspaceId: member.workspaceId, config: config() });
        setChecked("连接正常：@" + result.login + " · " + result.repository);
      }); }} />
      <Button ui={ui} title="保存监听配置" variant="primary" disabled={action.busy !== null} busy={action.busy === "save"} onPress={() => { void action.run("save", async () => {
        await save({ setId, workspaceId: member.workspaceId, config: config() }); await onSaved(); action.toast.show("GitHub 监听配置已保存", { variant: "success" });
      }); }} />
    </View>
  </View>;
}
export function GithubSettingsPanel({ set, ui, onSaved }: { set: WorkspaceSet; ui: Ui; onSaved(): Promise<void> }) {
  const readStatus = useRpc(githubStatusRpc);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => { try { setStatuses(await readStatus({ setId: set.id })); setError(null); } catch (error) { setError(errorMessage(error)); } }, [readStatus, set.id]);
  useEffect(() => { void refresh(); const timer = setInterval(() => { void refresh(); }, 15000); return () => clearInterval(timer); }, [refresh]);
  return <View style={{ gap: 12 }}>
    <Text style={ui.bodyStrong}>GitHub 仓库监听</Text>
    <Text style={ui.hint}>每个仓库分别监听，任务交给对应工作区。配置保存前会检查本地 origin、gh 身份及仓库权限。</Text>
    <Button ui={ui} title="刷新监听状态" icon="RefreshCw" onPress={() => { void refresh(); }} />
    {error ? <Notice ui={ui} message={error} danger /> : null}
    {set.members.map(member => <RepositoryForm key={member.workspaceId + JSON.stringify(member.github)} setId={set.id} member={member} ui={ui}
      status={statuses.find(status => status.workspaceId === member.workspaceId)} onSaved={async () => { await onSaved(); await refresh(); }} />)}
  </View>;
}
