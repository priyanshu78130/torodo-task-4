-- Local sandbox payment records. No processor or real money is used.
CREATE TABLE payments (
  id              INTEGER PRIMARY KEY,
  booking         TEXT NOT NULL REFERENCES bookings(ref),
  amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
  status          TEXT NOT NULL CHECK (status IN ('started', 'paid', 'cancelled', 'refunded')),
  payment_number  TEXT NOT NULL UNIQUE,
  refunded_paise  INTEGER NOT NULL DEFAULT 0 CHECK (refunded_paise >= 0 AND refunded_paise <= amount_paise),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX payments_by_booking ON payments(booking);

CREATE TABLE payment_refunds (
  id              INTEGER PRIMARY KEY,
  payment_number  TEXT NOT NULL REFERENCES payments(payment_number),
  amount_paise    INTEGER NOT NULL CHECK (amount_paise > 0),
  created_at      INTEGER NOT NULL
);

CREATE INDEX payment_refunds_by_payment ON payment_refunds(payment_number);
