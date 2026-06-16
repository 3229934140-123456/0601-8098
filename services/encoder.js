const config = require('../config');
const db = require('../db');
const { Mutex } = require('async-mutex');

const mutex = new Mutex();
const CHARS = config.shortCode.charset;
const BASE = CHARS.length;

const SCRAMBLE_SEED = 0x9E3779B1;
const XOR_MASK = 0x5A5A5A5A;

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
  static async generate() {
    const release = await mutex.acquire();
    try {
      const id = IdGenerator.getNextId();
      return Base62Encoder.encodeObfuscated(id);
    } finally {
      release();
    }
  }

  static isValidCustomCode(shortCode) {
    if (typeof shortCode !== 'string') return false;
    if (shortCode.length < config.shortCode.minLength || shortCode.length > config.shortCode.maxLength) return false;
    
    const validChars = new Set(CHARS);
    for (const char of shortCode) {
      if (!validChars.has(char)) return false;
    }
    
    if (config.shortCode.reservedWords.includes(shortCode.toLowerCase())) return false;
    
    return true;
  }

  static isSystemGenerated(shortCode) {
    try {
      const id = Base62Encoder.decodeObfuscated(shortCode);
      return id > 0 && shortCode.length >= config.shortCode.minLength;
    } catch (e) {
      return false;
    }
  }

  static checkConflict(shortCode) {
    const row = db.prepare('SELECT id FROM urls WHERE short_code = ?').get(shortCode);
    return !!row;
  }
}

module.exports = {
  IdGenerator,
  Base62Encoder,
  ShortCodeGenerator
};
