---
id: tid_1237_e
title: "ticket <command> --help prints that command's help"
status: open
deps: []
links: []
created_iso: 2026-12-22T17:14:58Z
status_updated_iso: 2026-12-22T17:14:58Z
type: task
priority: 3
assignee: CC_WITH-nickolaykondratyev
created_from_dir: .
tags: [cli, help]
---

`ticket queue --help` fails with "Error: ticket '--help' not found", and `ticket next --help` and `ticket queued --help` ignore the flag and print the list. An agent that asks for help gets an error or data.

## Requirements
- `ticket <command> --help` (and `-h`) prints that command's part of the full CLI help and exits 0, for every command. It never runs the command.
- One source for the text: reuse the full CLI help, no second copy.
- A test covers every command in the list, so a new command cannot miss it.

