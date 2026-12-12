-- Verification report and suggested follow-ups, stored with the answer so history shows the same thing the stream did.
-- Additive: existing rows read as "no report". Both are cleared when an answer is redacted. Table-level grants and RLS already cover them.
ALTER TABLE messages ADD COLUMN report jsonb, ADD COLUMN followups jsonb NOT NULL DEFAULT '[]';
