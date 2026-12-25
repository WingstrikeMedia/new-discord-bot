import test from 'node:test';import assert from 'node:assert/strict';import Database from 'better-sqlite3';import {modules} from '../src/modules/registry.js';
test('module registry has unique identifiers',()=>{const ids=modules.map(m=>m.id);assert.equal(new Set(ids).size,ids.length);});
test('polls and surveys are available modules',()=>{assert.equal(modules.find(m=>m.id==='polls')?.status,'active');assert.equal(modules.find(m=>m.id==='surveys')?.status,'active');});
test('SQLite supports the survey response model and unique responses',()=>{const db=new Database(':memory:');db.exec(`CREATE TABLE surveys(id TEXT PRIMARY KEY);CREATE TABLE survey_questions(id INTEGER PRIMARY KEY,survey_id TEXT REFERENCES surveys(id));CREATE TABLE survey_responses(id INTEGER PRIMARY KEY,survey_id TEXT,respondent_id TEXT,UNIQUE(survey_id,respondent_id));CREATE TABLE survey_answers(id INTEGER PRIMARY KEY,response_id INTEGER REFERENCES survey_responses(id),question_id INTEGER REFERENCES survey_questions(id),answer_text TEXT);`);db.prepare('INSERT INTO surveys(id) VALUES(?)').run('s1');db.prepare('INSERT INTO survey_questions(id,survey_id) VALUES(?,?)').run(1,'s1');db.prepare('INSERT INTO survey_responses(survey_id,respondent_id) VALUES(?,?)').run('s1','u1');assert.throws(()=>db.prepare('INSERT INTO survey_responses(survey_id,respondent_id) VALUES(?,?)').run('s1','u1'));db.prepare('INSERT INTO survey_answers(response_id,question_id,answer_text) VALUES(?,?,?)').run(1,1,'test answer');assert.equal(db.prepare('SELECT answer_text FROM survey_answers').get().answer_text,'test answer');db.close();});
import { encryptWebhookToken, decryptWebhookToken } from '../src/services/webhook-secrets.js';

test('Discord webhook tokens are encrypted and can be decrypted with the same secret', () => {
  const secret = 'a-test-session-secret-with-at-least-32-characters';
  const encrypted = encryptWebhookToken('discord-webhook-secret-token', secret);
  assert.notEqual(encrypted.ciphertext, 'discord-webhook-secret-token');
  assert.equal(decryptWebhookToken({
    token_ciphertext: encrypted.ciphertext,
    token_iv: encrypted.iv,
    token_tag: encrypted.tag
  }, secret), 'discord-webhook-secret-token');
  assert.throws(() => decryptWebhookToken({
    token_ciphertext: encrypted.ciphertext,
    token_iv: encrypted.iv,
    token_tag: encrypted.tag
  }, 'a-different-session-secret-with-at-least-32-characters'));
});

import { parseDuration } from '../src/bot/commands/moderation.js';

test('moderation and ticket modules are available', () => {
  assert.equal(modules.find(module => module.id === 'moderation')?.status, 'active');
  assert.equal(modules.find(module => module.id === 'tickets')?.status, 'active');
});

test('moderation durations are parsed and capped at Discord’s 28-day limit', () => {
  assert.equal(parseDuration('10m'), 600000);
  assert.equal(parseDuration('2h'), 7200000);
  assert.equal(parseDuration('7d'), 604800000);
  assert.equal(parseDuration('4w'), 2419200000);
  assert.equal(parseDuration('5w'), null);
  assert.equal(parseDuration('0m'), null);
  assert.equal(parseDuration('ten minutes'), null);
});

