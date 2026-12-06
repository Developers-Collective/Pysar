// Adding, moving and deleting the items of one of an archive's lists from a
// view: its groups, players or banks. Each edit shows a toast that says how
// many items got new IDs and offers Undo. A delete of an item that others
// still use waits for the item that takes them over.

import { useRef, useState } from "react";
import type { ListEdited, ListEditResult } from "../../../shared/listEdits";
import { host } from "../../core/hostBridge";
import { errorToast, showToast } from "../notify/Toasts";
import { undoOf } from "../notify/undo";
import { addedToast, deletedToast, movedToast, type Noun } from "./listWords";

/** A view's host calls for the list it edits. */
export interface ListHost {
  add(): Promise<ListEditResult>;
  move(index: number, to: number, revision: number): Promise<ListEditResult>;

  /** Delete an item. heir is the ID of the item that takes over its users. */
  remove(index: number, heir: number | null, revision: number): Promise<ListEditResult>;
}

/**
 * Return the host calls that edit one of an archive's lists. kind names the
 * list's items in the calls, like "Group" for desktop.addGroup.
 */
export function listHostOf(archiveId: string, kind: "Group" | "Player" | "Bank"): ListHost {
  return {
    add: () => host(`add${kind}`, archiveId),
    move: (index, to, revision) => host(`move${kind}`, archiveId, index, to, revision),
    remove: (index, heir, revision) => host(`delete${kind}`, archiveId, index, heir, revision),
  };
}

/** A delete that waits for the item that takes over the deleted one's users. */
export interface PendingDelete {
  index: number;

  /** How many items still use it, like the sounds of a player. */
  users: number;
}

/** What a view's list offers: its edits and the delete that waits. */
export interface ListEdits {
  busy: boolean;
  add(): void;

  /** Move an item to another ID. A move to its own ID does nothing. */
  move(index: number, to: number): void;
  remove(index: number): void;
  pending: PendingDelete | null;

  /** Make the pending delete. The item with the ID heir gets its users. */
  confirm(heir: number): void;
  cancel(): void;
}

/** The list a view edits and what the view does after an edit. */
export interface ListEditOptions {
  archiveId: string;
  names: Noun;

  /** The archive's edit revision the list shows, or null before it loads. */
  revision: number | null;

  /** How many items the archive has, hidden ones included. */
  total: number;
  host: ListHost;

  /** Select the item that an edit leaves the user on. */
  onSelect(index: number): void;

  /** Select a new item and start naming it. */
  onAdded(index: number): void;
}

/** Wire a view's list to its host calls, toasts and Undo. */
export function useListEdits(options: ListEditOptions): ListEdits {
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingDelete | null>(null);

  // The calls read the latest list through this ref, also after an await.
  const latest = useRef(options);
  latest.current = options;

  // Run one edit at a time. An answer with an error shows as a toast unless
  // refused takes it.
  async function run(
    send: (revision: number) => Promise<ListEditResult>,
    done: (edited: ListEdited) => void,
    refused?: (inUse: number) => void,
  ): Promise<void> {
    const { revision } = latest.current;
    if (busy || revision === null) {
      return;
    }

    setBusy(true);
    try {
      const answer = await send(revision);
      if (!("error" in answer)) {
        done(answer);
      } else if (answer.inUse && refused) {
        refused(answer.inUse);
      } else {
        showToast(errorToast(answer));
      }
    } catch (reason) {
      showToast(errorToast(reason));
    } finally {
      setBusy(false);
    }
  }

  function toast(text: string, edited: ListEdited): void {
    showToast({ text, undo: undoOf(latest.current.archiveId, edited.undo) });
  }

  function deleted(select: number, edited: ListEdited): void {
    latest.current.onSelect(select);
    toast(deletedToast(edited.label, edited.renumbered, latest.current.names), edited);
  }

  function add(): void {
    void run(
      () => latest.current.host.add(),
      edited => {
        if (edited.index !== null) {
          latest.current.onAdded(edited.index);
        }

        toast(addedToast(edited.label, latest.current.names), edited);
      },
    );
  }

  function move(index: number, to: number): void {
    if (to === index || to < 0 || to >= latest.current.total) {
      return;
    }

    void run(
      revision => latest.current.host.move(index, to, revision),
      edited => {
        latest.current.onSelect(to);
        toast(movedToast(edited.label, to, edited.renumbered, latest.current.names), edited);
      },
    );
  }

  function remove(index: number): void {
    // The item after a deleted one takes its place. After the last item, the
    // one before it does. Read the total once the delete is done.
    const afterDelete = (edited: ListEdited): void => {
      const last = index >= latest.current.total - 1;
      deleted(last ? Math.max(0, index - 1) : index, edited);
    };

    void run(
      revision => latest.current.host.remove(index, null, revision),
      afterDelete,
      users => setPending({ index, users }),
    );
  }

  function confirm(heir: number): void {
    const waiting = pending;
    if (!waiting) {
      return;
    }

    setPending(null);

    // The heir is selected. Its ID is one lower when it came after the
    // deleted item.
    const selected = heir > waiting.index ? heir - 1 : heir;
    void run(
      revision => latest.current.host.remove(waiting.index, heir, revision),
      edited => deleted(selected, edited),
    );
  }

  function cancel(): void {
    setPending(null);
  }

  return { busy, pending, add, move, remove, confirm, cancel };
}
