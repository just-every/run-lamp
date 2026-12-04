-- The mailbox and local authority upserts follow the new session in one D1
-- batch. Terminal sign-in admits the operator without proving mailbox access.
-- Match the admitted session just as the mailbox guard in 0095 does.
CREATE TRIGGER lamp_terminal_link_authority BEFORE INSERT ON oa_local_mail_authority
 WHEN EXISTS (SELECT 1 FROM oa_tokens t WHERE t.terminal_issued=1 AND t.id=(
  SELECT s.source_token_id FROM oa_sessions s WHERE s.operator_id=NEW.operator_id ORDER BY s.rowid DESC LIMIT 1))
 BEGIN SELECT RAISE(IGNORE); END;
