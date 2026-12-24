import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { isPrivateIp } from "@foodcost/db";
import type { ApiPost, TokenPost } from "@foodcost/mail";

/*
 * The one way this server asks Microsoft or Google for a sign-in token, and hands a Google mail to the Gmail API (ADR 0025, amendment of 2026-12-22): a form post over
 * https, every address the name resolves to checked with `isPrivateIp`, a short wait and a small answer. Only
 * the sign-in and mail addresses of those two are ever named by the mail package, and the answer is read as JSON, never kept as text.
 */
const PRIVATE = "The sign-in address is on a private network, which isn't allowed.";
const MAX_BYTES = 64 * 1024;

function guardedPost(
  url: string,
  contentType: string,
  extra: Record<string, string>,
  body: string,
): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error("That isn't a valid web address."));
    }
    if (u.protocol !== "https:") return reject(new Error("Only https addresses work for a sign-in."));
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, list) => {
        if (err) return cb(err, "");
        if (list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error(PRIVATE), { code: "EBLOCKED" }), "");
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const out = request(
      u,
      {
        method: "POST",
        headers: {
          ...extra,
          "content-type": contentType,
          "content-length": Buffer.byteLength(body),
          accept: "application/json",
        },
        lookup,
        timeout: 15_000,
      },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (d: Buffer) => {
          size += d.length;
          if (size > MAX_BYTES) return out.destroy(new Error("The sign-in answer was larger than expected."));
          parts.push(d);
        });
        res.on("end", () => {
          let json: unknown = null;
          try {
            json = JSON.parse(Buffer.concat(parts).toString("utf8"));
          } catch {
            /* an answer that is not JSON is a refusal with no reason */
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
        res.on("error", reject);
      },
    );
    out.on("timeout", () => out.destroy(new Error("The sign-in service did not answer in 15 seconds.")));
    out.on("error", reject);
    out.end(body);
  });
}

export const guardedTokenPost: TokenPost = (url, form) =>
  guardedPost(url, "application/x-www-form-urlencoded", {}, new URLSearchParams(form).toString());

export const guardedApiPost: ApiPost = (url, headers, body) => guardedPost(url, "application/json", headers, JSON.stringify(body));
