import { readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { createSecureContext, createServer as createTlsServer, TLSSocket } from "node:tls";

/*
 * A small SMTP server that keeps what it is sent. `failFirst` refuses that many messages with a 451 first.
 * `starttls` offers STARTTLS and switches when asked; `tls` speaks TLS from the first byte; `login` wants that user
 * name and password (AUTH PLAIN) before a mail; `encryptedOnly` refuses everything but STARTTLS on a plain
 * connection, as real hosts do. The certificate in `fixtures` is made for these tests and protects nothing.
 */
export interface Received {
  from: string;
  to: string[];
  data: string;
  /** Whether the connection was encrypted when the mail came. */
  encrypted: boolean;
}
export interface FakeSmtpOptions {
  failFirst?: number;
  starttls?: boolean;
  tls?: boolean;
  login?: { user: string; password: string };
  /** Wants AUTH XOAUTH2 with this user and one of these access tokens (a list, so a test can accept the new one only). */
  oauth?: { user: string; tokens: string[] };
  encryptedOnly?: boolean;
}
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
/** The certificate the fake host shows: pass it as `ca` to trust it. */
export const testCertificate = () => fixture("test-cert.pem");

export async function fakeSmtp(opts: FakeSmtpOptions = {}): Promise<{
  port: number;
  mails: Received[];
  /** How many connections signed in, and how many were encrypted at any point. */
  seen: { logins: number; encrypted: number };
  close: () => Promise<void>;
}> {
  const mails: Received[] = [];
  const seen = { logins: 0, encrypted: 0 };
  let refused = 0;
  const secureContext =
    opts.starttls || opts.tls ? createSecureContext({ key: fixture("test-key.pem"), cert: fixture("test-cert.pem") }) : null;

  function talk(socket: Socket, encrypted: boolean, greet: boolean, signedIn = false) {
    let mode: "cmd" | "data" = "cmd";
    let current: Received = { from: "", to: [], data: "", encrypted };
    let buffer = "";
    if (encrypted) seen.encrypted++;
    if (greet) socket.write("220 fake ESMTP\r\n");
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (mode === "data") {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          mode = "cmd";
          if (refused < (opts.failFirst ?? 0)) {
            refused++;
            socket.write("451 try again later\r\n");
          } else {
            mails.push(current);
            socket.write("250 queued\r\n");
          }
          current = { from: "", to: [], data: "", encrypted };
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const verb = line.slice(0, 4).toUpperCase();
        const offers = [
          ...(opts.starttls && !encrypted ? ["STARTTLS"] : []),
          ...(opts.login ? ["AUTH PLAIN"] : []),
          ...(opts.oauth ? ["AUTH XOAUTH2"] : []),
        ];
        if (verb === "EHLO") socket.write(["fake", ...offers].map((l, i, all) => `250${i < all.length - 1 ? "-" : " "}${l}\r\n`).join(""));
        else if (verb === "HELO") socket.write("250 fake\r\n");
        else if (verb === "QUIT") socket.end("221 bye\r\n");
        else if (verb === "STAR" && opts.starttls && !encrypted) {
          socket.write("220 go ahead\r\n");
          socket.off("data", onData);
          const upgraded = new TLSSocket(socket, { isServer: true, secureContext: secureContext! });
          upgraded.on("error", () => {});
          talk(upgraded as unknown as Socket, true, false);
          return;
        } else if (verb === "STAR") socket.write("502 5.5.1 STARTTLS is not offered here\r\n");
        else if (opts.encryptedOnly && !encrypted) socket.write("530 5.7.0 Must issue a STARTTLS command first\r\n");
        else if (verb === "AUTH" && opts.oauth && line.split(" ")[1]?.toUpperCase() === "XOAUTH2") {
          const sent = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8");
          signedIn = opts.oauth.tokens.some((t) => sent === `user=${opts.oauth!.user}\x01auth=Bearer ${t}\x01\x01`);
          if (signedIn) seen.logins++;
          socket.write(signedIn ? "235 welcome\r\n" : "334 eyJzdGF0dXMiOiI0MDEifQ==\r\n");
        } else if (verb === "AUTH" && opts.login) {
          const [, user, password] = Buffer.from(line.split(" ")[2] ?? "", "base64")
            .toString("utf8")
            .split("\0");
          signedIn = user === opts.login.user && password === opts.login.password;
          if (signedIn) seen.logins++;
          socket.write(signedIn ? "235 welcome\r\n" : "535 5.7.8 Username and Password not accepted\r\n");
        } else if ((opts.login || opts.oauth) && !signedIn && (verb === "MAIL" || verb === "RCPT" || verb === "DATA"))
          socket.write("530 5.7.0 Authentication required\r\n");
        else if (verb === "MAIL") {
          current.from = /<([^>]*)>/.exec(line)?.[1] ?? "";
          socket.write("250 ok\r\n");
        } else if (verb === "RCPT") {
          current.to.push(/<([^>]*)>/.exec(line)?.[1] ?? "");
          socket.write("250 ok\r\n");
        } else if (verb === "DATA") {
          mode = "data";
          socket.write("354 go\r\n");
        } else socket.write("250 ok\r\n");
      }
    };
    socket.on("data", onData);
    socket.on("error", () => {});
  }

  const server: Server = opts.tls
    ? createTlsServer({ key: fixture("test-key.pem"), cert: fixture("test-cert.pem") }, (socket) => talk(socket, true, true))
    : createServer((socket) => talk(socket, false, true));
  server.on("tlsClientError", () => {});
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { port, mails, seen, close: () => new Promise((r) => server.close(() => r())) };
}
