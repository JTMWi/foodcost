import type { Context, Hono } from "hono";
import type { AnswerOf, BodyOf, ParamsOf, Sent } from "@foodcost/api-contract";
import type { Env, Kit } from "./route-kit.ts";

/** What a typed route gets beside the request: the only way to answer, the path's parts and the body. */
export interface Typed<A, K extends keyof A & string> {
  /** Sends the good answer, which must be the one the contract describes. */
  answer(data: AnswerOf<A, K>, status?: 200 | 201): Response;
  /** The parts of the path (`:id`). */
  params: ParamsOf<K>;
  /** The body, checked against its shape in `schemas.ts` like every body; its fields are still unknown until the rules read them. */
  sent(): Promise<Sent<BodyOf<A, K>>>;
}

/**
 * Registers routes of a group that `@foodcost/api-contract` describes. The key is the route ("GET /floor"), so a route the contract
 * does not name, or an answer of another shape, fails the type check. Refusals (`refuse(c)`, a 404 with `error`) stay plain answers.
 */
export function typedRoutes<A>(app: Hono<Env>, k: Kit) {
  return <K extends keyof A & string>(key: K, handler: (c: Context<Env>, t: Typed<A, K>) => Response | Promise<Response>): void => {
    const space = key.indexOf(" ");
    app.on(key.slice(0, space), key.slice(space + 1), (c) =>
      handler(c, {
        answer: (data, status = 200) => c.json(data as object, status),
        params: c.req.param() as ParamsOf<K>,
        sent: () => k.body<Sent<BodyOf<A, K>>>(c),
      }),
    );
  };
}
