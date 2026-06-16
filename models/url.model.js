const db = require('../db');
const config = require('../config');

class UrlModel {
  static create({ shortCode, originalUrl, customCode = false, expiresAt = null, createdByIp = null }) {
    const now = Date.now();
    
    if (expiresAt === null) {
      expiresAt = now + config.security.defaultExpirationDays * 24 * 60 * 60 * 1000;
    }

    const stmt = db.prepare(`
      INSERT INTO urls (short_code, original_url, custom_code, created_at, expires_at, created_by_ip)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(shortCode, originalUrl, customCode ? 1 : 0, now, expiresAt, createdByIp);
    return result.lastInsertRowid;
  }

  static findByShortCode(shortCode) {
    const row = db.prepare(`
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      WHERE short_code = ? AND is_active = 1
    `).get(shortCode);

    return row ? this._formatRow(row) : null;
  }

  static findByOriginalUrl(originalUrl) {
    const rows = db.prepare(`
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      WHERE original_url = ? AND is_active = 1 AND custom_code = 0
      ORDER BY created_at DESC
    `).all(originalUrl);

    return rows.map(row => this._formatRow(row));
  }

  static findById(id) {
    const row = db.prepare(`
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      WHERE id = ?
    `).get(id);

    return row ? this._formatRow(row) : null;
  }

  static incrementAccessCount(id) {
    const stmt = db.prepare(`
      UPDATE urls 
      SET access_count = access_count + 1 
      WHERE id = ?
    `);
    return stmt.run(id);
  }

  static deactivate(id) {
    const stmt = db.prepare(`
      UPDATE urls 
      SET is_active = 0 
      WHERE id = ?
    `);
    return stmt.run(id);
  }

  static deleteExpired() {
    const now = Date.now();
    const stmt = db.prepare(`
      DELETE FROM urls 
      WHERE expires_at IS NOT NULL AND expires_at < ?
    `);
    const result = stmt.run(now);
    return result.changes;
  }

  static findExpired() {
    const now = Date.now();
    const rows = db.prepare(`
      SELECT id, short_code, original_url, expires_at
      FROM urls 
      WHERE expires_at IS NOT NULL AND expires_at < ? AND is_active = 1
    `).all(now);
    return rows.map(row => this._formatRow(row));
  }

  static list(offset = 0, limit = 100) {
    const rows = db.prepare(`
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset);
    return rows.map(row => this._formatRow(row));
  }

  static count() {
    const row = db.prepare('SELECT COUNT(*) as count FROM urls').get();
    return row.count;
  }

  static _formatRow(row) {
    return {
      id: row.id,
      shortCode: row.short_code,
      originalUrl: row.original_url,
      customCode: row.custom_code === 1,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      accessCount: row.access_count,
      isActive: row.is_active === 1
    };
  }
}

module.exports = UrlModel;
