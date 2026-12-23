import { useEffect, useState } from "react";
import { api, noTillSites, type AtTill } from "./api.ts";

/** Which sites take their orders at our registered till. Nothing is hidden until the answer is in, or when it fails. */
export function useAtTill(): AtTill {
  const [at, setAt] = useState<AtTill>(noTillSites);
  useEffect(() => {
    let live = true;
    api<AtTill>("/kitchen/orders/at-till").then(
      (a) => live && setAt(a),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return at;
}
