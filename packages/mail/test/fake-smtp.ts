import { createServer, type Server } from "node:net";

/** A small SMTP server that keeps what it is sent. `failFirst` refuses that many messages with a 451 first. */
export interface Received {
  from: string;
  to: string[];
  data: string;
}
export async function fakeSmtp(
  opts: { failFirst?: number } = {},
): Promise<{ port: number; mails: Received[]; close: () => Promise<void> }> {
  const mails: Received[] = [];
  let refused = 0;
  const server: Server = createServer((socket) => {
    let mode: "cmd" | "data" = "cmd";
    let current: Received = { from: "", to: [], data: "" };
    let buffer = "";
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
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
          current = { from: "", to: [], data: "" };
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") socket.write("250 fake\r\n");
        else if (verb === "MAIL") {
          current.from = /<([^>]*)>/.exec(line)?.[1] ?? "";
          socket.write("250 ok\r\n");
        } else if (verb === "RCPT") {
          current.to.push(/<([^>]*)>/.exec(line)?.[1] ?? "");
          socket.write("250 ok\r\n");
        } else if (verb === "DATA") {
          mode = "data";
          socket.write("354 go\r\n");
        } else if (verb === "QUIT") socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { port, mails, close: () => new Promise((r) => server.close(() => r())) };
}
