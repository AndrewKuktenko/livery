import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { queryKeys } from "./data.ts";
import { QueriesProvider, queries } from "./queries.tsx";
import { router } from "./router.tsx";
import { sessionQuery, type Session } from "./session.ts";
import { setPerson, startTelemetry } from "./telemetry.ts";

startTelemetry();
// Errors and events name whoever the session says is signed in, by ID (telemetry.ts).
const [sessionKind] = queryKeys.session();
queries.getQueryCache().subscribe((event) => {
  if (event.type !== "updated" || event.query.queryKey[0] !== sessionKind) return;
  if (event.action.type !== "success") return;
  const session = event.query.state.data as Session | null | undefined;
  setPerson(session?.user.id ?? null, session?.session?.createdAt);
});
// index.html asks for the session early on the pages whose route reads it. That answer is taken
// here, whatever opens (an address no page has reads nothing): left waiting, the browser would
// give it to the read made after signing in, which must see the new session.
if (document.querySelector('link[rel="preload"][as="fetch"]')) {
  void queries.prefetchQuery(sessionQuery);
}

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <QueriesProvider>
      <RouterProvider router={router} />
    </QueriesProvider>
  </StrictMode>,
);
