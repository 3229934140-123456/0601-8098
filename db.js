const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const config = require('./config');

const dbDir = path.dirname(config.database.path);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(config.database.path);

db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS urls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      short_code TEXT UNIQUE NOT NULL,
      original_url TEXT NOT NULL,
      custom_code INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      access_count INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_by_ip TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_short_code ON urls(short_code);
    CREATE INDEX IF NOT EXISTS idx_expires_at ON urls(expires_at);
    CREATE INDEX IF NOT EXISTS idx_original_url ON urls(original_url);
    CREATE INDEX IF NOT EXISTS idx_active ON urls(is_active);

    CREATE TABLE IF NOT EXISTS url_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url_id INTEGER NOT NULL,
      accessed_at INTEGER NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      referer TEXT,
      FOREIGN KEY (url_id) REFERENCES urls(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_stats_url_id ON url_stats(url_id);
    CREATE INDEX IF NOT EXISTS idx_stats_accessed_at ON url_stats(accessed_at);

    CREATE TABLE IF NOT EXISTS id_generator (
      name TEXT PRIMARY KEY,
      next_id INTEGER DEFAULT 1000000
    );

    INSERT OR IGNORE INTO id_generator (name, next_id) VALUES ('url_id', 1000000);
  `);
}

initDatabase();

module.exports = db;
