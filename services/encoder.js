const config = require('../config');
const db = require('../db');
const { Mutex } = require('async-mutex');

const mutex = new Mutex();
const CHARS = config.shortCode.charset;
const BASE = CHARS.length;

const SCRAMBLE_SEED = 0x9E3779B1;
const XOR_MASK = 0x5A5A5A5A;

const SYSTEM_ID_START = 1000000;
const SYSTEM_ID_SAFETY_MARGIN = 100000000;

class IdGenerator {
  static getNextId() {
    const stmt = db.prepare(`
      UPDATE id_generator 
      SET next_id = last_insert_rowid(next_id + 1)
      WHERE name = 'url_id'
    `);
    
    const result = stmt.run();
    return result.lastInsertRowid;
  }

  static peekNextId() {
    const row = db.prepare('SELECT next_id FROM id_generator WHERE name = ?').get('url_id');
    return row ? row.next_id : 1000000;
  }

  static getMaxSystemId() {
    return this.peekNextId() + SYSTEM_ID_SAFETY_MARGIN;
  }
}

class Base62Encoder {
  static encode(id) {
    if (id < 0) throw new Error('ID must be non-negative');
    
    let encoded = '';
    let num = id;
    
    do {
      encoded = CHARS[num % BASE] + encoded;
      num = Math.floor(num / BASE);
    } while (num > 0);
    
    return encoded.padStart(config.shortCode.minLength, CHARS[0]);
  }

  static decode(shortCode) {
    let id = 0;
    
    for (let i = 0; i < shortCode.length; i++) {
      const char = shortCode[i];
      const value = CHARS.indexOf(char);
      
      if (value === -1) {
        throw new Error(`Invalid character '${char}' in short code`);
      }
      
      id = id * BASE + value;
    }
    
    return id;
  }

  static encodeObfuscated(id) {
    const xored = id ^ XOR_MASK;
    const scrambled = this.xorshift32(xored);
    return this.encode(scrambled);
  }

  static decodeObfuscated(shortCode) {
    const scrambled = this.decode(shortCode);
    const xored = this.xorshift32Reverse(scrambled);
    return xored ^ XOR_MASK;
  }

  static xorshift32(x) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x >>> 0;
  }

  static xorshift32Reverse(x) {
    x = this.reverseXorShift(x, 5);
    x = this.reverseXorShiftRight(x, 17);
    x = this.reverseXorShift(x, 13);
    return x >>> 0;
  }

  static reverseXorShift(x, shift) {
    let result = x;
    for (let i = 0; i < 32 / shift + 1; i++) {
      result ^= (result << shift) >>> 0;
    }
    return result;
  }

  static reverseXorShiftRight(x, shift) {
    let result = x;
    for (let i = 0; i < 32 / shift + 1; i++) {
      result ^= result >>> shift;
    }
    return result;
  }
}

class ShortCodeGenerator {
  static async generate(maxRetries = 20) {
    const release = await mutex.acquire();
    try {
      let attempts = 0;
      while (attempts < maxRetries) {
        const id = IdGenerator.getNextId();
        const shortCode = Base62Encoder.encodeObfuscated(id);
        
        const exists = db.prepare('SELECT id FROM urls WHERE short_code = ?').get(shortCode);
        if (!exists) {
          return shortCode;
        }
        
        attempts++;
        console.warn(`[ShortCodeGenerator] Conflict detected for code ${shortCode} (attempt ${attempts}/${maxRetries}), skipping to next ID...`);
      }
      
      console.warn(`[ShortCodeGenerator] Sequential IDs exhausted, trying random offset...`);
      for (let i = 0; i < 50; i++) {
        const randomOffset = Math.floor(Math.random() * 100000) + 10000;
        const id = IdGenerator.getNextId() + randomOffset;
        const shortCode = Base62Encoder.encodeObfuscated(id);
        
        const exists = db.prepare('SELECT id FROM urls WHERE short_code = ?').get(shortCode);
        if (!exists) {
          console.log(`[ShortCodeGenerator] Found available code ${shortCode} with random offset after ${attempts} sequential attempts`);
          return shortCode;
        }
      }
      
      throw new Error(`Failed to generate unique short code after ${maxRetries + 50} attempts`);
    } finally {
      release();
    }
  }

  static isValidCustomCode(shortCode) {
    const result = {
      valid: true,
      errors: []
    };

    if (typeof shortCode !== 'string') {
      result.valid = false;
      result.errors.push('短码必须是字符串');
      return result;
    }

    if (shortCode.length < config.shortCode.minLength) {
      result.valid = false;
      result.errors.push(`短码长度不能少于 ${config.shortCode.minLength} 个字符`);
    }

    if (shortCode.length > config.shortCode.maxLength) {
      result.valid = false;
      result.errors.push(`短码长度不能超过 ${config.shortCode.maxLength} 个字符`);
    }
    
    const validChars = new Set(CHARS);
    for (const char of shortCode) {
      if (!validChars.has(char)) {
        result.valid = false;
        result.errors.push(`短码包含非法字符 '${char}'，只能使用字母和数字`);
        break;
      }
    }
    
    if (config.shortCode.reservedWords.includes(shortCode.toLowerCase())) {
      result.valid = false;
      result.errors.push(`短码 '${shortCode}' 是系统保留字，不能使用`);
    }

    if (this.wouldConflictWithFutureSystemCode(shortCode)) {
      result.valid = false;
      result.errors.push(`短码 '${shortCode}' 可能与系统未来生成的短码冲突，请更换一个`);
    }
    
    return result;
  }

  static wouldConflictWithFutureSystemCode(shortCode) {
    try {
      const id = Base62Encoder.decodeObfuscated(shortCode);
      const maxSystemId = IdGenerator.getMaxSystemId();
      return id >= SYSTEM_ID_START && id <= maxSystemId;
    } catch (e) {
      return false;
    }
  }

  static isSystemGenerated(shortCode) {
    try {
      const id = Base62Encoder.decodeObfuscated(shortCode);
      if (id < SYSTEM_ID_START) return false;
      
      const row = db.prepare('SELECT custom_code FROM urls WHERE short_code = ?').get(shortCode);
      if (row) {
        return row.custom_code === 0;
      }
      
      return shortCode.length >= config.shortCode.minLength;
    } catch (e) {
      return false;
    }
  }

  static checkConflict(shortCode) {
    const row = db.prepare('SELECT id FROM urls WHERE short_code = ?').get(shortCode);
    return !!row;
  }

  static getConflictDetails(shortCode) {
    const row = db.prepare(`
      SELECT short_code, original_url, custom_code, created_at, is_active 
      FROM urls 
      WHERE short_code = ?
    `).get(shortCode);
    
    if (!row) return null;
    
    return {
      shortCode: row.short_code,
      originalUrl: row.original_url,
      customCode: row.custom_code === 1,
      createdAt: row.created_at,
      isActive: row.is_active === 1
    };
  }
}

module.exports = {
  IdGenerator,
  Base62Encoder,
  ShortCodeGenerator
};
