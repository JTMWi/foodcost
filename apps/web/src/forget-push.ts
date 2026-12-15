import { forgetPushHere } from "@foodcost/ui/push";
import { api } from "./api.ts";

/** At sign-out: this phone gets no more notifications for this sign-in (ADR 0033). Fetched only then, to keep the first script small. */
export const forgetPush = () => forgetPushHere((endpoint) => api("/kitchen/push/forget", { method: "POST", body: { endpoint } }));
