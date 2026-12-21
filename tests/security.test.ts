import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net, { type Socket } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const messages: string[] = [];
let rejectMail = false;
const sockets = new Set<Socket>();
const smtpServer = net.createServer((socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.write('220 localhost ESMTP test\r\n');
  let buffer = '';
  let readingData = false;
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    if (readingData) {
      if (buffer.includes('\r\n.\r\n')) {
        if (!rejectMail) messages.push(buffer);
        buffer = '';
        readingData = false;
        socket.write(rejectMail ? '550 Mail rejected by test\r\n' : '250 OK\r\n');
      }
      return;
    }
    let lineEnd = buffer.indexOf('\r\n');
    while (lineEnd >= 0) {
      const line = buffer.slice(0, lineEnd);
      buffer = buffer.slice(lineEnd + 2);
      if (line === 'DATA') {
        readingData = true;
        buffer = '';
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (line === 'QUIT') {
        socket.write('221 Bye\r\n');
        socket.end();
      } else {
        socket.write('250 OK\r\n');
      }
      lineEnd = buffer.indexOf('\r\n');
    }
  });
});
smtpServer.listen(0, '127.0.0.1');
await once(smtpServer, 'listening');
const smtpAddress = smtpServer.address();
assert(smtpAddress && typeof smtpAddress === 'object');

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = '';
process.env.FRONTEND_URL = 'https://frontend.example.com';
process.env.REFERRAL_HMAC_SECRET = 'test-only-referral-secret-with-enough-entropy';
process.env.SESSION_SECRET = 'test-only-session-secret-with-enough-entropy';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(smtpAddress.port);
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.SMTP_ALLOW_UNAUTH = 'true';
process.env.SMTP_FROM = 'THE CREATORS <noreply@example.com>';
process.env.ADMIN_EMAIL = '';
process.env.TURNSTILE_SITE_KEY = '';
process.env.VITE_TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';
process.env.TURNSTILE_STRICT = 'false';

const { app } = await import('../server/app.js');
const apiServer = app.listen(0, '127.0.0.1');
await once(apiServer, 'listening');
const apiAddress = apiServer.address();
assert(apiAddress && typeof apiAddress === 'object');
const baseUrl = `http://127.0.0.1:${apiAddress.port}`;
const allowedOrigin = 'https://frontend.example.com';

interface TestResponse {
  status: number;
  headers: Headers;
  json: any;
}

async function request(
  path: string,
  options: { method?: string; body?: unknown; origin?: string | null; cookie?: string; referer?: string } = {},
): Promise<TestResponse> {
  const headers: Record<string, string> = { Accept: 'application/json', Connection: 'close' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.origin !== null) headers.Origin = options.origin || allowedOrigin;
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.referer) headers.Referer = options.referer;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: any = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  return { status: response.status, headers: response.headers, json };
}

async function nextMessage(index: number): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (messages.length > index) return messages[index];
    await delay(50);
  }
  throw new Error(`Timed out waiting for SMTP message ${index + 1}`);
}

function normalizedMessage(message: string): string {
  return message
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function tokenFromMessage(message: string, route: string): string {
  const normalized = normalizedMessage(message);
  const match = normalized.match(new RegExp(`${route}\\?token=([A-Za-z0-9_-]+)`));
  assert(match, `No ${route} token found in message`);
  return match[1];
}

after(async () => {
  apiServer.close();
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
});

test('CORS allows only the exact configured frontend origin', async () => {
  const allowed = await request('/api/auth/config', { origin: allowedOrigin });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), allowedOrigin);

  const denied = await request('/api/auth/config', { origin: 'https://attacker.vercel.app' });
  assert.equal(denied.status, 200);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});

