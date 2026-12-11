import { usePaseo, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { parseGitRemoteLocation } from "@getpaseo/protocol/git-remote";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { projectPathKey } from "../shared/project-path";
import { cloneProjectDirectory, createProjectDirectoryRpc, projectDirectoryRpc, searchProjectRepositoriesRpc, suggestProjectDirectoriesRpc } from "../shared/rpc";
import { Button, Glyph, Notice, Press, errorMessage, useAction, type Ui } from "./ui";

type Choice = { name: string; path: string; detail?: string };
type Directory = Choice & { parent: string | null };
type CloneRequest = { repository: string; location: string };
type PickerAction = ReturnType<typeof useAction>;

const MODES = [
  { id: "existing", label: "已有目录", icon: "Folder" },
  { id: "clone", label: "克隆仓库", icon: "Github" },
  { id: "create", label: "新建文件夹", icon: "FolderPlus" },
] as const;
type Mode = typeof MODES[number]["id"];
const PAGE_SIZE = 12;

export function ProjectDirectoryPicker({ ui, initialPath, action, onAdd, onBack }: {
  ui: Ui;
  initialPath?: string;
  action: PickerAction;
  onAdd(directory: Directory): void;
  onBack(): void;
}) {
  const paseo = usePaseo();
  const readDirectory = useRpc(projectDirectoryRpc);
  const suggestDirectories = useRpc(suggestProjectDirectoriesRpc);
  const searchRepositories = useRpc(searchProjectRepositoriesRpc);
  const createDirectory = useRpc(createProjectDirectoryRpc);
  const [mode, setMode] = useState<Mode>("existing");
  const [browsing, setBrowsing] = useState(false);
  const [projects, setProjects] = useState<Choice[]>([]);
  const [folderQuery, setFolderQuery] = useState("");
  const [repoQuery, setRepoQuery] = useState("");
  const [selection, setSelection] = useState<string>();
  const [name, setName] = useState("");
  const [location, setLocation] = useState(initialPath ?? "~");
  const [clone, setClone] = useState<CloneRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = (mode === "clone" ? repoQuery : folderQuery).trim();
  const lookupKey = `${mode}:${query}`;
  const [lookup, setLookup] = useState<{ key: string; choices: Choice[]; error?: string }>();
  const [limit, setLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    let active = true;
    void paseo.projects.list().then(({ projects }) => {
      if (active) setProjects(projects.map(project => ({ name: project.projectDisplayName, path: project.projectRootPath })));
    }).catch(() => {});
    return () => { active = false; };
  }, [paseo]);

  const typedPath = mode === "existing" && /^(?:\/|~(?:[\\/]|$)|\\\\|[a-z]:[\\/])/i.test(query);
  const typedRemote = mode === "clone" && (parseGitRemoteLocation(query) !== null || /^[\w.-]+\/[\w.-]+$/.test(query));
  const lookUp = !browsing && (mode === "existing" ? !!query : mode === "clone" && !typedRemote);
  useEffect(() => {
    if (!lookUp) return;
    let active = true;
    const timer = setTimeout(() => {
      const request = mode === "clone" ? searchRepositories({ query }) : suggestDirectories({ query });
      void request.then(choices => {
        if (active) setLookup({ key: lookupKey, choices });
      }).catch(cause => {
        if (active) setLookup({ key: lookupKey, choices: [], error: errorMessage(cause) });
      });
    }, 200);
    return () => { clearTimeout(timer); active = false; };
  }, [lookUp, lookupKey, mode, query, searchRepositories, suggestDirectories]);

  const matching = lookup?.key === lookupKey ? lookup : undefined;
  const searchKey = query.replace(/\\/g, "/").toLowerCase();
  const options = mode === "existing" ? [
    ...(typedPath ? [{ name: "使用此路径", path: query }] : []),
    ...projects.filter(project => project.name.toLowerCase().includes(searchKey) || project.path.replace(/\\/g, "/").toLowerCase().includes(searchKey)),
    ...(matching?.choices ?? []),
  ] : typedRemote ? [{ name: "使用此仓库地址", path: query }] : matching?.choices ?? [];
  const seen = new Set<string>();
  const choices = options.filter(item => {
    const key = projectPathKey(item.path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const selected = choices.find(item => item.path === selection) ?? choices[0];
  const busy = !!action.busy || !!clone;
  const submit = () => {
    if (busy) return;
    setError(null);
    if (mode === "clone") {
      if (selected && location.trim()) setClone({ repository: selected.path, location: location.trim() });
      return;
    }
    if (mode === "existing" && selected) {
      void action.run("add", async () => onAdd(await readDirectory({ path: selected.path })));
    } else if (mode === "create" && name.trim() && location.trim()) {
      void action.run("add", async () => onAdd(await createDirectory({ location, name })));
    }
  };

  if (browsing) return <FolderBrowser ui={ui} action={action}
    initialPath={mode === "existing" ? initialPath : location === "~" ? undefined : location}
    onBack={() => setBrowsing(false)} onSelect={directory => {
      if (mode === "existing") onAdd(directory);
      else { setLocation(directory.path); setBrowsing(false); }
    }} />;

  const editingLocation = mode !== "existing";
  const canSubmit = mode === "create" ? !!name.trim() : !!selected;
  return <>
    <View style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 12, backgroundColor: ui.c.surface2 }}>
      {MODES.map(tab => <Button key={tab.id} ui={ui} title={tab.label} icon={tab.icon} size="sm"
        variant={tab.id === mode ? "secondary" : "ghost"} style={{ flex: 1, minWidth: 0 }} disabled={busy}
        onPress={() => { setMode(tab.id); setSelection(undefined); setLimit(PAGE_SIZE); setError(null); }} />)}
    </View>

    {mode === "create" ? <View style={{ gap: 6 }}>
      <Text style={ui.label}>名称</Text>
      <TextInput style={ui.input} accessibilityLabel="文件夹名称" placeholder="my-project"
        placeholderTextColor={ui.c.foregroundMuted} editable={!busy} value={name} onChangeText={setName} onSubmitEditing={submit} />
    </View> : <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput style={[ui.input, { flex: 1, minWidth: 0 }]}
          accessibilityLabel={mode === "existing" ? "搜索目录或输入路径" : "搜索 GitHub 或粘贴 Git 地址"}
          placeholder={mode === "existing" ? "搜索目录或输入路径" : "搜索 GitHub 或粘贴 Git 地址"}
          placeholderTextColor={ui.c.foregroundMuted} autoCapitalize="none" autoCorrect={false} editable={!busy}
          value={mode === "existing" ? folderQuery : repoQuery} onChangeText={value => {
            if (mode === "existing") setFolderQuery(value); else setRepoQuery(value);
            setSelection(undefined); setLimit(PAGE_SIZE); setError(null);
          }} onSubmitEditing={submit} />
        {mode === "existing" ? <Button ui={ui} title="浏览" icon="FolderOpen" disabled={busy}
          onPress={() => setBrowsing(true)} /> : null}
      </View>
      <View style={[ui.inset, { padding: 4 }]}>
        {choices.slice(0, limit).map(choice => <Press key={choice.path} ui={ui} role="button" label={choice.name}
          state={{ selected: choice.path === selected?.path }} disabled={busy} onPress={() => setSelection(choice.path)}
          style={{ flexDirection: "row", alignItems: "center", padding: 9, gap: 10, borderRadius: 6,
            backgroundColor: choice.path === selected?.path ? ui.c.surface2 : undefined }}>
          <Glyph name={mode === "existing" ? "Folder" : "Github"} size={16} color={ui.c.foregroundMuted} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={1} style={ui.body}>{choice.name}</Text>
            <Text numberOfLines={1} ellipsizeMode="middle" style={ui.hint}>{choice.detail || choice.path}</Text>
          </View>
          {choice.path === selected?.path ? <Glyph name="Check" size={15} color={ui.c.accent} /> : null}
        </Press>)}
        {choices.length > limit ? <Button ui={ui} title="显示更多" variant="ghost" disabled={busy}
          onPress={() => setLimit(value => value + PAGE_SIZE)} /> : null}
        {!choices.length ? <Text style={[matching?.error ? ui.error : ui.hint, { padding: 8 }]}>
          {matching?.error ?? (lookUp && !matching ? "正在搜索…" : mode === "existing" ? "没有匹配的目录，可浏览主机目录。" : "没有匹配的仓库，可粘贴 Git 地址。")}
        </Text> : null}
      </View>
    </>}

    {editingLocation ? <View style={{ gap: 6 }}>
      <Text style={ui.label}>位置</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput style={[ui.input, { flex: 1, minWidth: 0 }]} accessibilityLabel="主机上的保存位置"
          autoCapitalize="none" autoCorrect={false} editable={!busy} value={location} onChangeText={setLocation} />
        <Button ui={ui} title="浏览" icon="FolderOpen" disabled={busy} onPress={() => setBrowsing(true)} />
      </View>
    </View> : null}

    {error ? <Text accessibilityLiveRegion="polite" style={ui.error}>{error}</Text> : null}
    {clone ? <CloneTask input={clone} onDirectory={directory => {
      setClone(null);
      void action.run("add", async () => onAdd(directory));
    }} onError={message => { setClone(null); setError(message); }} /> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
      <Button ui={ui} title={clone ? "取消克隆" : "返回"} variant="ghost" disabled={!!action.busy}
        onPress={() => { if (clone) setClone(null); else onBack(); }} />
      <Button ui={ui} title={mode === "clone" ? "克隆并添加" : mode === "create" ? "创建并添加" : "添加此目录"}
        icon={mode === "clone" ? "GitBranch" : "FolderPlus"} variant="primary" busy={busy}
        disabled={!canSubmit || (editingLocation && !location.trim())} onPress={submit} />
    </View>
  </>;
}

function CloneTask({ input, onDirectory, onError }: {
  input: CloneRequest; onDirectory(directory: Directory): void; onError(message: string): void;
}) {
  const state = useSubscription(cloneProjectDirectory, input, onDirectory);
  useEffect(() => {
    if (state.status === "error") onError(state.error.message);
    if (state.status === "closed") onError("克隆未返回目录，请检查目标位置后重试。");
  }, [state, onError]);
  return null;
}

function FolderBrowser({ ui, initialPath, action, onSelect, onBack }: {
  ui: Ui; initialPath?: string; action: PickerAction; onSelect(directory: Directory): void; onBack(): void;
}) {
  const readDirectory = useRpc(projectDirectoryRpc);
  const [view, setView] = useState<Awaited<ReturnType<typeof readDirectory>>>();
  const [path, setPath] = useState(initialPath ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const load = useCallback(async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await readDirectory({ path: target, browse: true });
      setView(result);
      setPath(result.path);
      setLimit(PAGE_SIZE);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setLoading(false); }
  }, [readDirectory]);
  useEffect(() => { void load(initialPath); }, [initialPath, load]);
  const busy = loading || !!action.busy;
  const target = path.trim();
  return <>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <TextInput style={[ui.input, { flex: 1, minWidth: 0 }]} accessibilityLabel="主机目录路径"
        placeholder="输入绝对路径或 ~/目录" placeholderTextColor={ui.c.foregroundMuted} value={path}
        onChangeText={setPath} editable={!busy} onSubmitEditing={() => { if (!busy && target) void load(target); }} />
      <Button ui={ui} title="转到" disabled={!target || busy} onPress={() => load(target)} />
    </View>
    {error ? <Text accessibilityLiveRegion="polite" style={ui.error}>{error}</Text> : null}
    {loading ? <Notice ui={ui} icon="spinner" message="正在读取目录…" /> : view ? <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {view.roots.map(root => <Button key={root} ui={ui} title={root} size="sm" icon="HardDrive" variant="ghost"
          disabled={busy} onPress={() => load(root)} />)}
      </View>
      <View style={[ui.inset, { padding: 6, gap: 3 }]}>
        {view.parent ? <Button ui={ui} title="上一级" icon="ArrowUp" variant="ghost" disabled={busy} onPress={() => load(view.parent!)} /> : null}
        {view.directories.length === 0 ? <Text style={[ui.hint, { padding: 8 }]}>此目录没有子目录。</Text> : null}
        {view.directories.slice(0, limit).map(folder => <Press key={folder.path} ui={ui} role="button" label={`进入 ${folder.name}`}
          disabled={busy} onPress={() => load(folder.path)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 34, paddingHorizontal: 8, borderRadius: 6 }}>
          <Glyph name="Folder" size={15} color={ui.c.accent} />
          <Text numberOfLines={1} style={[ui.body, { flex: 1 }]}>{folder.name}</Text>
          <Glyph name="ChevronRight" size={14} color={ui.c.foregroundMuted} />
        </Press>)}
        {view.directories.length > limit ? <Button ui={ui} title="显示更多目录" variant="ghost" disabled={busy}
          onPress={() => setLimit(value => value + PAGE_SIZE)} /> : null}
      </View>
    </> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
      <Button ui={ui} title="返回" variant="ghost" disabled={!!action.busy} onPress={onBack} />
      <Button ui={ui} title="选择此目录" icon="Folder" variant="primary" disabled={!target || loading}
        busy={action.busy === "add"} onPress={() => action.run("add", async () => onSelect(await readDirectory({ path: target })))} />
    </View>
  </>;
}
