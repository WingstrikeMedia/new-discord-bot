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