test('email verification, project ownership, claiming, and reset origin safety', async () => {
  const email = `verified-${Date.now()}@example.com`;
  const password = 'initial-password-123';
  const messageIndex = messages.length;
  const registration = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Verified User', email, password },
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.json.emailSent, true);
  assert.equal(registration.json.user, undefined);

  const verificationMessage = await nextMessage(messageIndex);
  const verificationToken = tokenFromMessage(verificationMessage, '/verify-email');
  const verified = await request('/api/auth/verify-email', {
    method: 'POST', body: { token: verificationToken },
  });
  assert.equal(verified.status, 200);

  const login = await request('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert(cookie);

  const ownedProjectBody = {
    name: 'Spoofed Name', email: 'victim@example.com', title: 'Owned project title',
    description: 'A sufficiently detailed project description for authorization testing.', service: 'website-development',
    attachments: [],
  };
  const project = await request('/api/projects', {
    method: 'POST', cookie, body: ownedProjectBody,
  });
  assert.equal(project.status, 201);
  assert.equal(project.json.project.clientEmail, email);
  assert.equal(project.json.project.clientName, 'Verified User');
  assert(project.json.project.clientId);
  const duplicateOwnedProject = await request('/api/projects', {
    method: 'POST', cookie, body: ownedProjectBody,
  });
  assert.equal(duplicateOwnedProject.status, 200);
  assert.equal(duplicateOwnedProject.json.duplicate, true);
  assert.equal(duplicateOwnedProject.json.projectId, project.json.projectId);

  const publicClaimMessageIndex = messages.length;
  const publicProjectBody = {
    name: 'Verified User', email, title: 'Public unclaimed project',
    description: 'A public project request that can be claimed after verification.', service: 'website-development',
    attachments: [],
  };
  const publicProject = await request('/api/projects', {
    method: 'POST', body: publicProjectBody,
  });
  assert.equal(publicProject.status, 201);
  assert.equal(publicProject.json.project.clientId, null);
  assert.equal(publicProject.json.claimEmailSent, true);
  const publicClaimMessage = await nextMessage(publicClaimMessageIndex);
  const duplicatePublicProject = await request('/api/projects', {
    method: 'POST', body: publicProjectBody,
  });
  assert.equal(duplicatePublicProject.status, 200);
  assert.equal(duplicatePublicProject.json.duplicate, true);
  assert.equal(duplicatePublicProject.json.projectId, publicProject.json.projectId);
  assert.equal(duplicatePublicProject.json.claimEmailSent, null);
  await delay(100);
  assert.equal(messages.length, publicClaimMessageIndex + 1);
  const projectClaimToken = tokenFromMessage(publicClaimMessage, '/claim-project');
  const anonymousClaim = await request('/api/projects/claim', {
    method: 'POST', body: { token: projectClaimToken },
  });
  assert.equal(anonymousClaim.status, 401);

  const otherEmail = `other-${Date.now()}@example.com`;
  const otherMessageIndex = messages.length;
  const otherRegistration = await request('/api/auth/register', {
    method: 'POST', body: { name: 'Other User', email: otherEmail, password: 'other-password-123' },
  });
  assert.equal(otherRegistration.status, 201);
  const otherVerification = await nextMessage(otherMessageIndex);
  const otherVerified = await request('/api/auth/verify-email', {
    method: 'POST', body: { token: tokenFromMessage(otherVerification, '/verify-email') },
  });
  assert.equal(otherVerified.status, 200);
  const otherLogin = await request('/api/auth/login', {
    method: 'POST', body: { email: otherEmail, password: 'other-password-123' },
  });
  assert.equal(otherLogin.status, 200);
  const otherCookie = otherLogin.headers.get('set-cookie')?.split(';')[0];
  assert(otherCookie);
  const wrongEmailClaim = await request('/api/projects/claim', {
    method: 'POST', cookie: otherCookie, body: { token: projectClaimToken },
  });
  assert.equal(wrongEmailClaim.status, 403);
  const claimed = await request('/api/projects/claim', {
    method: 'POST', cookie, body: { token: projectClaimToken },
  });
  assert.equal(claimed.status, 200);
  assert.equal(claimed.json.claimed, true);
  const reusedClaim = await request('/api/projects/claim', {
    method: 'POST', cookie, body: { token: projectClaimToken },
  });
  assert.equal(reusedClaim.status, 400);

  const deniedProject = await request(`/api/projects/${project.json.project.projectId}`, { cookie: otherCookie });
  assert.equal(deniedProject.status, 403);
  const anonymousProject = await request(`/api/projects/${project.json.project.projectId}`, { origin: allowedOrigin });
  assert.equal(anonymousProject.status, 401);

  const tooManyAttachments = await request('/api/projects', {
    method: 'POST',
    body: {
      name: 'Verified User', email, title: 'Attachment limit test',
      description: 'A project request used to verify attachment validation.', service: 'website-development',
      attachments: Array.from({ length: 4 }, () => ({ name: 'a.txt', size: 1, data: 'data:text/plain;base64,QQ==' })),
    },
  });
  assert.equal(tooManyAttachments.status, 400);

  const deniedReset = await request('/api/auth/forgot', {
    method: 'POST', origin: 'https://attacker.example.com', body: { email },
  });
  assert.equal(deniedReset.status, 403);

  const resetMessageIndex = messages.length;
  const resetRequest = await request('/api/auth/forgot', {
    method: 'POST', body: { email }, referer: 'https://attacker.example.com/steal',
  });
  assert.equal(resetRequest.status, 200);
  const resetMessage = await nextMessage(resetMessageIndex);
  const normalizedReset = normalizedMessage(resetMessage);
  assert(normalizedReset.includes('https://frontend.example.com/reset-password?token='), normalizedReset.slice(0, 1800));
  assert(!normalizedReset.includes('attacker.example.com'));
  const resetToken = tokenFromMessage(resetMessage, '/reset-password');

  const reset = await request('/api/auth/reset', {
    method: 'POST', body: { token: resetToken, password: 'replacement-password-456' },
  });
  assert.equal(reset.status, 200);
  const oldSession = await request('/api/projects', { cookie });
  assert.equal(oldSession.status, 401);
  const reusedReset = await request('/api/auth/reset', {
    method: 'POST', body: { token: resetToken, password: 'another-password-789' },
  });
  assert.equal(reusedReset.status, 400);
});

