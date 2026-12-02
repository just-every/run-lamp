-- Like oa_operators, this ledger belongs to the one Lamp installation.
-- Keep only a digest so a later export cannot restore an erased creator.
CREATE TABLE instatus_erased_users (
  identity_hash TEXT PRIMARY KEY
);
