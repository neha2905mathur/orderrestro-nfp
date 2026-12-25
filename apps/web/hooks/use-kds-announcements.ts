"use client";

// Screen-reader announcements for the Kitchen Display. The board itself is a
// 20 s polling feed (hooks/use-kds.ts); marking it live would re-announce every
// ticket on each poll. Instead one persistent, always-mounted polite region
// receives short, deduplicated messages for real changes only:
//   - a new ticket arriving
//   - a ticket moving to a new status
//   - a pending incoming order that needs a decision (assertive, in its own
//     region so it is not lost among routine status chatter)
// The dedupe key is (ticketId, status) so the socket event and the subsequent
// query refetch cannot both announce the same transition.
import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { resolveWsUrl } from "@/lib/ws-url";
import type { Translate } from "@/lib/i18n/context";
import { formatTicketAnnouncement } from "@/lib/kds-announcements";
import type { KotTicket } from "./use-kds";

export interface KdsAnnouncement {
  /** Polite: routine ticket progress. Assertive: needs a decision now. */
  polite: string;
  assertive: string;
}

export function useKdsAnnouncements(
  branchId: string | null,
  tickets: KotTicket[] | undefined,
  t: Translate,
): KdsAnnouncement {
  const [announcement, setAnnouncement] = useState<KdsAnnouncement>({
    polite: "",
    assertive: "",
  });
  // Last status we announced for each ticket, so a refetch never repeats it.
  const seen = useRef<Map<string, string>>(new Map());
  const lastIncoming = useRef<string | null>(null);

  // Diff the polled ticket list: catches status changes made on another
  // terminal even if this terminal's socket dropped the event.
  useEffect(() => {
    if (!tickets) return;
    const messages: string[] = [];
    for (const ticket of tickets) {
      const previous = seen.current.get(ticket.id);
      if (previous === ticket.status) continue;
      seen.current.set(ticket.id, ticket.status);
      // Do not announce the initial population of the board on page load.
      if (previous === undefined) continue;
      messages.push(
        formatTicketAnnouncement(
          {
            id: ticket.id,
            orderNumber: ticket.order.orderNumber,
            status: ticket.status,
            tableNumber: ticket.order.table?.number ?? null,
          },
          t,
        ),
      );
    }
    if (messages.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- functional updater is safe here
      setAnnouncement((a) => ({ ...a, polite: messages[messages.length - 1] }));
    }
  }, [tickets, t]);

  // Socket events cover tickets that appear between polls and pending orders
  // that have no ticket yet.
  useEffect(() => {
    if (!branchId) return;
    const socket = io(resolveWsUrl(), { query: { branchId }, withCredentials: true });
    socket.on(
      "kot.created",
      (payload: { id?: string; orderNumber?: string } | undefined) => {
        if (!payload?.id) return;
        const id = payload.id;
        if (seen.current.has(id)) return;
        seen.current.set(id, "NEW");
        setAnnouncement((a) => ({
          ...a,
          polite: t("New ticket #{number}", {
            number: payload.orderNumber ?? id.slice(-6),
          }),
        }));
      },
    );
    socket.on(
      "order.created",
      (payload: {
        id?: string;
        orderNumber?: string;
        acceptance?: string;
        summary?: string;
      } | undefined) => {
        if (payload?.acceptance !== "PENDING" || !payload.id) return;
        const id = payload.id;
        if (lastIncoming.current === id) return;
        lastIncoming.current = id;
        // The alert a cook hears from across the room has to say what to make,
        // not just that some order exists: the server sends the table and the
        // items along with the event.
        const line = t("New online order #{number} waiting for a decision", {
          number: payload.orderNumber ?? id.slice(-6),
        });
        setAnnouncement((a) => ({
          ...a,
          assertive: payload.summary ? `${line} - ${payload.summary}` : line,
        }));
      },
    );
    return () => {
      socket.disconnect();
    };
  }, [branchId, t]);

  return announcement;
}
