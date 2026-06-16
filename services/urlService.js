const Joi = require('joi');
const config = require('../config');
const UrlModel = require('../models/url.model');
const { ShortCodeGenerator } = require('./encoder');
const malwareGuard = require('./malwareGuard');

const createUrlSchema = Joi.object({
  originalUrl: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .max(config.security.maxUrlLength)
    .required(),
  customCode: Joi.string()
    .min(config.shortCode.minLength)
    .max(config.shortCode.maxLength)
    .pattern(new RegExp(`^[${config.shortCode.charset}]+$`))
    .optional(),
  expiresAt: Joi.number()
    .integer()
    .min(Date.now())
    .optional(),
  expirationDays: Joi.number()
    .integer()
    .min(1)
    .max(3650)
    .optional(),
  allowDuplicate: Joi.boolean().default(false)
});

class UrlService {
  static async createShortUrl(data, clientIp = null) {
    const { error, value } = createUrlSchema.validate(data);
    if (error) {
      return { success: false, error: error.details[0].message };
    }

    const { originalUrl, customCode, expiresAt, expirationDays, allowDuplicate } = value;

    const malwareCheck = malwareGuard.checkUrl(originalUrl);
    if (!malwareCheck.safe) {
      return {
        success: false,
        error: 'URL blocked for security reasons',
        reasons: malwareCheck.reasons
      };
    }

    if (!allowDuplicate && !customCode) {
      const existingUrls = UrlModel.findByOriginalUrl(originalUrl);
      if (existingUrls.length > 0) {
        const existing = existingUrls[0];
        const now = Date.now();
        if (!existing.expiresAt || existing.expiresAt > now) {
          return {
            success: true,
            data: {
              shortCode: existing.shortCode,
              originalUrl: existing.originalUrl,
              shortUrl: `${config.server.baseUrl}/${existing.shortCode}`,
              createdAt: existing.createdAt,
              expiresAt: existing.expiresAt,
              isNew: false,
              warnings: malwareCheck.warnings
            }
          };
        }
      }
    }

    let shortCode;
    let isCustom = false;

    if (customCode) {
      if (!ShortCodeGenerator.isValidCustomCode(customCode)) {
        return { success: false, error: 'Invalid custom short code format or reserved word' };
      }

      if (ShortCodeGenerator.checkConflict(customCode)) {
        return { success: false, error: 'Custom short code already exists' };
      }

      shortCode = customCode;
      isCustom = true;
    } else {
      shortCode = await ShortCodeGenerator.generate();
    }

    let finalExpiresAt = expiresAt;
    if (!finalExpiresAt && expirationDays) {
      finalExpiresAt = Date.now() + expirationDays * 24 * 60 * 60 * 1000;
    }

    const urlId = UrlModel.create({
      shortCode,
      originalUrl,
      customCode: isCustom,
      expiresAt: finalExpiresAt,
      createdByIp: clientIp
    });

    const createdUrl = UrlModel.findById(urlId);

    return {
      success: true,
      data: {
        id: createdUrl.id,
        shortCode: createdUrl.shortCode,
        originalUrl: createdUrl.originalUrl,
        shortUrl: `${config.server.baseUrl}/${createdUrl.shortCode}`,
        customCode: createdUrl.customCode,
        createdAt: createdUrl.createdAt,
        expiresAt: createdUrl.expiresAt,
        isNew: true,
        warnings: malwareCheck.warnings
      }
    };
  }

  static getShortUrlInfo(shortCode) {
    const url = UrlModel.findByShortCode(shortCode);
    if (!url) {
      return { success: false, error: 'Short URL not found or expired' };
    }

    return {
      success: true,
      data: {
        shortCode: url.shortCode,
        originalUrl: url.originalUrl,
        shortUrl: `${config.server.baseUrl}/${url.shortCode}`,
        customCode: url.customCode,
        createdAt: url.createdAt,
        expiresAt: url.expiresAt,
        accessCount: url.accessCount,
        isActive: url.isActive
      }
    };
  }

  static listUrls(offset = 0, limit = 100) {
    const urls = UrlModel.list(offset, limit);
    const total = UrlModel.count();

    return {
      success: true,
      data: {
        urls: urls.map(u => ({
          shortCode: u.shortCode,
          originalUrl: u.originalUrl,
          shortUrl: `${config.server.baseUrl}/${u.shortCode}`,
          customCode: u.customCode,
          createdAt: u.createdAt,
          expiresAt: u.expiresAt,
          accessCount: u.accessCount,
          isActive: u.isActive
        })),
        total,
        offset,
        limit
      }
    };
  }

  static deleteShortUrl(shortCode) {
    const url = UrlModel.findByShortCode(shortCode);
    if (!url) {
      return { success: false, error: 'Short URL not found' };
    }

    UrlModel.deactivate(url.id);
    return { success: true, data: { shortCode, deleted: true } };
  }

  static cleanupExpiredUrls() {
    const deletedCount = UrlModel.deleteExpired();
    return { success: true, data: { deletedCount } };
  }
}

module.exports = UrlService;
