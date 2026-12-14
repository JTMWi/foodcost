import { t } from "./texts";
import "./channel-icon.css";

/* The three kinds of price a dish has, as a guest reads them on a menu screen: the word, or a small icon. */
export type Channel = "dine_in" | "takeaway" | "delivery";

/** The word a guest reads for a kind of price. */
export const channelWords = (channel: Channel): string =>
  channel === "takeaway"
    ? t("menuDisplay.channelTakeaway")
    : channel === "delivery"
      ? t("menuDisplay.channelDelivery")
      : t("menuDisplay.channelDineIn");

/**
 * The icon of a kind of price, drawn in the text's colour and as high as the text: a set table (plate, fork and knife) for dine in, a
 * bag for takeaway, a scooter with a delivery box on the back for delivery. The word is its label for screen readers.
 */
export function ChannelIcon({ channel }: { channel: Channel }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg className="pm-icon" viewBox="0 0 24 24" role="img" aria-label={channelWords(channel)} data-channel={channel}>
      {channel === "dine_in" ? (
        <g {...common}>
          <circle cx="12.5" cy="12" r="5" />
          <circle cx="12.5" cy="12" r="2.2" />
          <path d="M2.5 3.5v5a2 2 0 0 0 4 0v-5M4.5 3.5v17" />
          <path d="M21 20.5v-17c-1.8 1.3-2.6 3.4-2.6 6.3V13H21" />
        </g>
      ) : channel === "takeaway" ? (
        <g {...common}>
          <path d="M5 8h14l-1.2 12.5H6.2z" />
          <path d="M9 11V6.5a3 3 0 0 1 6 0V11" />
        </g>
      ) : (
        <g {...common}>
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="19" cy="18" r="2.5" />
          <path d="M14.5 8h2.2l2.3 10" />
          <path d="M8.5 18h5.5l3.4-6" />
          <path d="M3.5 13.8h7.5l1.5 4.2" />
          <path d="M3 6.5h6.5v7.3H3z" />
        </g>
      )}
    </svg>
  );
}
