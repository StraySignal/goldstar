-- Goldstar Pi-hole devices. Copy to devices.local.sql (gitignored) and fill in
-- your own MACs; install.sh applies it after setup.sql. Idempotent.

BEGIN;

-- ── Devices (by MAC) ─────────────────────────────────────────────────────────
-- kind: 'mine' = all four groups; 'work' = porn only
CREATE TEMP TABLE gs_clients (mac TEXT, name TEXT, kind TEXT);
INSERT INTO gs_clients VALUES
  ('AA:BB:CC:DD:EE:01', 'Desktop', 'mine'),
  ('AA:BB:CC:DD:EE:02', 'Phone',   'mine'),
  ('AA:BB:CC:DD:EE:03', 'Work laptop', 'work');

INSERT OR IGNORE INTO client (ip, comment) SELECT mac, 'Goldstar: ' || name FROM gs_clients;
INSERT OR IGNORE INTO client_by_group (client_id, group_id)
  SELECT c.id, g.id FROM client c JOIN gs_clients gc ON c.ip = gc.mac JOIN "group" g
  WHERE g.name IN ('gs-porn', 'gs-adult', 'gs-bedtime', 'gs-bypass') AND gc.kind = 'mine';
INSERT OR IGNORE INTO client_by_group (client_id, group_id)
  SELECT c.id, g.id FROM client c JOIN gs_clients gc ON c.ip = gc.mac JOIN "group" g
  WHERE g.name = 'gs-porn' AND gc.kind = 'work';

COMMIT;
