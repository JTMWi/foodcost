import { makePushKeys, pushAddress, pushConfigOf, PUSH_PRIVATE_KEY, PUSH_PUBLIC_KEY, type PushConfig } from "@foodcost/push";
import { readSettingsFile, writeSettingsFile, type Env } from "./settings-file.ts";

/**
 * The key pair for web push (ADR 0033). An install on https that has none makes one at its first start and keeps it
 * in the settings file, with the other secrets. Losing the pair costs no data: every phone is forgotten by its push
 * service and people switch notifications on again. Returns null where push can't work (no https address, or the
 * file can't be written); throws what is wrong with a pair that is set.
 */
export function pushSetup(env: Env, file: string, log: (what: string, detail?: unknown) => void): PushConfig | null {
  if (!pushAddress(env.BASE_URL)) return null;
  if (!env[PUSH_PUBLIC_KEY]?.trim() && !env[PUSH_PRIVATE_KEY]?.trim()) {
    const keys = makePushKeys();
    try {
      writeSettingsFile(file, { ...readSettingsFile(file), [PUSH_PUBLIC_KEY]: keys.publicKey, [PUSH_PRIVATE_KEY]: keys.privateKey });
    } catch (e) {
      log("warning", `Notifications stay off: the key pair could not be written to ${file} (${(e as Error).message}).`);
      return null;
    }
    env[PUSH_PUBLIC_KEY] = keys.publicKey;
    env[PUSH_PRIVATE_KEY] = keys.privateKey;
    log("push", { keys: "made", settingsFile: file });
  }
  return pushConfigOf(env);
}
