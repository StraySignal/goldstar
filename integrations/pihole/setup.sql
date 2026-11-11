-- Goldstar Pi-hole groups. Idempotent: safe to run again after editing.
-- Apply with: pihole-FTL sqlite3 /etc/pihole/gravity.db < setup.sql && pihole -g
-- New lists, domains and clients get added to the Default group by Pi-hole's
-- triggers; lists and domains are taken back out of Default so they only hit
-- the Goldstar groups. Clients stay in Default so they keep normal ad blocking.

BEGIN;

-- ── Groups ───────────────────────────────────────────────────────────────────
INSERT OR IGNORE INTO "group" (name, enabled, description) VALUES
  ('gs-porn',    1, 'Goldstar: porn, always blocked'),
  ('gs-adult',   1, 'Goldstar: adult/social sites, Goldstar can unlock'),
  ('gs-bedtime', 0, 'Goldstar: weeknight bedtime, switched by goldstar-gate'),
  ('gs-bypass',  1, 'Goldstar: DNS-over-HTTPS servers that would skip Pi-hole');

-- ── Blocklists ───────────────────────────────────────────────────────────────
CREATE TEMP TABLE gs_lists (address TEXT, grp TEXT, comment TEXT);
INSERT INTO gs_lists VALUES
  ('https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/nsfw.txt', 'gs-porn',   'Goldstar: HaGeZi NSFW'),
  ('https://raw.githubusercontent.com/hagezi/dns-blocklists/main/adblock/doh.txt',  'gs-bypass', 'Goldstar: HaGeZi DoH servers');

INSERT OR IGNORE INTO adlist (address, enabled, comment) SELECT address, 1, comment FROM gs_lists;
DELETE FROM adlist_by_group WHERE group_id = 0 AND adlist_id IN (SELECT a.id FROM adlist a JOIN gs_lists l USING (address));
INSERT OR IGNORE INTO adlist_by_group (adlist_id, group_id)
  SELECT a.id, g.id FROM adlist a JOIN gs_lists l USING (address) JOIN "group" g ON g.name = l.grp;

-- ── Regex blocks (type 3 = regex deny) ───────────────────────────────────────
CREATE TEMP TABLE gs_domains (domain TEXT, grp TEXT, comment TEXT);
INSERT INTO gs_domains VALUES
  -- Reddit
  ('(\.|^)reddit\.com$',          'gs-adult',   'Goldstar: Reddit'),
  ('(\.|^)reddit\.com$',          'gs-bedtime', 'Goldstar: Reddit'),
  ('(\.|^)redd\.it$',             'gs-adult',   'Goldstar: Reddit'),
  ('(\.|^)redd\.it$',             'gs-bedtime', 'Goldstar: Reddit'),
  ('(\.|^)redditmedia\.com$',     'gs-adult',   'Goldstar: Reddit'),
  ('(\.|^)redditmedia\.com$',     'gs-bedtime', 'Goldstar: Reddit'),
  ('(\.|^)redditstatic\.com$',    'gs-adult',   'Goldstar: Reddit'),
  ('(\.|^)redditstatic\.com$',    'gs-bedtime', 'Goldstar: Reddit'),
  -- Bluesky
  ('(\.|^)bsky\.(app|social|network)$', 'gs-adult',   'Goldstar: Bluesky'),
  ('(\.|^)bsky\.(app|social|network)$', 'gs-bedtime', 'Goldstar: Bluesky'),
  -- Mastodon: the big general and furry instances (add yours here)
  ('(\.|^)joinmastodon\.org$',    'gs-adult', 'Goldstar: Mastodon'),
  ('(\.|^)mastodon\.(social|online|art)$', 'gs-adult', 'Goldstar: Mastodon'),
  ('(\.|^)(mas\.to|mstdn\.social|mastodon\.world|infosec\.exchange)$', 'gs-adult', 'Goldstar: Mastodon'),
  ('(\.|^)(furry\.engineer|meow\.social|yiff\.life|pawb\.fun|furries\.club|gulp\.cafe|plush\.city|bark\.lgbt|snouts\.online)$', 'gs-adult', 'Goldstar: Mastodon (furry)'),
  -- FurAffinity, e621
  ('(\.|^)furaffinity\.net$',     'gs-adult', 'Goldstar: FurAffinity'),
  ('(\.|^)facdn\.net$',           'gs-adult', 'Goldstar: FurAffinity'),
  ('(\.|^)(e621|e926)\.net$',     'gs-adult', 'Goldstar: e621'),
  -- YouTube (bedtime only)
  ('(\.|^)(youtube|youtube-nocookie|youtubekids)\.com$', 'gs-bedtime', 'Goldstar: YouTube'),
  ('(\.|^)(youtu\.be|ytimg\.com|googlevideo\.com|yt3\.ggpht\.com)$', 'gs-bedtime', 'Goldstar: YouTube'),
  ('^youtubei\.googleapis\.com$', 'gs-bedtime', 'Goldstar: YouTube');

INSERT OR IGNORE INTO domainlist (type, domain, enabled, comment) SELECT DISTINCT 3, domain, 1, comment FROM gs_domains;
DELETE FROM domainlist_by_group WHERE group_id = 0 AND domainlist_id IN (SELECT d.id FROM domainlist d JOIN gs_domains g ON d.domain = g.domain AND d.type = 3);
INSERT OR IGNORE INTO domainlist_by_group (domainlist_id, group_id)
  SELECT d.id, gr.id FROM domainlist d JOIN gs_domains g ON d.domain = g.domain AND d.type = 3 JOIN "group" gr ON gr.name = g.grp;

-- ── Devices (by MAC) ─────────────────────────────────────────────────────────
-- kind: 'mine' = all four groups; 'work' = porn only
CREATE TEMP TABLE gs_clients (mac TEXT, name TEXT, kind TEXT);
INSERT INTO gs_clients VALUES
  ('AA:BB:CC:DD:EE:FF', 'device',            'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',            'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',          'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device', 'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',      'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',       'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',             'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',          'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',            'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',  'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',           'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',     'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device',          'mine'),
  ('AA:BB:CC:DD:EE:FF', 'device', 'work');

INSERT OR IGNORE INTO client (ip, comment) SELECT mac, 'Goldstar: ' || name FROM gs_clients;
INSERT OR IGNORE INTO client_by_group (client_id, group_id)
  SELECT c.id, g.id FROM client c JOIN gs_clients gc ON c.ip = gc.mac JOIN "group" g
  WHERE g.name IN ('gs-porn', 'gs-adult', 'gs-bedtime', 'gs-bypass') AND gc.kind = 'mine';
INSERT OR IGNORE INTO client_by_group (client_id, group_id)
  SELECT c.id, g.id FROM client c JOIN gs_clients gc ON c.ip = gc.mac JOIN "group" g
  WHERE g.name = 'gs-porn' AND gc.kind = 'work';

COMMIT;
