CREATE TABLE IF NOT EXISTS reports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{1,14}$'),
  category text NOT NULL CHECK (category IN (
    'impersonation', 'payment', 'credentials', 'remote_access', 'spam', 'other'
  )),
  description text CHECK (char_length(description) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  visibility text NOT NULL DEFAULT 'visible' CHECK (visibility IN ('visible', 'hidden')),
  connection_hash text CHECK (connection_hash ~ '^[a-f0-9]{64}$'),
  report_day date NOT NULL,
  UNIQUE (phone, category, connection_hash, report_day)
);

CREATE INDEX IF NOT EXISTS reports_visible_phone_idx
  ON reports (phone, category, created_at DESC)
  WHERE visibility = 'visible';
CREATE INDEX IF NOT EXISTS reports_hash_retention_idx
  ON reports (report_day) WHERE connection_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS abuse_windows (
  action text NOT NULL CHECK (action IN ('report', 'review')),
  connection_hash text NOT NULL CHECK (connection_hash ~ '^[a-f0-9]{64}$'),
  hour_start timestamptz NOT NULL,
  attempts smallint NOT NULL CHECK (attempts BETWEEN 1 AND 5),
  PRIMARY KEY (action, connection_hash, hour_start)
);
CREATE INDEX IF NOT EXISTS abuse_windows_retention_idx ON abuse_windows (hour_start);

CREATE TABLE IF NOT EXISTS review_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{1,14}$'),
  reason text NOT NULL CHECK (reason IN ('misleading', 'privacy', 'other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed'))
);
CREATE INDEX IF NOT EXISTS review_requests_pending_idx
  ON review_requests (created_at) WHERE status = 'pending';
