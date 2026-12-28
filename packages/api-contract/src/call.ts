/**
 * What a route takes and what it answers, written down once and read by both sides: the server's route may only send the answer
 * described here, and a screen that asks gets that answer's type without writing it again. A changed answer then fails the type
 * check wherever it is used, on the server and in the screens. Only shapes live here: no rule, no database, no import.
 *
 * A group of routes is an interface whose keys are "METHOD /path", the same spelling as the body shapes in the server's
 * `schemas.ts`: `{ "GET /floor": { query: {...}; answer: Plan } }`. A part of the path that starts with a colon is filled in when
 * asking (`:id`).
 */
export interface RouteShape {
  /** What may follow the question mark. Every value is sent as text. */
  query?: Record<string, string | number | boolean | null | undefined>;
  /** The JSON a screen sends. */
  body?: unknown;
  /** The JSON of a good answer. A refusal is `{ error }` with its own status and is not described here. */
  answer: unknown;
}

type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<Rest>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;
/** The parts of a route's path to fill in: `{ id: string }` for "PATCH /floor/tables/:id", nothing for a path without a colon. */
export type ParamsOf<K extends string> = K extends `${string} ${infer Path}` ? { [N in ParamNames<Path>]: string } : never;

/** The answer of a route. */
export type AnswerOf<A, K extends keyof A> = A[K] extends { answer: infer T } ? T : never;
/** What a screen sends to a route; `undefined` for a route that takes no body. */
export type BodyOf<A, K extends keyof A> = A[K] extends { body: infer T } ? T : undefined;
/** The same fields as the server reads them: nothing is trusted before the rules have checked it. */
export type Sent<T> = { [P in keyof NonNullable<T>]?: unknown };

type Filled<K extends string> = keyof ParamsOf<K> extends never ? { params?: undefined } : { params: ParamsOf<K> };
type Carried<R> = (R extends { body: infer B } ? { body: B } : { body?: undefined }) &
  (R extends { query: infer Q } ? { query?: Q } : { query?: undefined });
/** What to hand over when asking a route: the path's parts, the body and the query it has, and nothing it does not. */
export type AskOf<A, K extends keyof A & string> = Filled<K> & Carried<A[K]>;
type Rest<T> = object extends T ? [input?: T] : [input: T];

/** The method and the address of one ask: the path with its parts filled in and the query behind it. */
export function requestOf(
  key: string,
  input: { params?: Record<string, string>; query?: Record<string, string | number | boolean | null | undefined> } = {},
): { method: string; path: string } {
  const space = key.indexOf(" ");
  if (space < 1 || key[space + 1] !== "/") throw new Error(`"${key}" is not a route: write it as "GET /path".`);
  const path = key
    .slice(space + 1)
    .split("/")
    .map((part) => {
      if (!part.startsWith(":")) return part;
      const value = input.params?.[part.slice(1)];
      if (value === undefined || value === "") throw new Error(`"${key}" needs ${part.slice(1)}.`);
      return encodeURIComponent(value);
    })
    .join("/");
  const pairs: string[] = [];
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (value === undefined || value === null) continue;
    pairs.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  return { method: key.slice(0, space), path: pairs.length ? `${path}?${pairs.join("&")}` : path };
}

/**
 * The asking side of a group of routes. `send` is the app's own way to reach the server (its sign-in, its errors); `prefix` is where
 * the group is mounted (`/kitchen`).
 *
 *     const floor = asker<FloorApi>((method, path, body) => api(path, { method, body }), "/kitchen");
 *     const plan = await floor("GET /floor", { query: { siteId } });
 */
export function asker<A>(send: (method: string, path: string, body: unknown) => Promise<unknown>, prefix = "") {
  return async <K extends keyof A & string>(key: K, ...[input]: Rest<AskOf<A, K>>): Promise<AnswerOf<A, K>> => {
    const given = (input ?? {}) as { params?: Record<string, string>; query?: RouteShape["query"]; body?: unknown };
    const { method, path } = requestOf(key, given);
    return (await send(method, prefix + path, given.body)) as AnswerOf<A, K>;
  };
}
