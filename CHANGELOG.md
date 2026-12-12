# What changed

Newest first. The version and build are shown on the last tab of the app (Admin or You), so a person can say what
they run, and which update to go back to (the `sha-` tag of the image, see README, "Updating").

## 0.2.0: hardening

- Updates keep a copy of the database first, and a failed update leaves nothing half done (phase 1).
- Backups say when they failed, and a backup is never made without the encryption a business chose (phase 1).
- A cook can add an ingredient by name; forms don't open before their data is there; a stock movement that is sent
  twice is recorded once; order suggestions count whole packs (phase 2).
- Only an owner starts a second business; the sign-in library's other organization routes are closed; sending a backup
  somewhere new asks for the password again (phase 3).
- Backups carry the price history; undo works after a column was added; a count with no amount and a stock use that
  can't be converted are refused with words (phase 4).
- Counts on the phone are saved in the order they were made and under the person who made them; counts the server
  refuses for good are shown, not retried for ever (phase 5).
- An invoice that repeats an applied one needs a yes; deposits, transport and credit lines are left out; "1.250 kg" is
  1.25 kg (phase 6).
- The server says once in its log when requests come through a proxy and `TRUSTED_PROXIES` is not set; the version and
  build are shown in the app (phase 7).
