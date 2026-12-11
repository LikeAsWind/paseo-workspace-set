export function projectPathKey(directory: string): string {
  if (!/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(directory)) return directory.replace(/\/+$/, "") || "/";
  return directory.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
