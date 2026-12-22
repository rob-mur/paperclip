import { shellQuote } from "@paperclipai/adapter-utils/ssh";

export async function readCodexSshHostHome(input: {
  configuredHome?: string;
  run: (command: string) => Promise<{ stdout: string }>;
}): Promise<{ home: string; config: string; exists: boolean }> {
  const result = await input.run(`set -eu
native_codex_home=${input.configuredHome ? shellQuote(input.configuredHome) : '"${CODEX_HOME:-$HOME/.codex}"'}
case "$native_codex_home" in /*) ;; *) echo 'Remote CODEX_HOME must be absolute' >&2; exit 1 ;; esac
printf '%s' "$native_codex_home" | base64 | tr -d '\\r\\n'
printf '\\n'
if [ -e "$native_codex_home/config.toml" ]; then printf 'present\\n'; base64 < "$native_codex_home/config.toml"; else printf 'absent\\n'; fi`);
  const [encodedHome, status, ...encodedConfig] = result.stdout.split("\n");
  const home = Buffer.from(encodedHome ?? "", "base64").toString("utf8");
  if (!home.startsWith("/") || !["present", "absent"].includes(status ?? "")) throw new Error("Cannot read remote Codex configuration");
  return { home, config: Buffer.from(encodedConfig.join(""), "base64").toString("utf8"), exists: status === "present" };
}

export async function readCodexSshHostProfile(input: {
  home: string; profile: string; run: (command: string) => Promise<{ stdout: string }>;
}): Promise<string> {
  if (!/^[A-Za-z0-9_-]+$/.test(input.profile)) throw new Error("Invalid remote Codex profile");
  const result = await input.run(`set -eu
profile_file=${shellQuote(`${input.home}/${input.profile}.config.toml`)}
test -f "$profile_file" && test ! -L "$profile_file"
base64 < "$profile_file"`);
  return Buffer.from(result.stdout, "base64").toString("utf8");
}

const RUN_ENTRIES = ".paperclip-run-entries";

export function buildCodexSshHostRuntimeInstall(input: { home: string; assetDir: string }): string {
  const script = `set -eu
umask 077
native_codex_home=$1
run_home=$2
mkdir -p "$native_codex_home/sessions" "$run_home/skills"
for entry in "$native_codex_home"/* "$native_codex_home"/.[!.]* "$native_codex_home"/..?*; do
  [ -e "$entry" ] || [ -L "$entry" ] || continue
  name=\${entry##*/}
  case "$name" in config.toml|skills|.paperclip-*) continue ;; esac
  [ -e "$run_home/$name" ] || [ -L "$run_home/$name" ] || ln -s "$entry" "$run_home/$name"
done
for skill in "$native_codex_home/skills"/*; do
  [ -e "$skill" ] || continue
  name=\${skill##*/}
  [ -e "$run_home/skills/$name" ] || [ -L "$run_home/skills/$name" ] || ln -s "$skill" "$run_home/skills/$name"
done
ls -A "$run_home" > "$run_home/${RUN_ENTRIES}"
echo ${RUN_ENTRIES} >> "$run_home/${RUN_ENTRIES}"`;
  return `sh -c ${shellQuote(script)} -- ${shellQuote(input.home)} ${shellQuote(input.assetDir)}`;
}

export function buildCodexSshHostRuntimeCleanup(input: { home: string; assetDir: string }): string {
  const script = `set -eu
native_codex_home=$1
run_home=$2
if [ -f "$run_home/${RUN_ENTRIES}" ]; then
  for entry in "$run_home"/* "$run_home"/.[!.]* "$run_home"/..?*; do
    [ -e "$entry" ] && [ ! -L "$entry" ] || continue
    name=\${entry##*/}
    ! grep -Fqx -- "$name" "$run_home/${RUN_ENTRIES}" || continue
    [ -e "$native_codex_home/$name" ] || [ -L "$native_codex_home/$name" ] || mv -- "$entry" "$native_codex_home/$name"
  done
fi
rm -rf -- "$run_home"`;
  return `sh -c ${shellQuote(script)} -- ${shellQuote(input.home)} ${shellQuote(input.assetDir)}`;
}

export function withRemoteShellError(message: string, result: { stderr?: string; timedOut?: boolean }): string {
  const detail = result.timedOut ? "timed out" : (result.stderr ?? "").trim().split("\n").slice(-5).join("\n");
  return detail ? `${message}: ${detail}` : message;
}
