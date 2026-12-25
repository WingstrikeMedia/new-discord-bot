import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');
fs.mkdirSync(dir, { recursive: true });
export const db = new Database(path.join(dir, 'application.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY, guild_name TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS module_settings (
  guild_id TEXT NOT NULL, module_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  settings_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(guild_id,module_id),
  FOREIGN KEY(guild_id) REFERENCES guild_settings(guild_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
  creator_id TEXT NOT NULL, question TEXT NOT NULL, options_json TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, closes_at TEXT, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id TEXT NOT NULL, user_id TEXT NOT NULL, option_index INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(poll_id,user_id),
  FOREIGN KEY(poll_id) REFERENCES polls(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS surveys (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, creator_id TEXT NOT NULL,
  title TEXT NOT NULL, description TEXT, anonymous INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft', starts_at TEXT, ends_at TEXT,
  results_channel_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS survey_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, survey_id TEXT NOT NULL, position INTEGER NOT NULL,
  question_text TEXT NOT NULL, question_type TEXT NOT NULL DEFAULT 'text',
  required INTEGER NOT NULL DEFAULT 1, settings_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS survey_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL,
  position INTEGER NOT NULL, option_text TEXT NOT NULL,
  FOREIGN KEY(question_id) REFERENCES survey_questions(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS survey_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, survey_id TEXT NOT NULL, respondent_id TEXT NOT NULL,
  submitted_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(survey_id,respondent_id),
  FOREIGN KEY(survey_id) REFERENCES surveys(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS survey_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, response_id INTEGER NOT NULL, question_id INTEGER NOT NULL,
  answer_text TEXT, selected_option_id INTEGER,
  FOREIGN KEY(response_id) REFERENCES survey_responses(id) ON DELETE CASCADE,
  FOREIGN KEY(question_id) REFERENCES survey_questions(id) ON DELETE CASCADE,
  FOREIGN KEY(selected_option_id) REFERENCES survey_options(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_polls_guild_status ON polls(guild_id,status);
CREATE INDEX IF NOT EXISTS idx_surveys_guild_status ON surveys(guild_id,status);
CREATE INDEX IF NOT EXISTS idx_survey_questions_survey ON survey_questions(survey_id,position);

CREATE TABLE IF NOT EXISTS role_panels (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', roles_json TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_role_panels_guild ON role_panels(guild_id);
CREATE TABLE IF NOT EXISTS role_panel_assignments (
  user_id TEXT NOT NULL, role_id TEXT NOT NULL, bot_added INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,role_id)
);
CREATE TABLE IF NOT EXISTS role_panel_selections (
  panel_id TEXT NOT NULL, user_id TEXT NOT NULL, role_id TEXT NOT NULL,
  PRIMARY KEY(panel_id,user_id,role_id),
  FOREIGN KEY(panel_id) REFERENCES role_panels(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS verification_panels (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
  title TEXT NOT NULL, rules_text TEXT NOT NULL, verified_role_id TEXT NOT NULL,
  unverified_role_id TEXT, version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_verification_panels_guild ON verification_panels(guild_id);
CREATE TABLE IF NOT EXISTS verification_acceptances (
  panel_id TEXT NOT NULL, user_id TEXT NOT NULL, accepted_version INTEGER NOT NULL,
  accepted_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(panel_id,user_id),
  FOREIGN KEY(panel_id) REFERENCES verification_panels(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS message_designs (
  guild_id TEXT NOT NULL, design_kind TEXT NOT NULL,
  design_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(guild_id,design_kind)
);
CREATE TABLE IF NOT EXISTS news_webhooks (
  guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, webhook_id TEXT NOT NULL,
  token_ciphertext TEXT NOT NULL, token_iv TEXT NOT NULL, token_tag TEXT NOT NULL,
  name TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS news_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  webhook_id TEXT NOT NULL, message_id TEXT, title TEXT NOT NULL, body TEXT NOT NULL,
  published_by TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_news_posts_guild ON news_posts(guild_id,created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_settings (
  guild_id TEXT PRIMARY KEY, log_channel_id TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS moderation_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, target_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL,
  duration_ms INTEGER, expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild_target ON moderation_cases(guild_id,target_id,action,id DESC);
CREATE INDEX IF NOT EXISTS idx_moderation_cases_guild ON moderation_cases(guild_id,id DESC);

CREATE TABLE IF NOT EXISTS moderation_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  actor_id TEXT,
  target_id TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'platform',
  audit_log_id TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_moderation_activity_audit_id
  ON moderation_activity(audit_log_id) WHERE audit_log_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_activity_guild
  ON moderation_activity(guild_id,id DESC);


CREATE TABLE IF NOT EXISTS ticket_settings (
  guild_id TEXT PRIMARY KEY, panel_channel_id TEXT NOT NULL, panel_message_id TEXT,
  category_id TEXT, support_roles_json TEXT NOT NULL DEFAULT '[]',
  transcript_channel_id TEXT, title TEXT NOT NULL, description TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  claimed_by TEXT, closed_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets(guild_id,status,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_one_open_per_user ON tickets(guild_id,user_id) WHERE status='open';
`);
