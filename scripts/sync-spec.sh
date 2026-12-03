#!/usr/bin/env bash
# Copy the v2 API spec from a onecli-cloud checkout and regenerate the types.
#
#   pnpm sync:spec                      # from ../onecli-cloud at origin/main
#   pnpm sync:spec <cloud dir> <ref>    # another checkout or ref
#   CHECK=1 pnpm sync:spec ...          # change nothing, exit 1 when out of date
set -euo pipefail

cloud=${1:-../onecli-cloud}
ref=${2:-origin/main}
spec=packages/api/openapi/v2.json

git -C "$cloud" fetch --quiet origin
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$cloud" show "$ref:$spec" > "$tmp/v2.json"

if [ "${CHECK:-}" = "1" ]; then
  pnpm exec openapi-typescript "$tmp/v2.json" -o "$tmp/openapi.ts" > /dev/null
  if cmp -s "$tmp/v2.json" openapi/v2.json && cmp -s "$tmp/openapi.ts" src/v2/openapi.ts; then
    echo "openapi/v2.json and src/v2/openapi.ts match $ref"
    exit 0
  fi
  echo "out of date with $ref: run pnpm sync:spec $cloud $ref"
  exit 1
fi

cp "$tmp/v2.json" openapi/v2.json
pnpm run gen:types > /dev/null
git status --short openapi/v2.json src/v2/openapi.ts
