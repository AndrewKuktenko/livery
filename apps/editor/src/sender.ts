import type { SendsFrom } from "@livery/contract";

/** The Brand's sender fields, as drafted (empty when unset). */
export interface ThemeSender {
  senderName?: string;
  senderAddress?: string;
  replyTo?: string;
}

/**
 * Who recipients see an email from, and where their replies go (docs/adr/0051, 0059).
 *
 * - Built-in sending sends from Livery's address for the Workspace (or its verified domain's),
 *   under the Brand's sender name or else the Workspace's, and replies go to the Brand's reply-to
 *   or sender address. With neither, they go to Livery's address, where no one reads them.
 * - The Workspace's own provider, or its app, sends from the Brand's sender name and address,
 *   and can't send without an address.
 */
export interface RealSender {
  /** The name inboxes show, if there is one. */
  name: string | undefined;
  /** The address it comes from; undefined while the Brand has none to give. */
  address: string | undefined;
  /** Where replies go when it isn't the From address. */
  replyTo: string | undefined;
  /** Built-in sending: replies would go to Livery's address, which no one reads. */
  repliesUnread: boolean;
  /** Sent through Livery, from Livery's own address rather than one of yours. */
  liveryAddress: boolean;
}

export function realSender(from: SendsFrom, theme: ThemeSender): RealSender {
  const name = theme.senderName?.trim() || undefined;
  const address = theme.senderAddress?.trim() || undefined;
  const replyTo = theme.replyTo?.trim() || undefined;
  if (from.method === "builtin" && from.address) {
    const replies = replyTo ?? address;
    return {
      name: name ?? from.defaultName ?? undefined,
      address: from.address,
      replyTo: replies && replies !== from.address ? replies : undefined,
      repliesUnread: !replies && !from.ownDomain,
      liveryAddress: !from.ownDomain,
    };
  }
  return {
    name,
    address,
    replyTo: replyTo && replyTo !== address ? replyTo : undefined,
    repliesUnread: false,
    liveryAddress: false,
  };
}

/** Whether something about who it's from needs fixing: no address to send from, or unread replies. */
export function senderNeedsFix(sender: RealSender): boolean {
  return !sender.address || sender.repliesUnread;
}

/** `"Name" <address>` as mail apps write it, or the address alone. */
export function fromLine(sender: RealSender): string | undefined {
  if (!sender.address) return undefined;
  return sender.name ? `${sender.name} <${sender.address}>` : sender.address;
}
