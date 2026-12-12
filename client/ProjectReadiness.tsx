import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { projectReadinessRpc } from "../shared/rpc";
import { Button, errorMessage, type Ui } from "./ui";

export function ProjectReadiness({ ui, path }: { ui: Ui; path: string }) {
  const check = useRpc(projectReadinessRpc);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ ready: boolean; message: string }>();
  useEffect(() => {
    let live = true;
    setResult(undefined);
    check({ path }).then(
      (value) => {
        if (live) setResult(value);
      },
      (error) => {
        if (live) setResult({ ready: false, message: errorMessage(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [path, check, revision]);
  return (
    <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <Text accessibilityLiveRegion="polite" style={[result?.ready === false ? ui.error : ui.hint, { flexShrink: 1 }]}>
        {result?.message ?? "检查 Git 仓库…"}
      </Text>
      {result?.ready === false ? (
        <Button ui={ui} size="sm" variant="ghost" title="重新检查" onPress={() => setRevision((r) => r + 1)} />
      ) : null}
    </View>
  );
}
