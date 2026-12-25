#!/usr/bin/env bash
# Releases this package to npm, for everyone: tests, version bump, publish, git tag, push.
# Once per machine first: npm login
#
#   ./release-public-to-npm.sh                 # patch bump, then publish
#   ./release-public-to-npm.sh minor           # or major, or an explicit x.y.z
#   ./release-public-to-npm.sh --dry-run       # rehearsal; uploads nothing
#
# A thin forwarder: every argument, the behavior, and the docs live in
# scripts/publish-npm.sh (and docs-internal/how-to-publish-to-npm.md).

set -euo pipefail

main() {
    local repo_root
    repo_root="$(cd "$(dirname "$0")" && pwd)"
    exec "${repo_root}/scripts/publish-npm.sh" "$@"
}

main "$@"
