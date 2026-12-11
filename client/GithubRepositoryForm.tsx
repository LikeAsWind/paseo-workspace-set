import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { GithubInputSchema, GithubSettingsSchema } from "../shared/github";
import { checkGithubRpc, discoverGithubRpc, saveGithubRpc } from "../shared/rpc";
import type { WorkspaceMember } from "../shared/schema";
import { ContextHelp } from "./ContextHelp";
import { Button, Pill, SectionHeader, Switch, useAction, type Ui } from "./ui";

export function GithubRepositoryForm({
  setId,
  member,
  ui,
  onSaved,
}: {
  setId: string;
  member: WorkspaceMember;
  ui: Ui;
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

  return (
    <View style={{ gap: 14 }}>
      <View style={[ui.inset, { padding: 14, gap: 12 }]}>
        <SectionHeader ui={ui} title="仓库与连接" right={
          <ContextHelp ui={ui} title="仓库与连接说明"
            body={"从 origin 发现会读取工作区的 Git 远程地址并填入仓库。监听使用 GitHub CLI 已登录的账号，轮询间隔决定多久检查一次新事件。\n\n检查连接会验证仓库、账号及权限。点击保存后，配置才会应用到这个仓库。"} />
        } />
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
      </View>

      <View style={[ui.inset, { padding: 14, gap: 12 }]}>
        <SectionHeader ui={ui} title="接收范围" right={
          <ContextHelp ui={ui} title="接收范围说明"
            body={"启用监听后，允许名单中的账号可以通过 @ 监听账号明确发起任务。\n\nIssue、PR、评论和 CI 开关用来接收相应的未 @ 事件。接收到事件后，是否接单由当前策略决定。"} />
        } />
        <Switch
          ui={ui}
          value={draft.enabled}
          label="启用此仓库监听"
          accessibilityLabel={`${member.alias} 启用 GitHub 监听`}
          onChange={(enabled) => setDraft({ ...draft, enabled })}
        />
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
          <Text style={ui.hint}>用空格或逗号分隔。</Text>
        </View>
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
