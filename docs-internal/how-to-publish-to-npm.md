# How to publish `note-ticket` to npm

The package publishes two surfaces from one tarball: the CLI bin (`dist/ticket.mjs`, linked
as `ticket`) and the library entry (`dist-lib/index.js` + `.d.ts`). `prepack` builds both, so
publishing needs no manual build step — but `scripts/publish-npm.sh` runs the gates
first anyway.

## Release

```bash
npm login                                # once per machine
./release-public-to-npm.sh --dry-run     # tests and packs; uploads nothing, changes nothing
./release-public-to-npm.sh               # patch release; or: minor, major, 1.4.2
```

Run it on `master` with a clean tree. It forwards to `scripts/publish-npm.sh`, which:

1. refuses a dirty tree, another branch, or an `origin` with newer commits (a published version can never be
   published again),
2. checks the npm login. With `NPM_PUBLISH_TOKEN` in the environment (an npm token with publish rights) it uses
   that token instead, through a `0600` npmrc that is deleted on exit. Never put the token in a file or a command line,
3. runs `make typecheck build build-lib` and `npm test`,
4. bumps the version, dates the `## [Unreleased]` section of `CHANGELOG.md`, and commits `release: v<version>`,
5. publishes. npm may ask for your one-time code,
6. tags `v<version>` and pushes `master` and the tag. The tag starts `.github/workflows/release.yml`, which only
   creates the GitHub release.

A failure before the commit takes the bump back. A refused upload keeps the bump commit: run again with `--no-bump`.

## What ships

`npm pack --dry-run` to see it. `package.json` `files` ships `dist-lib/`,
`dist/ticket.mjs`, `docs/`, `CHANGELOG.md`, `THIRD_PARTY_LICENSES.md`; npm always adds
`README.md`, `LICENSE.md` and `package.json`. **No `src/`, no `ticket` launcher** — an
npm install runs the prebuilt bundle directly via the `bin` entry, and never builds.

## Verify after publishing

```bash
cd "$(mktemp -d)" && npm install note-ticket
npx ticket help
node -e "import('note-ticket').then(m => console.log(Object.keys(m)))"
```

## Notes

- Mistakes: `npm unpublish note-ticket@<version>` works only within 72 hours and only if
  nothing depends on it. Prefer `npm deprecate` + a fixed patch release.
