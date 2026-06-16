const db = require('../db');

class StatsModel {
  static bulkInsert(records) {
    if (!records || records.length === 0) return 0;

    const placeholders = records.map(() => '(?, ?, ?, ?, ?)').join(', ');
    const values = [];
    
    records.forEach(record => {
      values.push(
        record.urlId,
        record.accessedAt,
        record.ipAddress || null,
        record.userAgent || null,
        record.referer || null
      );
    });

    const stmt = db.prepare(`
      INSERT INTO url_stats (url_id, accessed_at, ip_address, user_agent, referer)
      VALUES ${placeholders}
    `);

    const result = stmt.run(...values);
    return result.changes;
  }

  static insert(record) {
    const stmt = db.prepare(`
      INSERT INTO url_stats (url_id, accessed_at, ip_address, user_agent, referer)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      record.urlId,
      record.accessedAt,
      record.ipAddress || null,
      record.userAgent || null,
      record.referer || null
    );

    return result.lastInsertRowid;
  }

  static getUrlStats(urlId, startDate = null, endDate = null) {
    let sql = `
      SELECT 
        COUNT(*) as total_visits,
        COUNT(DISTINCT ip_address) as unique_visitors,
        MIN(accessed_at) as first_visit,
        MAX(accessed_at) as last_visit
      FROM url_stats
      WHERE url_id = ?
    `;
    
    const params = [urlId];
    
    if (startDate) {
      sql += ' AND accessed_at >= ?';
      params.push(startDate);
    }
    if (endDate) {
      sql += ' AND accessed_at <= ?';
      params.push(endDate);
    }

    return db.prepare(sql).get(...params);
  }

  static getDailyStats(urlId, days = 30) {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    
    const rows = db.prepare(`
      SELECT 
        DATE(accessed_at / 1000, 'unixepoch') as date,
        COUNT(*) as visits,
        COUNT(DISTINCT ip_address) as unique_visitors
      FROM url_stats
      WHERE url_id = ? AND accessed_at >= ?
      GROUP BY DATE(accessed_at / 1000, 'unixepoch')
      ORDER BY date DESC
    `).all(urlId, cutoff);

    return rows;
  }

  static getTopUrls(limit = 10, startDate = null) {
    let sql = `
      SELECT 
        u.short_code,
        u.original_url,
        COUNT(s.id) as visits
      FROM urls u
      LEFT JOIN url_stats s ON u.id = s.url_id
    `;
    
    const params = [];
    
    if (startDate) {
      sql += ' WHERE s.accessed_at >= ?';
      params.push(startDate);
    }
    
    sql += `
      GROUP BY u.id
      ORDER BY visits DESC
      LIMIT ?
    `;
    params.push(limit);

    return db.prepare(sql).all(...params);
  }

  static getTotalStats() {
    return db.prepare(`
      SELECT 
        (SELECT COUNT(*) FROM urls) as total_urls,
        (SELECT COUNT(*) FROM url_stats) as total_visits,
        (SELECT COUNT(DISTINCT ip_address) FROM url_stats) as total_unique_visitors
    `).get();
  }

  static cleanupOldRecords(retentionDays = 90) {
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const stmt = db.prepare('DELETE FROM url_stats WHERE accessed_at < ?');
    const result = stmt.run(cutoff);
    return result.changes;
  }
}

module.exports = StatsModel;
