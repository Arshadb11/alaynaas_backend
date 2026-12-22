const { redis } = require('../config/redis');
const config = require('../config/env');
const winstonLogger = require('../config/winston');

/**
 * Redis-backed rate limiter for the admin login endpoint, by IP address.
 *
 * Only FAILED attempts count (wrong email/password, disabled account). A successful login clears the
 * counter, so signing out and back in, or switching accounts, never locks anyone out.
 * After LOGIN_MAX_ATTEMPTS failures (default 5) the IP waits LOGIN_WINDOW_MINUTES (default 15).
 * If Redis is unreachable the limiter fails open (login still works).
 */
function loginRateLimiter() {
  return async (req, res, next) => {
    if (config.nodeEnv === 'development') return next();

    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    const key = `ratelimit:login:${ip}`;
    const max = config.rateLimit.loginMaxAttempts;
    const windowSec = config.rateLimit.loginWindowMinutes * 60;

    let failures = 0;
    try { failures = Number(await redis.get(key)) || 0; } catch (e) {
      winstonLogger.error('Rate limit check failed', { key, error: e.message });
      return next(); // fail open
    }

    if (failures >= max) {
      let retryAfter = windowSec;
      try { retryAfter = Math.max(1, await redis.ttl(key)); } catch { /* keep default */ }
      winstonLogger.security('Login rate limit exceeded', { ip, retryAfter });
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `Too many failed login attempts. Please try again in ${Math.ceil(retryAfter / 60)} minute${retryAfter > 60 ? 's' : ''}.`,
        retryAfter,
      });
    }

    // Update the counter once the result is known. waitUntil keeps Vercel from pausing before it is saved.
    const done = new Promise((resolve) => {
      res.on('finish', () => {
        let op = Promise.resolve();
        if (res.statusCode === 401 || res.statusCode === 403) op = redis.multi().incr(key).expire(key, windowSec).exec();
        else if (res.statusCode >= 200 && res.statusCode < 300) op = redis.del(key);
        op.catch((e) => winstonLogger.error('Rate limit update failed', { key, error: e.message })).finally(resolve);
      });
      res.on('close', () => setTimeout(resolve, 3000));
    });
    try { require('@vercel/functions').waitUntil(done); } catch { /* not on Vercel */ }

    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - failures)));
    next();
  };
}

module.exports = { loginRateLimiter };
