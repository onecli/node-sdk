#!/usr/bin/env bash
# Prove that the packed package works for a real user.
#
#   pnpm check:package
#
# It builds, packs, checks what the tarball holds, installs it into an empty
# project, loads it with require and with import, and type-checks a small
# consumer file in four setups. Everything it makes is in a temp folder that
# is removed at the end.
set -euo pipefail

cd "$(dirname "$0")/.."
root=$PWD
name=@onecli-sh/sdk

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail() {
  echo "check-package: $1" >&2
  exit 1
}

# 1. Build and pack.
pnpm run build > /dev/null
mkdir "$tmp/pack"
pnpm pack --pack-destination "$tmp/pack" > /dev/null
tarball=$(find "$tmp/pack" -name '*.tgz')
[ -f "$tarball" ] || fail "pnpm pack made no single tarball"

# 2. The tarball holds package.json, README.md, LICENSE and lib/ only.
tar -tzf "$tarball" | sort > "$tmp/files.txt"
while IFS= read -r file; do
  case "$file" in
    package/package.json | package/README.md | package/LICENSE | package/lib/*) ;;
    *) fail "the tarball holds a file it must not: $file" ;;
  esac
done < "$tmp/files.txt"
for want in package.json README.md LICENSE lib/index.js lib/index.mjs lib/index.d.ts lib/index.d.mts; do
  grep -qxF "package/$want" "$tmp/files.txt" || fail "the tarball lacks $want"
done
echo "tarball: $(wc -l < "$tmp/files.txt" | tr -d ' ') files, all of them expected"

# The type files must name the lib that knows Symbol.asyncDispose, or a
# project with an older lib cannot check them.
for types in lib/index.d.ts lib/index.d.mts; do
  tar -xzOf "$tarball" "package/$types" > "$tmp/types-file"
  case "$(head -n 5 "$tmp/types-file")" in
    *'/// <reference lib="esnext.disposable" />'*) ;;
    *) fail "$types lacks the esnext.disposable lib reference" ;;
  esac
done
echo "types: both type files name the esnext.disposable lib"

# The versions of the type checker and the Node types this repo itself uses.
ts_version=$(node -p 'require("typescript/package.json").version')
node_types_version=$(node -p 'require("@types/node/package.json").version')

# 3. Install the tarball into two empty projects: one with the Node types, one without.
install() {
  local dir=$1
  shift
  mkdir "$dir"
  printf '{ "name": "consumer", "private": true }\n' > "$dir/package.json"
  (cd "$dir" && npm install --ignore-scripts --no-audit --no-fund --loglevel=error "$tarball" "typescript@$ts_version" "$@" > /dev/null)
}
install "$tmp/with-node-types" "@types/node@$node_types_version"
install "$tmp/no-node-types"
[ ! -e "$tmp/no-node-types/node_modules/@types/node" ] || fail "the project without Node types has them"

# 4. Load it both ways.
(
  cd "$tmp/with-node-types"
  node -e '
    const sdk = require("@onecli-sh/sdk");
    if (typeof sdk.OneCLI !== "function") throw new Error("require: OneCLI is not a function");
    if (typeof sdk.ConnectedAgent !== "function") throw new Error("require: ConnectedAgent is not a function");
  '
  node --input-type=module -e '
    const sdk = await import("@onecli-sh/sdk");
    if (typeof sdk.OneCLI !== "function") throw new Error("import: OneCLI is not a function");
    if (typeof sdk.ConnectedAgent !== "function") throw new Error("import: ConnectedAgent is not a function");
  '
  # Tools read a package's version this way. An exports map hides the file unless it lists it.
  node -e '
    const pkg = require("@onecli-sh/sdk/package.json");
    if (pkg.name !== "@onecli-sh/sdk" || typeof pkg.version !== "string") throw new Error("require: package.json is not readable");
  '
)
echo "load: require and import both give OneCLI and ConnectedAgent, and package.json can be read"

# 5. Type-check a consumer file, with the library's own types checked too.
consumer() {
  cat << 'EOF'
import { ConnectedAgent, OneCLI, OneCLIAgent, OneCLIApiError } from "@onecli-sh/sdk";
import type { CreatedAgent, CreatedOneUseConnectToken, Page, RequestOptions, Vault } from "@onecli-sh/sdk";

declare const key: string;
declare const credential: string;
declare const options: RequestOptions;

export const run = async (): Promise<string[]> => {
  const onecli = new OneCLI({ key, maxRetries: 2, onResponse: (info) => void info.requestId });
  const page: Page<Vault> = await onecli.vaults.list({ limit: 1 }, options);
  const token: CreatedOneUseConnectToken = await onecli.vaults.connectTokens.create("v1");
  // Code written for 4.0 typed the answer as CreatedAgent. It must still fit.
  const agent: CreatedAgent = await onecli.agents.create({ vaultId: "v1" });
  const me: OneCLIAgent = OneCLI.agent({ credential });
  const self = await me.status();
  try {
    await onecli.health();
  } catch (error) {
    if (error instanceof OneCLIApiError) return [error.code];
    throw error;
  }
  return [...page.data.map((vault) => vault.name), token.id, agent.id, self.vault.id];
};

// The sandbox flow, in a project whose own lib is plain ES2022.
export const sandbox = async (): Promise<string[]> => {
  const onecli = new OneCLI({ key });
  await using agent = await onecli.agents.create({ vaultName: "Production", ttlSeconds: 900 });
  const same: ConnectedAgent = agent;
  const env: Record<string, string> = same.env;
  return [agent.setupCommand, ...agent.allowHosts, agent.baseUrl("api.example.com"), String(Object.keys(env).length)];
};
EOF
}

# typecheck <project> <moduleResolution> <module> <lib> <types line> <files>
typecheck() {
  local dir=$1 resolution=$2 module=$3 lib=$4 types=$5 files=$6
  local config="$dir/tsconfig.$resolution.json"
  cat > "$config" << EOF
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "$module",
    "moduleResolution": "$resolution",
    "lib": $lib,
    $types
    "strict": true,
    "noEmit": true,
    "skipLibCheck": false
  },
  "files": $files
}
EOF
  (cd "$dir" && ./node_modules/.bin/tsc -p "$config") || fail "types: $(basename "$dir") with $resolution does not type-check"
  echo "types: $(basename "$dir"), $resolution: ok"
}

for dir in "$tmp/with-node-types" "$tmp/no-node-types"; do
  # The same file as an ES module and as a CommonJS module.
  consumer > "$dir/consumer.mts"
  consumer > "$dir/consumer.cts"
done

typecheck "$tmp/with-node-types" node16 node16 '["ES2022"]' '' '["consumer.mts", "consumer.cts"]'
typecheck "$tmp/with-node-types" bundler esnext '["ES2022"]' '' '["consumer.mts"]'
typecheck "$tmp/no-node-types" node16 node16 '["ES2022", "DOM"]' '"types": [],' '["consumer.mts", "consumer.cts"]'
typecheck "$tmp/no-node-types" bundler esnext '["ES2022", "DOM"]' '"types": [],' '["consumer.mts"]'

echo "check-package: ok ($name from $(basename "$tarball"), checked in $root)"
