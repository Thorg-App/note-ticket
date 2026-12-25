import { TicketStore, TicketsDirectory } from "../core/ticket-store.js";
import { CliError } from "./cli-error.js";

/** Stderr wording of bash `init_tickets_dir`, which several BDD scenarios assert. */
const NO_GIT_REPO_MESSAGE = "not inside a git repository";
const NO_GIT_REPO_HINT = "Run inside a git repo";
const NO_TICKETS_YET_HINT = "The tickets repo has no tickets yet: `ticket sync` brings in the others', `ticket create` makes the first";

/**
 * Opens the tickets directory (where it is: `TicketsDirectory`), mirroring bash
 * `init_tickets_dir`: the directory must
 * already exist for every command except `create`, which is the only entry in bash's
 * `WRITE_COMMANDS`, and `sync` in a tickets repo (no bash original).
 */
export class StoreResolver {
    private openedStore: TicketStore | undefined;

    /** The store the command opened, `undefined` before that. */
    get opened(): TicketStore | undefined {
        return this.openedStore;
    }

    /**
     * @throws CliError when there is no repo to read, or no tickets directory in it.
     * @throws TicketConfigError / FileSystemError for a broken config or a missing tickets repo (`main.ts` renders both).
     */
    forReadCommand(): TicketStore {
        return this.existingStore();
    }

    /**
     * A mutating command other than `create` (`status`, `dep`, `link`, `add-note`, …).
     *
     * WHY a separate name when the rule is identical to a read's: that the two coincide is
     * bash's decision, not an identity. `create` alone is in `WRITE_COMMANDS`, so "it is a
     * write, therefore it may create the directory" is precisely the wrong inference, and a
     * caller reading `forReadCommand()` in a write command would be right to fix it.
     *
     * @throws CliError when there is no repo, or no tickets directory in it.
     */
    forWriteCommand(): TicketStore {
        return this.existingStore();
    }

    /**
     * `sync`. In a tickets repo it may create the tickets directory. WHY: git keeps no empty directory,
     * so a clone made before the first ticket has none, and only a sync can bring the tickets in.
     *
     * @throws CliError when there is no repo, or no tickets directory in one that no `tickets_repo` names.
     */
    forSyncCommand(): TicketStore {
        const store = StoreResolver.store();
        return store.isInTicketsRepo ? this.openCreating(store) : this.existingStore();
    }

    /**
     * `create`: may create the tickets directory (bash `ensure_dir`).
     *
     * Bash calls `ensure_dir` BEFORE parsing arguments, so even a rejected `create` leaves
     * the directory behind; keeping the mkdir in the resolver reproduces that ordering.
     *
     * @throws CliError when there is no repo to create it in.
     */
    forCreateCommand(): TicketStore {
        return this.openCreating(StoreResolver.store());
    }

    private openCreating(store: TicketStore): TicketStore {
        store.ensureDir();
        this.openedStore = store;
        return store;
    }

    private existingStore(): TicketStore {
        const store = StoreResolver.store();
        if (!store.exists()) {
            throw new CliError(
                `tickets directory '${store.ticketsDir}' does not exist`,
                store.isInTicketsRepo ? [NO_TICKETS_YET_HINT] : [],
            );
        }
        this.openedStore = store;
        return store;
    }

    private static store(): TicketStore {
        const resolution = TicketsDirectory.resolve();
        if (resolution.kind === "no-git-repo") {
            throw new CliError(NO_GIT_REPO_MESSAGE, [NO_GIT_REPO_HINT]);
        }
        return TicketStore.at(resolution);
    }
}
