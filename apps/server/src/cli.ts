import { createAuth, resetLinkForEmail, TeamError, RESET_LINK_MINUTES, type Auth } from "@foodcost/auth";
import { configFromEnv, connect, type Db } from "@foodcost/db";
import { mergeSettings, readSettingsFile, settingsPath, type Env } from "./settings-file.ts";
import { resetLink } from "./team-routes.ts";

/**
 * Commands run inside the server's container, for whoever has the server itself:
 *
 *   docker compose exec foodcost node apps/server/src/cli.ts reset-password someone@example.com
 *
 * `reset-password` prints a one-time link (an hour) where that person chooses a new password. It is how an owner who
 * is locked out gets back in with nobody left to ask; having the server's own data is the proof. It uses the same
 * settings as the server (environment, then the settings file) and changes nothing else.
 */
export async function resetPasswordCommand(input: { auth: Auth; db: Db; baseURL: string; email: string; now?: number }): Promise<string> {
  const out = await resetLinkForEmail(input.auth, input.db, input.email, input.now);
  return [
    `Reset link for ${out.email} (works once, for ${RESET_LINK_MINUTES} minutes):`,
    resetLink(input.baseURL, out.token),
    "Open it in a browser and choose a new password. Everyone signed in as that person is signed out when it is used.",
  ].join("\n");
}

async function main(argv: string[], processEnv: Env): Promise<number> {
  const [command, email] = argv;
  if (command !== "reset-password" || !email) {
    console.error("Use: node apps/server/src/cli.ts reset-password <email address>");
    return 2;
  }
  const env = mergeSettings(processEnv, readSettingsFile(settingsPath(processEnv))).values;
  const baseURL = env.BASE_URL?.trim();
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!baseURL || !secret) {
    console.error("BASE_URL and BETTER_AUTH_SECRET are not set here, so this server has not been set up yet.");
    return 1;
  }
  const db = connect(configFromEnv(env));
  try {
    const auth = createAuth({ db, secret, baseURL });
    process.stdout.write(`${await resetPasswordCommand({ auth, db, baseURL, email })}\n`);
    return 0;
  } catch (e) {
    console.error(e instanceof TeamError ? e.message : `Couldn't make the link: ${(e as Error).message}`);
    return 1;
  } finally {
    await db.close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
