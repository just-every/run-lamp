-- `pnpm signin-link` writes a terminal-issued email link without mailing it.
-- It signs the owner in, but only a link this Worker mailed proves the owner's
-- mailbox. Base records the mailbox in the batch that has just inserted the
-- admitted session, so the operator's newest session is the one being admitted.
CREATE TRIGGER lamp_terminal_link_mailbox BEFORE INSERT ON oa_owner_mailboxes
 WHEN EXISTS (SELECT 1 FROM oa_tokens t WHERE t.terminal_issued=1 AND t.id=(
  SELECT s.source_token_id FROM oa_sessions s WHERE s.operator_id=NEW.operator_id ORDER BY s.rowid DESC LIMIT 1))
 BEGIN SELECT RAISE(IGNORE); END;