test('unverified password accounts cannot sign in', async () => {
  const email = `unverified-${Date.now()}@example.com`;
  const registration = await request('/api/auth/register', {
    method: 'POST', body: { name: 'Unverified User', email, password: 'password-123' },
  });
  assert.equal(registration.status, 201);
  const login = await request('/api/auth/login', {
    method: 'POST', body: { email, password: 'password-123' },
  });
  assert.equal(login.status, 403);
  assert.equal(login.json.code, 'EMAIL_VERIFICATION_REQUIRED');
});

test('reset delivery failures preserve prior tokens and do not enumerate accounts', async () => {
  const email = `reset-retry-${Date.now()}@example.com`;
  const registrationIndex = messages.length;
  const registration = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Reset Retry User', email, password: 'initial-reset-password-123' },
  });
  assert.equal(registration.status, 201);
  const verificationMessage = await nextMessage(registrationIndex);
  const verified = await request('/api/auth/verify-email', {
    method: 'POST', body: { token: tokenFromMessage(verificationMessage, '/verify-email') },
  });
  assert.equal(verified.status, 200);

  const firstResetIndex = messages.length;
  const firstReset = await request('/api/auth/forgot', {
    method: 'POST', body: { email },
  });
  assert.equal(firstReset.status, 200);
  assert.equal(firstReset.json.emailDispatched, null);
  const firstResetMessage = await nextMessage(firstResetIndex);
  const firstResetToken = tokenFromMessage(firstResetMessage, '/reset-password');

  rejectMail = true;
  try {
    const knownFailure = await request('/api/auth/forgot', {
      method: 'POST', body: { email },
    });
    const unknownFailure = await request('/api/auth/forgot', {
      method: 'POST', body: { email: `unknown-${Date.now()}@example.com` },
    });
    assert.equal(knownFailure.status, 200);
    assert.equal(unknownFailure.status, 200);
    assert.deepEqual(knownFailure.json, unknownFailure.json);
    assert.equal(knownFailure.json.emailDispatched, null);
  } finally {
    rejectMail = false;
  }

  // The failed replacement must not invalidate the earlier usable link.
  const reset = await request('/api/auth/reset', {
    method: 'POST', body: { token: firstResetToken, password: 'replacement-reset-password-456' },
  });
  assert.equal(reset.status, 200);
});

test('verification resend failure preserves the prior link and hides account state', async () => {
  const email = `resend-retry-${Date.now()}@example.com`;
  const registrationIndex = messages.length;
  const registration = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Resend Retry User', email, password: 'initial-resend-password-123' },
  });
  assert.equal(registration.status, 201);
  const verificationMessage = await nextMessage(registrationIndex);
  const originalToken = tokenFromMessage(verificationMessage, '/verify-email');

  rejectMail = true;
  try {
    const knownFailure = await request('/api/auth/resend-verification', {
      method: 'POST', body: { email },
    });
    const unknownFailure = await request('/api/auth/resend-verification', {
      method: 'POST', body: { email: `unknown-resend-${Date.now()}@example.com` },
    });
    assert.equal(knownFailure.status, 200);
    assert.equal(unknownFailure.status, 200);
    assert.deepEqual(knownFailure.json, unknownFailure.json);
  } finally {
    rejectMail = false;
  }

  const verified = await request('/api/auth/verify-email', {
    method: 'POST', body: { token: originalToken },
  });
  assert.equal(verified.status, 200);
});

test('contact inquiries require successful persistence and are rate limited', async () => {
  const body = { name: 'Test Sender', email: 'sender@example.com', subject: 'Test inquiry', message: 'This is a valid test inquiry.' };
  const saved = await request('/api/contact', { method: 'POST', body });
  assert.equal(saved.status, 201);
  const invalid = await request('/api/contact', { method: 'POST', body: { ...body, message: 'short' } });
  assert.equal(invalid.status, 400);

  let lastStatus = 0;
  for (let index = 0; index < 6; index += 1) {
    const response = await request('/api/contact', { method: 'POST', body: { ...body, message: 'short' } });
    lastStatus = response.status;
  }
  assert.equal(lastStatus, 429);
});

test('production refuses volatile fallback writes when storage is missing', async () => {
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const response = await request('/api/contact', {
      method: 'POST',
      body: { name: 'Production Test', email: 'production@example.com', subject: 'Storage check', message: 'This must not use volatile storage.' },
    });
    assert.equal(response.status, 503);
    assert.equal(response.json.ok, false);
  } finally {
    process.env.NODE_ENV = previousEnvironment;
  }
});

test('origin-less server requests remain compatible without weakening cookie CSRF', async () => {
  const publicValidation = await request('/api/auth/verify-email', {
    method: 'POST', origin: null, body: { token: '' },
  });
  assert.equal(publicValidation.status, 400);

  const cookieCsrf = await request('/api/auth/logout', {
    method: 'POST', origin: null, cookie: 'tc_session=invalid',
  });
  assert.equal(cookieCsrf.status, 403);

  const badReferer = await request('/api/auth/verify-email', {
    method: 'POST', origin: null, referer: 'https://attacker.example.com/steal', body: { token: 'invalid' },
  });
  assert.equal(badReferer.status, 403);
});
