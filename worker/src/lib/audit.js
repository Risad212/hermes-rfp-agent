export function sqlNow(date = new Date()) {
  return date.toISOString().replace("T", " ").slice(0, 19);
}
export async function audit(db, actor, action, entityType = null, entityId = null, detail = null) {
  await db.prepare("INSERT INTO audit_log (id, actor, action, entity_type, entity_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), actor, action, entityType, entityId, detail ? JSON.stringify(detail).slice(0, 4000) : null).run();
}
