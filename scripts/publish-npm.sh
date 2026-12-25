#!/usr/bin/env bash
# Release this package: tests, version bump, npm publish, git tag, push.
#
# npm access: NPM_PUBLISH_TOKEN when it is set, else your own `npm login`.
#
# Usage:
#   ./scripts/publish-npm.sh [--dry-run] [--no-bump] [patch|minor|major|<x.y.z>]
#
#   ./scripts/publish-npm.sh                 # bump the patch version, then publish
#   ./scripts/publish-npm.sh minor           # bump the minor version, then publish
#   ./scripts/publish-npm.sh 1.0.0           # set an explicit version, then publish
#   ./scripts/publish-npm.sh --dry-run       # rehearsal: bumps, packs, then UNDOES the bump
#   ./scripts/publish-npm.sh --no-bump       # publish package.json's version as-is
#
# The version bump is committed BEFORE the upload, so every published tarball
# corresponds to a commit. A dry run reverts its own bump on every exit path.
# With a bump, "## [Unreleased]" in CHANGELOG.md becomes the new version and date.
# After the upload it tags the commit and pushes branch and tag to origin.
#
# The token is never written into the repo and never printed: it lands only in a
# 0600 npmrc under a mktemp dir that is removed on every exit path.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REGISTRY_HOST="registry.npmjs.org"
DEFAULT_BUMP="patch"
RELEASE_BRANCH="master"
# The only paths a bump may touch.
VERSION_FILES=(package.json package-lock.json CHANGELOG.md)
UNRELEASED_HEADING="## [Unreleased]"

DRY_RUN=false
BUMP="$DEFAULT_BUMP"

usage() {
    echo "Usage: $0 [--dry-run] [--no-bump] [patch|minor|major|<x.y.z>]" >&2
    exit 1
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) DRY_RUN=true ;;
        --no-bump) BUMP="" ;;
        -h|--help) usage ;;
        -*) echo "unknown option: [$1]" >&2; usage ;;
        *) BUMP="$1" ;;
    esac
    shift
done

cd "$REPO_ROOT"

# `npm publish` refuses a dirty-tree surprise less loudly than we want to: an accidental
# publish of uncommitted bytes is unfixable (a version can never be re-published). It is
# also what makes the bump revert below safe -- there is nothing else to lose.
if [[ -n "$(git status --porcelain)" ]]; then
    echo "refusing to publish: working tree is dirty (commit or stash first)" >&2
    exit 1
fi

# A release that others cannot find in git is worse than a refused one.
if [[ "$DRY_RUN" == false ]]; then
    BRANCH="$(git symbolic-ref --quiet --short HEAD || true)"
    if [[ "$BRANCH" != "$RELEASE_BRANCH" ]]; then
        echo "refusing to publish: on [${BRANCH:-no branch}], releases are made from [$RELEASE_BRANCH]" >&2
        exit 1
    fi
    git fetch --quiet origin "$RELEASE_BRANCH"
    if ! git merge-base --is-ancestor FETCH_HEAD HEAD; then
        echo "refusing to publish: origin has newer commits. Run: git pull" >&2
        exit 1
    fi
fi

NPMRC_DIR=""
VERSION_BEFORE_BUMP=""
BUMP_COMMITTED=false

cleanup() {
    [[ -n "$NPMRC_DIR" ]] && rm -rf "$NPMRC_DIR"
    # An uncommitted bump is ours and only ours (the tree was clean), so undoing it on any
    # failure -- and on a completed dry run -- leaves the checkout exactly as we found it.
    if [[ -n "$VERSION_BEFORE_BUMP" && "$BUMP_COMMITTED" == false ]]; then
        git checkout -- "${VERSION_FILES[@]}"
        echo "reverted version bump; package.json stays at ${VERSION_BEFORE_BUMP}" >&2
    fi
}
trap cleanup EXIT

package_field() { node -p "require('./package.json').$1"; }

NAME="$(package_field name)"

