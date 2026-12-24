-- FieldDesk: the back office of a small HVAC/plumbing firm.
-- All money is stored as integer paise. Never as a float.

PRAGMA foreign_keys = ON;

CREATE TABLE customers (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL,
  email         TEXT,
  source        TEXT    NOT NULL,            -- how the customer first reached us
  created_at    TEXT    NOT NULL
);
CREATE INDEX idx_customers_phone ON customers (phone);

CREATE TABLE properties (
  id            INTEGER PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES customers (id),
  address_line  TEXT    NOT NULL,
  city          TEXT    NOT NULL,
  pincode       TEXT    NOT NULL,
  equipment     TEXT,                        -- free text, e.g. "Carrier 1.5-ton split AC, 2016"
  access_notes  TEXT
);
CREATE INDEX idx_properties_customer ON properties (customer_id);

CREATE TABLE leads (
  id                INTEGER PRIMARY KEY,
  raw_text          TEXT    NOT NULL,
  channel           TEXT    NOT NULL,        -- phone | whatsapp | email | web_form
  customer_id       INTEGER REFERENCES customers (id),
  status            TEXT    NOT NULL,        -- new | converted | escalated | rejected
  escalation_reason TEXT,
  created_at        TEXT    NOT NULL
);

CREATE TABLE technicians (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  skill   TEXT NOT NULL,                     -- hvac | plumbing | both
  phone   TEXT NOT NULL
);

CREATE TABLE schedule_slots (
  id              INTEGER PRIMARY KEY,
  technician_id   INTEGER NOT NULL REFERENCES technicians (id),
  slot_date       TEXT    NOT NULL,          -- YYYY-MM-DD
  starts_at       TEXT    NOT NULL,          -- HH:MM, local
  ends_at         TEXT    NOT NULL,
  status          TEXT    NOT NULL,          -- free | booked
  job_id          INTEGER REFERENCES jobs (id)
);
CREATE INDEX idx_slots_date ON schedule_slots (slot_date, status);

CREATE TABLE jobs (
  id            INTEGER PRIMARY KEY,
  customer_id   INTEGER NOT NULL REFERENCES customers (id),
  property_id   INTEGER NOT NULL REFERENCES properties (id),
  title         TEXT    NOT NULL,
  trade         TEXT    NOT NULL,            -- hvac | plumbing
  status        TEXT    NOT NULL,            -- new | scheduled | done | cancelled
  slot_id       INTEGER REFERENCES schedule_slots (id),
  technician_id INTEGER REFERENCES technicians (id),
  created_at    TEXT    NOT NULL
);
CREATE INDEX idx_jobs_customer ON jobs (customer_id);

CREATE TABLE price_book (
  sku             TEXT PRIMARY KEY,
  kind            TEXT    NOT NULL,          -- labour | part | service
  name            TEXT    NOT NULL,
  unit            TEXT    NOT NULL,          -- hour | each | visit
  unit_price_paise INTEGER NOT NULL,
  trade           TEXT    NOT NULL,          -- hvac | plumbing | any
  -- 1 when the price already covers the technician's time, 0 when labour hours
  -- must be quoted on top. Flat-rate services are 1; diagnostics and parts are 0.
  labour_included INTEGER NOT NULL DEFAULT 0,
  active          INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE estimates (
  id             INTEGER PRIMARY KEY,
  job_id         INTEGER NOT NULL REFERENCES jobs (id),
  customer_id    INTEGER NOT NULL REFERENCES customers (id),
  status         TEXT    NOT NULL,           -- draft | sent | approved | rejected
  subtotal_paise INTEGER NOT NULL,
  tax_paise      INTEGER NOT NULL,
  total_paise    INTEGER NOT NULL,
  created_at     TEXT    NOT NULL
);
CREATE INDEX idx_estimates_job ON estimates (job_id);

CREATE TABLE estimate_lines (
  id               INTEGER PRIMARY KEY,
  estimate_id      INTEGER NOT NULL REFERENCES estimates (id),
  sku              TEXT    NOT NULL REFERENCES price_book (sku),
  description      TEXT    NOT NULL,
  qty              REAL    NOT NULL,
  unit_price_paise INTEGER NOT NULL,
  amount_paise     INTEGER NOT NULL
);
CREATE INDEX idx_estimate_lines_estimate ON estimate_lines (estimate_id);

CREATE TABLE suppliers (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  phone          TEXT NOT NULL,
  lead_time_days INTEGER NOT NULL
);

CREATE TABLE inventory (
  sku                  TEXT PRIMARY KEY REFERENCES price_book (sku),
  on_hand              INTEGER NOT NULL,
  reorder_point        INTEGER NOT NULL,
  preferred_supplier_id INTEGER NOT NULL REFERENCES suppliers (id)
);

CREATE TABLE purchase_orders (
  id              INTEGER PRIMARY KEY,
  supplier_id     INTEGER NOT NULL REFERENCES suppliers (id),
  sku             TEXT    NOT NULL REFERENCES price_book (sku),
  qty             INTEGER NOT NULL,
  unit_cost_paise INTEGER NOT NULL,
  total_paise     INTEGER NOT NULL,
  status          TEXT    NOT NULL,          -- placed | pending_approval | cancelled
  note            TEXT,
  created_at      TEXT    NOT NULL
);

CREATE TABLE notes (
  id          INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL,                 -- lead | customer | job | estimate
  entity_id   INTEGER NOT NULL,
  body        TEXT NOT NULL,
  author      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

-- Every write that goes through the API lands here, tagged with the task that caused it.
CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY,
  task_id    TEXT NOT NULL,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,                  -- insert | update
  table_name TEXT NOT NULL,
  row_id     TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_task ON audit_log (task_id);
