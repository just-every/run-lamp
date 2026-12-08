-- A restored outbox must still require proof of an operator publication.
-- This portable marker grants no authority. The signed head and deployment
-- enrollment belong exclusively to the installation where they were verified.
CREATE TABLE lamp_publication_policy_floor (id INTEGER PRIMARY KEY CHECK (id=1));
INSERT INTO lamp_publication_policy_floor SELECT id FROM agent_door_effect_head;
CREATE TRIGGER lamp_require_publication_origin AFTER INSERT ON agent_door_effect_head
BEGIN
  INSERT OR IGNORE INTO lamp_publication_policy_floor VALUES (1);
END;
