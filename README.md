# note-ticket

A git-backed ticket tracker whose tickets are plain markdown files with YAML frontmatter,
stored at `<git-repo-root>/_tickets` (or one shared store for nested repos, via a config file).
It ships two surfaces:

- **[`ticket` — the CLI](docs/cli.md)** — create, list, query and graph tickets from a shell.
- **[`note-ticket` — the npm library](docs/npm-library.md)** — the same operations as a typed
  `TicketManager` API, for tools that would otherwise shell out.

Both write byte-identical files, so a repo can be driven by either or both.

```bash
ticket create "Rework the importer" --tags backend
ticket ls
ticket query 'select(.status == "open")'
```

```typescript
import { FileTicketManager } from "note-ticket";

const manager = FileTicketManager.forRepository();
const ticket = manager.create({ title: "Rework the importer", tags: "backend" });
manager.setStatus(ticket.id, "in_progress");
```

## Install

```bash
# npm — the library, and the `ticket` CLI on your bin path
npm install note-ticket

# From a git checkout (auto-rebuilds on git pull)
git clone <repo> && cd note-ticket && ln -s "$PWD/ticket" ~/.local/bin/ticket
```

To share one tickets repo with your team: clone it, then `ticket use-repo <clone>`
([docs/cli.md](docs/cli.md#one-tickets-repo-for-many-folders-tickets_repo)).

npm is the only place this package is published; there is no Homebrew, AUR or other
distro package.

The CLI needs **node** and **git** at runtime (plus a POSIX shell for the launcher); **jq** only
for `ticket query <jq-filter>`; **curl** for short ids from `ticket create` (without it: random ids
and a warning). Details, and what needs npm when, are in
[docs/cli.md](docs/cli.md#requirements).

## Documentation

| Document | Contents |
|---|---|
| [docs/cli.md](docs/cli.md) | Full CLI reference: commands, ids, dependency graph, errors, scripting. |
| [docs/npm-library.md](docs/npm-library.md) | Library API: `TicketManager`, `Ticket`, `DepGraph`, the error types, and the guarantees. |
| [CHANGELOG.md](CHANGELOG.md) | Release history. |

## License

[Thorg Core License, Version 1.0](LICENSE.md) (ThorgCL-1.0). Portions derived from
[wedow/ticket](https://github.com/wedow/ticket) under MIT — see
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
