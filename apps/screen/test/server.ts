import { vi } from "vitest";

/** A stand-in for the server: answers by method and path, and keeps what it was sent. */
export type Answer = { status?: number; body?: unknown } | "no signal";
export interface Call {
  method: string;
  path: string;
  body: unknown;
}

export function fakeServer(routes: Record<string, Answer | ((call: Call) => Answer)>) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      path: String(input).replace(/^\/api\/screen/, ""),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    // Routes are named without what follows "?"; the call keeps the whole path.
    const route = routes[`${call.method} ${call.path.split("?")[0]}`];
    const answer = typeof route === "function" ? route(call) : route;
    if (answer === "no signal") throw new TypeError("Failed to fetch");
    if (!answer) return new Response(JSON.stringify({ error: `No stand-in for ${call.method} ${call.path}` }), { status: 404 });
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, sent: (path: string) => calls.filter((c) => c.path.split("?")[0] === path) };
}
