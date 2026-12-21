const PLACEHOLDER_SECRET_PREFIXES = [
    'replace_with',
    'use_a_unique_password',
    'change_me',
    'changeme',
    'your_secure_',
    'your-secret-',
];
/** Reject empty and obvious template values before they can become credentials. */
export function isPlaceholderSecret(value) {
    const normalized = value?.trim().toLowerCase() || '';
    if (!normalized)
        return true;
    return PLACEHOLDER_SECRET_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}
/** Return the first usable referral-signing secret from server configuration. */
export function referralSecretFromEnv() {
    for (const value of [
        process.env.REFERRAL_HMAC_SECRET,
        process.env.SESSION_SECRET,
        process.env.JWT_SECRET,
    ]) {
        if (!isPlaceholderSecret(value))
            return value.trim();
    }
    return null;
}
/** Fail closed when production configuration contains no usable security inputs. */
export function assertProductionSecurityConfig() {
    if (!process.env.FRONTEND_URL?.trim()) {
        throw new Error('FRONTEND_URL is required in production.');
    }
    if (!referralSecretFromEnv()) {
        throw new Error('A non-placeholder REFERRAL_HMAC_SECRET or SESSION_SECRET is required in production.');
    }
}