if [[ -n "${NPM_PUBLISH_TOKEN:-}" ]]; then
    # NPM_CONFIG_USERCONFIG overrides ~/.npmrc for this process only, so the token never
    # touches the repo, the developer's home config, or the process's argv.
    NPMRC_DIR="$(mktemp -d)"
    NPMRC="$NPMRC_DIR/npmrc"
    (umask 077; printf '//%s/:_authToken=%s\n' "$REGISTRY_HOST" "$NPM_PUBLISH_TOKEN" > "$NPMRC")
    export NPM_CONFIG_USERCONFIG="$NPMRC"
fi
# Before the gates: a missing login should not cost a minute of tests first.
if [[ "$DRY_RUN" == false ]] && ! WHOAMI_ERROR="$(npm whoami 2>&1 >/dev/null)"; then
    AUTH_SOURCE="your npm login"
    FIX="Run: npm login"
    if [[ -n "${NPM_PUBLISH_TOKEN:-}" ]]; then
        AUTH_SOURCE="NPM_PUBLISH_TOKEN (it replaces your npm login)"
        FIX="Run: unset NPM_PUBLISH_TOKEN"
    fi
    echo "npm whoami failed, using ${AUTH_SOURCE}. npm says:" >&2
    echo "$WHOAMI_ERROR" >&2
    echo "${FIX}   (then run this script again)" >&2
    exit 1
fi

# The gates run BEFORE the bump: a broken bundle must fail HERE, not in a user's
# install, and failing before the bump keeps the tree untouched in the common case.
make typecheck
make build
make build-lib
npm run --silent test

if [[ -n "$BUMP" ]]; then
    VERSION_BEFORE_BUMP="$(package_field version)"
    # --no-git-tag-version: the commit and the tag are made below, around the upload.
    npm version "$BUMP" --no-git-tag-version >/dev/null
    NEW_HEADING="## [$(package_field version)] - $(date +%F)"
    # node, not sed: BSD and GNU sed differ on in-place edits and newlines.
    node -e '
        const fs = require("fs"), [from, to] = process.argv.slice(1);
        const text = fs.readFileSync("CHANGELOG.md", "utf8");
        if (text.includes(from)) fs.writeFileSync("CHANGELOG.md", text.replace(from, () => `${from}\n\n${to}`));
    ' "$UNRELEASED_HEADING" "$NEW_HEADING"
    echo "Bumped ${NAME}: ${VERSION_BEFORE_BUMP} -> $(package_field version) (${BUMP})"
fi

VERSION="$(package_field version)"
echo "Publishing ${NAME}@${VERSION} (dry-run=${DRY_RUN})"

# prepack builds dist/ticket.mjs + dist-lib/, so `npm publish` is self-contained.
if [[ "$DRY_RUN" == true ]]; then
    npm publish --dry-run --access public
    echo "Dry run complete -- nothing was uploaded."
    exit 0
fi

if [[ -n "$VERSION_BEFORE_BUMP" ]]; then
    git commit --quiet -m "release: v${VERSION}" -- "${VERSION_FILES[@]}"
    BUMP_COMMITTED=true
    echo "Committed release: v${VERSION}"
fi

if ! npm publish --access public; then
    echo "npm refused the upload; nothing is published or pushed. Fix what npm names above, then run:" >&2
    echo "  ./release-public-to-npm.sh --no-bump   # the version bump is committed already" >&2
    exit 1
fi
echo "Published ${NAME}@${VERSION}"

TAG="v${VERSION}"
if ! { git tag "$TAG" && git push --quiet --atomic origin "HEAD:${RELEASE_BRANCH}" "refs/tags/${TAG}"; }; then
    echo "${NAME}@${VERSION} IS on npm, but the git tag or push failed. Do not publish again. Run:" >&2
    echo "  git tag ${TAG}; git push origin ${RELEASE_BRANCH} ${TAG}" >&2
    exit 1
fi
echo "Pushed ${RELEASE_BRANCH} and ${TAG}. Done."
