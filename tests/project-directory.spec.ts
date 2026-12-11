import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { join, parse, posix, win32 } from "node:path";
import { homedir, tmpdir } from "node:os";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, rmdir } from "node:fs/promises";

afterEach(() => {
  vi.doUnmock("node:os");
  vi.doUnmock("node:path");
  vi.doUnmock("node:fs/promises");
  vi.resetModules();
});

async function host(platform: string, home: string, folders: Record<string, string[]>) {
  vi.resetModules();
  const paths = platform === "win32" ? win32 : posix;
  vi.doMock("node:os", () => ({ homedir: () => home, platform: () => platform }));
  vi.doMock("node:path", () => paths);
  vi.doMock("node:fs/promises", () => ({
    realpath: async (path: string) => {
      if (!(path in folders)) throw new Error("missing");
      return path;
    },
    stat: async (path: string) => {
      if (!(path in folders)) throw new Error("missing");
      return { isDirectory: () => true };
    },
    readdir: async (path: string) => folders[path].map(name => ({ name, isDirectory: () => true })),
  }));
  return (await import("../server/paseo/project-paths")).readProjectDirectory;
}

it("starts at the Windows drive root and offers accessible drives", async () => {
  const browse = await host("win32", "C:\\Users\\tester", {
    "C:\\": ["Users", "Projects"], "D:\\": ["Repos"], "C:\\Users\\tester": [], "D:\\Repos": [],
  });
  expect(await browse(undefined, true)).toMatchObject({
    path: "C:\\", parent: null, roots: ["C:\\", "D:\\"],
    directories: [{ name: "Projects", path: "C:\\Projects" }, { name: "Users", path: "C:\\Users" }],
  });
  expect(await browse("D:\\Repos", true)).toMatchObject({ path: "D:\\Repos", parent: "D:\\" });
});

it.each(["darwin", "linux"])("starts at / on %s and preserves native navigation and home expansion", async platform => {
  const browse = await host(platform, "/home/tester", {
    "/": ["home", "mnt"], "/home/tester": ["Projects"], "/home/tester/Projects": [],
  });
  expect(await browse(undefined, true)).toMatchObject({
    path: "/", parent: null, roots: ["/"], directories: [{ name: "home", path: "/home" }, { name: "mnt", path: "/mnt" }],
  });
  expect(await browse("~/Projects", true)).toMatchObject({ path: "/home/tester/Projects", parent: "/home/tester" });
  await expect(browse("relative/path", true)).rejects.toThrow("绝对");
});

it("keeps a Windows network share root available while browsing it", async () => {
  const browse = await host("win32", "C:\\Users\\tester", {
    "C:\\": [], "\\\\server\\share\\Repo": [],
  });
  expect(await browse("\\\\server\\share\\Repo", true)).toMatchObject({
    parent: "\\\\server\\share\\", roots: ["C:\\", "\\\\server\\share\\"],
  });
});

it("browses the actual host root with the native filesystem", async () => {
  const { readProjectDirectory } = await import("../server/paseo/project-paths");
  const root = await realpath(parse(homedir()).root);
  const result = await readProjectDirectory(undefined, true);
  expect(result.path).toBe(root);
  expect(result.parent).toBeNull();
  expect(result.roots).toContain(root);
  expect(result.directories.length).toBeGreaterThan(0);
});

it("creates one named directory under the selected host location", async () => {
  const { prepareProjectDirectory } = await import("../server/paseo/project-import");
  const location = await mkdtemp(join(tmpdir(), "paseo-project-import-"));
  const child = join(location, "订单服务");
  try {
    const created = await prepareProjectDirectory({ mode: "create", location, name: "订单服务" });
    expect(created.path).toBe(await realpath(child));
    expect(created.name).toBe("订单服务");
    await expect(prepareProjectDirectory({ mode: "create", location, name: "订单服务" })).rejects.toThrow("已存在");
    await expect(prepareProjectDirectory({ mode: "create", location, name: "../outside" })).rejects.toThrow("文件夹名称");
    expect(await readdir(location)).toEqual(["订单服务"]);
  } finally {
    await rmdir(child).catch(() => {});
    await rmdir(location);
  }
});

it("rejects unsafe clone inputs and leaves an existing destination untouched", async () => {
  const { prepareProjectDirectory } = await import("../server/paseo/project-import");
  const location = await mkdtemp(join(tmpdir(), "paseo-project-import-"));
  const existing = join(location, "repo");
  await mkdir(existing);
  try {
    await expect(prepareProjectDirectory({ mode: "clone", location, repository: "ext::echo repo" })).rejects.toThrow("仓库地址");
    await expect(prepareProjectDirectory({ mode: "clone", location, repository: "https://github.com/org/repo.git" })).rejects.toThrow("已存在");
    expect(await readdir(location)).toEqual(["repo"]);
  } finally {
    await rmdir(existing);
    await rmdir(location);
  }
});

it("clones a Git remote into a new folder on the selected host location", async () => {
  const { prepareProjectDirectory } = await import("../server/paseo/project-import");
  const fixture = await mkdtemp(join(tmpdir(), "paseo-project-clone-"));
  const remote = join(fixture, "remote.git");
  const location = join(fixture, "projects");
  const files: Record<string, string> = { "/demo.git/info/refs": "info/refs", "/demo.git/HEAD": "HEAD" };
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    const file = files[pathname];
    if (!file) { response.writeHead(404).end(); return; }
    void readFile(join(remote, file)).then(bytes => response.end(bytes), () => response.writeHead(404).end());
  });
  try {
    await mkdir(location);
    execFileSync("git", ["init", "--bare", remote], { windowsHide: true, stdio: "ignore" });
    execFileSync("git", ["-C", remote, "update-server-info"], { windowsHide: true, stdio: "ignore" });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const repository = `http://127.0.0.1:${port}/demo.git`;
    const result = await prepareProjectDirectory({ mode: "clone", location, repository });
    expect(result.path).toBe(await realpath(join(location, "demo")));
    expect(execFileSync("git", ["-C", result.path, "remote", "get-url", "origin"], {
      encoding: "utf8", windowsHide: true,
    }).trim()).toBe(repository);
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(fixture, { recursive: true, force: true });
  }
});