test('moderation cases and ticket settings persist with one open ticket per member', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE moderation_cases(id INTEGER PRIMARY KEY AUTOINCREMENT,guild_id TEXT,target_id TEXT,moderator_id TEXT,action TEXT,reason TEXT,duration_ms INTEGER,expires_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE ticket_settings(guild_id TEXT PRIMARY KEY,panel_channel_id TEXT NOT NULL,panel_message_id TEXT,category_id TEXT,support_roles_json TEXT NOT NULL DEFAULT '[]',transcript_channel_id TEXT,title TEXT NOT NULL,description TEXT NOT NULL);
    CREATE TABLE tickets(id TEXT PRIMARY KEY,guild_id TEXT NOT NULL,channel_id TEXT NOT NULL UNIQUE,user_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',claimed_by TEXT,closed_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,closed_at TEXT);
    CREATE UNIQUE INDEX idx_tickets_one_open_per_user ON tickets(guild_id,user_id) WHERE status='open';
  `);
  db.prepare('INSERT INTO moderation_cases(guild_id,target_id,moderator_id,action,reason) VALUES(?,?,?,?,?)').run('g1','u1','m1','warn','Test warning');
  assert.equal(db.prepare('SELECT COUNT(*) count FROM moderation_cases WHERE guild_id=?').get('g1').count, 1);
  db.prepare('INSERT INTO ticket_settings(guild_id,panel_channel_id,title,description) VALUES(?,?,?,?)').run('g1','c1','Support','Open a ticket');
  db.prepare('INSERT INTO tickets(id,guild_id,channel_id,user_id,status) VALUES(?,?,?,?,?)').run('t1','g1','tc1','u1','open');
  assert.throws(() => db.prepare('INSERT INTO tickets(id,guild_id,channel_id,user_id,status) VALUES(?,?,?,?,?)').run('t2','g1','tc2','u1','open'));
  db.prepare("UPDATE tickets SET status='closed' WHERE id='t1'").run();
  db.prepare('INSERT INTO tickets(id,guild_id,channel_id,user_id,status) VALUES(?,?,?,?,?)').run('t2','g1','tc2','u1','open');
  assert.equal(db.prepare('SELECT COUNT(*) count FROM tickets').get().count, 2);
  db.close();
});


test('moderator activity is isolated per guild and deduplicates Discord audit log entries', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE moderation_activity (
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
    CREATE UNIQUE INDEX idx_activity_audit_id ON moderation_activity(audit_log_id) WHERE audit_log_id IS NOT NULL;
    CREATE INDEX idx_activity_guild ON moderation_activity(guild_id,id DESC);
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO moderation_activity(guild_id,actor_id,target_id,action,source,audit_log_id) VALUES(?,?,?,?,?,?)');
  insert.run('guild-a', 'mod-a', 'member-a', 'MemberBanAdd', 'discord_audit', 'audit-1');
  insert.run('guild-a', 'mod-a', 'member-a', 'MemberBanAdd', 'discord_audit', 'audit-1');
  insert.run('guild-b', 'mod-b', 'member-b', 'warn', 'slash_command', null);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM moderation_activity WHERE guild_id=?').get('guild-a').count, 1);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM moderation_activity WHERE guild_id=?').get('guild-b').count, 1);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM moderation_activity').get().count, 2);
  db.close();
});


test('ticket categories are isolated per guild and store routing and priority settings', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE ticket_categories (
      id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL,
      channel_category_id TEXT, support_roles_json TEXT NOT NULL DEFAULT '[]',
      transcript_channel_id TEXT, default_priority TEXT NOT NULL DEFAULT 'normal'
    );
    CREATE INDEX idx_ticket_categories_guild ON ticket_categories(guild_id);
    CREATE TABLE tickets (
      id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, category_id TEXT, priority TEXT NOT NULL DEFAULT 'normal'
    );
  `);
  const add = db.prepare('INSERT INTO ticket_categories(id,guild_id,name,channel_category_id,support_roles_json,transcript_channel_id,default_priority) VALUES(?,?,?,?,?,?,?)');
  add.run('cat-a','guild-a','Technical','discord-category-a','["role-a"]','transcript-a','high');
  add.run('cat-b','guild-b','Billing','discord-category-b','["role-b"]',null,'urgent');
  db.prepare('INSERT INTO tickets(id,guild_id,category_id,priority) VALUES(?,?,?,?)').run('ticket-a','guild-a','cat-a','high');
  assert.equal(db.prepare('SELECT COUNT(*) count FROM ticket_categories WHERE guild_id=?').get('guild-a').count,1);
  assert.equal(db.prepare('SELECT name FROM ticket_categories WHERE guild_id=?').get('guild-b').name,'Billing');
  assert.equal(db.prepare('SELECT priority FROM tickets WHERE id=?').get('ticket-a').priority,'high');
  db.close();
});
