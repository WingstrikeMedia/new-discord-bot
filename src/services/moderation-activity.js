import { db } from '../database/index.js';

export function recordModerationActivity({
  guildId,
  actorId = null,
  targetId = null,
  action,
  reason = null,
  source = 'platform',
  auditLogId = null,
  metadata = null
}) {
  if (!guildId || !action) return null;
  try {
    const result = db.prepare(`INSERT OR IGNORE INTO moderation_activity
      (guild_id,actor_id,target_id,action,reason,source,audit_log_id,metadata_json)
      VALUES(?,?,?,?,?,?,?,?)`)
      .run(
        String(guildId),
        actorId ? String(actorId) : null,
        targetId ? String(targetId) : null,
        String(action).slice(0, 100),
        typeof reason === 'string' ? reason.slice(0, 2000) : null,
        String(source).slice(0, 40),
        auditLogId ? String(auditLogId) : null,
        metadata == null ? null : JSON.stringify(metadata, (_key, value) => typeof value === 'bigint' ? value.toString() : value).slice(0, 12000)
      );
    return result.changes ? result.lastInsertRowid : null;
  } catch (error) {
    console.error('Moderation activity logging failed:', error);
    return null;
  }
}
