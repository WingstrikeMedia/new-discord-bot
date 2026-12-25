import { db } from '../database/index.js';
db.exec(`
CREATE TABLE IF NOT EXISTS ticket_categories (
 id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', emoji TEXT NOT NULL DEFAULT '🎫',
 color TEXT NOT NULL DEFAULT '#3986E8', channel_category_id TEXT,
 support_roles_json TEXT NOT NULL DEFAULT '[]', transcript_channel_id TEXT,
 default_priority TEXT NOT NULL DEFAULT 'normal' CHECK(default_priority IN ('low','normal','high','urgent')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ticket_categories_guild ON ticket_categories(guild_id,created_at);
`);
const cols=new Set(db.prepare('PRAGMA table_info(tickets)').all().map(c=>c.name));
if(!cols.has('category_id')) db.exec('ALTER TABLE tickets ADD COLUMN category_id TEXT');
if(!cols.has('priority')) db.exec("ALTER TABLE tickets ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal'");
