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

    try {
      const result = stmt.run(shortCode, originalUrl, customCode ? 1 : 0, now, expiresAt, createdByIp);
      return result.lastInsertRowid;
    } catch (e) {
      if (e.message && e.message.includes('UNIQUE constraint failed')) {
        return -1;
      }
      throw e;
    }
  }

  static findByShortCode(shortCode, includeInactive = false) {
    let sql = `
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      WHERE short_code = ?
    `;
    if (!includeInactive) {
      sql += ' AND is_active = 1';
    }

    const row = db.prepare(sql).get(shortCode);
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
    const result = stmt.run(id);
    return result.changes > 0;
  }

  static reactivate(id) {
    const stmt = db.prepare(`
      UPDATE urls 
      SET is_active = 1 
      WHERE id = ?
    `);
    const result = stmt.run(id);
    return result.changes > 0;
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

  static list(offset = 0, limit = 100, includeInactive = true) {
    let sql = `
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
    `;
    if (!includeInactive) {
      sql += ' WHERE is_active = 1';
    }
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';

    const rows = db.prepare(sql).all(limit, offset);
    return rows.map(row => this._formatRow(row));
  }

  static search(keyword, offset = 0, limit = 100) {
    const likePattern = `%${keyword}%`;
    
    const rows = db.prepare(`
      SELECT id, short_code, original_url, custom_code, created_at, 
             expires_at, access_count, is_active
      FROM urls 
      WHERE short_code LIKE ? OR original_url LIKE ?
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(likePattern, likePattern, limit, offset);
    
    return rows.map(row => this._formatRow(row));
  }

  static searchCount(keyword) {
    const likePattern = `%${keyword}%`;
    const row = db.prepare(`
      SELECT COUNT(*) as count 
      FROM urls 
      WHERE short_code LIKE ? OR original_url LIKE ?
    `).get(likePattern, likePattern);
    return row ? row.count : 0;
  }

  static count(includeInactive = true) {
    let sql = 'SELECT COUNT(*) as count FROM urls';
    if (!includeInactive) {
      sql += ' WHERE is_active = 1';
    }
    const row = db.prepare(sql).get();
    return row ? row.count : 0;
  }

  static _formatRow(row) {
    return {
      id: row.id,
      shortCode: row.short_code,
      originalUrl: row.original_url,
      customCode: row.custom_code === 1,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      accessCount: row.access_count || 0,
      isActive: row.is_active === 1
    };
  }
}

module.exports = UrlModel;
