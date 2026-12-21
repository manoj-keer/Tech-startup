import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Forward rejected async route handlers to Express 4's error middleware. */
export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

export function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function requestEmail(req: Request): string {
  const value = req.body?.email;
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

interface RateLimitOptions {
  windowMs?: number;
  max: number;
  key?: (req: Request) => string;
  /** Optional shared scope for middleware mounted across several routes. */
  scope?: string;
}

interface Bucket {
  startedAt: number;
  count: number;
}

/**
 * Small fixed-window limiter for a single Node process.
 * Each middleware instance has its own counter so global and route limits do not
 * consume one another's allowance. Multi-instance deployments should use a
 * shared limiter at the infrastructure layer.
 */
export function rateLimit({ windowMs = 15 * 60 * 1000, max, key, scope }: RateLimitOptions): RequestHandler {
  const buckets = new Map<string, Bucket>();
  return (req, res, next) => {
    const now = Date.now();
    const identity = key ? key(req) : clientIp(req);
    const routeScope = scope || req.originalUrl.split('?')[0];
    const bucketKey = `${req.method}:${routeScope}:${identity}`;
    let bucket = buckets.get(bucketKey);

    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = { startedAt: now, count: 0 };
      buckets.set(bucketKey, bucket);
    }

    // Prevent a long-lived process from retaining unlimited route keys.
    if (buckets.size > 10000) {
      for (const [candidateKey, candidate] of buckets) {
        if (now - candidate.startedAt >= windowMs) buckets.delete(candidateKey);
      }
    }

    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - bucket.startedAt)) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        ok: false,
        error: 'Too many requests. Please wait a moment and try again.',
        code: 'RATE_LIMITED',
      });
    }

    next();
  };
}
