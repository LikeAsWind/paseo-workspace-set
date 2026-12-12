import { execFileSync } from "node:child_process";

export function initRepository(cwd: string) {
  const run = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { windowsHide: true });
  run("init", "-b", "main");
  run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "--allow-empty", "-m", "Initial commit");
}
