/* The few parts of web-push (4.0.0 ships no types) that `send.ts` and `keys.ts` use. */
declare module "web-push" {
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
  export function generateRequestDetails(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string | Buffer | null,
    options: {
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
      TTL?: number;
      urgency?: "very-low" | "low" | "normal" | "high";
      topic?: string;
      contentEncoding?: "aes128gcm";
    },
  ): { method: string; headers: Record<string, string | number>; body: Buffer | null; endpoint: string };
}
