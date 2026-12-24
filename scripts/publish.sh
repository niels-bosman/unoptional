#!/usr/bin/env bash
set -euo pipefail

cd "$1"
version=$(node -p 'require("./unoptional/package.json").version')

is_published() {
	[ "$(npm view "unoptional@$version-$1" version --prefer-online 2>/dev/null)" = "$version-$1" ]
}

systems=(*-*)

for system in "${systems[@]}"; do
	is_published "$system" || npm publish "./$system" --tag "$system"
done

for system in "${systems[@]}"; do
	until is_published "$system"; do
		echo "Waiting until npm shows $version-$system"
		sleep 15
	done
done

npm publish ./unoptional
