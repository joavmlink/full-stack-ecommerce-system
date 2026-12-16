-- Shared rate-limit counters for write requests, one row per limiter and client.
-- The key is "<limiter>:<sha256 of the client address>": raw IPs are never stored.
CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL CONSTRAINT rate_limits_hits_positive CHECK (hits > 0),
  reset_at timestamptz NOT NULL
);

CREATE INDEX rate_limits_reset_at_idx ON rate_limits (reset_at);
