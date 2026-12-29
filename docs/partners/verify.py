# Checking a message from Foodcost (Python 3.8 or later, no packages). Give it the RAW body bytes, not a parsed copy.
import hashlib
import hmac
import time

MAX_AGE_MS = 5 * 60 * 1000


def verify(secrets, header, timestamp, raw_body, now_ms=None):
    """secrets: your current secret, and the old one for a day after the owner made a new one.
    header: the value of x-foodcost-signature (several signatures may be joined with commas).
    timestamp: the value of x-foodcost-timestamp (milliseconds since 1970).
    raw_body: the body exactly as received, as bytes."""
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    try:
        t = int(timestamp)
    except (TypeError, ValueError):
        return False
    if abs(now_ms - t) > MAX_AGE_MS:
        return False
    given = [h.strip() for h in str(header).split(",")]
    for secret in secrets:
        mac = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
        want = "v1=" + mac
        if any(hmac.compare_digest(want, g) for g in given):
            return True
    return False
