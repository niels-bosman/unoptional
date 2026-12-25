#!/usr/bin/env bash
set -euo pipefail

base=$(cd "$1" && pwd)
pr=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

app=$(echo "$pr"/test/open-source/.cache/bulletproof-react-*/apps/react-vite)
monorepo=$work/monorepo
mkdir -p "$monorepo"
ln -s "$app/node_modules" "$monorepo/node_modules"

for number in $(seq 10); do
	mkdir -p "$monorepo/apps/$number"
	cp -R "$app/src" "$app/tsconfig.json" "$app/package.json" "$monorepo/apps/$number"
done

compare() {
	local title=$1 folder=$2 runs=$3

	cd "$folder"
	hyperfine --warmup 1 --runs "$runs" --style basic --ignore-failure=1 --export-markdown "$work/table.md" \
		--prepare 'rm -rf node_modules/.cache/unoptional' \
		--command-name 'Before' "node '$base/src/cli.ts'" \
		--prepare 'rm -rf node_modules/.cache/unoptional' \
		--command-name 'This PR' "node '$pr/src/cli.ts'" \
		--prepare "node '$pr/src/cli.ts' || true" \
		--command-name 'This PR, when nothing changed' "node '$pr/src/cli.ts'" >&2

	printf '\n**%s**\n\n' "$title"
	cat "$work/table.md"
}

echo '### Speed'
compare 'One app' "$app" 8
compare 'Monorepo with 10 apps' "$monorepo" 4
printf '\nBoth versions ran on the same machine. A change smaller than the ± is noise.\n'
