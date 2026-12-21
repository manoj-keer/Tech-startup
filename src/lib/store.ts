import type { Notification, Project, PublicUser, User } from '@/types';
import { api, ApiError } from './api';

export const OFFICIAL_CHANNELS = {
  discord: 'https://discord.gg/gyTKYGNZT9',
  instagram: 'https://www.instagram.com/thecreators.pvt.ltd?utm_source=qr&psln=NzRmamxsN2hueTlv',
  email: 'thecreators.pvt.ltd@gmail.com',
};

export function sanitizePublicUser(user: User): PublicUser {
  const { passwordHash: _, ...publicUser } = user;
  return publicUser;
}

export function generateProjectId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let random = '';
  for (const byte of bytes) random += chars[byte % chars.length];
  return `TCR-2026-${random}`;
}

interface AuthResult {
  success: boolean;
  user?: PublicUser;
  error?: string;
  code?: string;
}

interface RegistrationResult {
  success: boolean;
  requiresEmailVerification?: boolean;
  emailSent?: boolean;
  message?: string;
  error?: string;
}

/**
 * Transient browser state only. Identity, projects, notifications, password
 * hashes, reset tokens, and sessions are never written to Web Storage.
 */
class AppStore {
  private sessionUser: PublicUser | null = null;
  private sessionChecked = false;
  private sessionCheckPromise: Promise<PublicUser | null> | null = null;
  private projects: Project[] = [];
  private notifications: Notification[] = [];
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      // Remove credentials, profiles, projects, reset tokens, and cached sessions
      // written by older releases. Theme and language preferences use other keys.
      for (const storageName of ['localStorage', 'sessionStorage'] as const) {
        try {
          const storage = window[storageName];
          const legacyKeys: string[] = [];
          for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key?.startsWith('tc_store_')) legacyKeys.push(key);
          }
          for (const key of legacyKeys) storage.removeItem(key);
        } catch {
          // Storage can be unavailable in privacy modes; the server remains authoritative.
        }
      }
      void this.checkSession();
    }
  }

  public subscribe(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  private emit() {
    for (const callback of this.listeners) {
      try {
        callback();
      } catch {
        // A view listener must not break authentication state synchronization.
      }
    }
  }

  private setSessionUserInternal(user: PublicUser | null) {
    const changed = this.sessionUser?.id !== user?.id;
    this.sessionUser = user;
    if (!user || changed) {
      this.projects = [];
      this.notifications = [];
    }
    this.emit();
  }

  public isSessionChecked(): boolean {
    return this.sessionChecked;
  }

  public getSessionUser(): PublicUser | null {
    return this.sessionUser;
  }

  public async checkSession(): Promise<PublicUser | null> {
    if (this.sessionCheckPromise) return this.sessionCheckPromise;
    this.sessionCheckPromise = (async () => {
      try {
        const response = await api<{ ok: boolean; authenticated?: boolean; user: PublicUser | null }>('/api/auth/me');
        if (response.ok && response.user) {
          this.sessionChecked = true;
          this.setSessionUserInternal(response.user);
          void this.syncServerProjects().catch(() => {});
          return response.user;
        }
        this.setSessionUserInternal(null);
        return null;
      } catch {
        // Fail closed: there is no cached identity to restore after a reload.
        this.setSessionUserInternal(null);
        return null;
      } finally {
        this.sessionChecked = true;
        this.sessionCheckPromise = null;
        this.emit();
      }
    })();
    return this.sessionCheckPromise;
  }

  public async login(email: string, password: string, turnstileToken?: string | null): Promise<AuthResult> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) return { success: false, error: 'Email and password are required.' };
    try {
      const response = await api<{ ok: boolean; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password, ...(turnstileToken ? { turnstileToken } : {}) }),
      });
      if (!response.ok || !response.user) return { success: false, error: 'Invalid email or password.' };
      this.sessionChecked = true;
      this.setSessionUserInternal(response.user);
      void this.syncServerProjects().catch(() => {});
      return { success: true, user: response.user };
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      return {
        success: false,
        error: apiError?.message || 'Invalid email or password.',
        code: typeof apiError?.data.code === 'string' ? apiError.data.code : undefined,
      };
    }
  }

  public async register(params: {
    name: string;
    email: string;
    passwordPlain: string;
    phone?: string;
    age?: number;
    turnstileToken?: string | null;
  }): Promise<RegistrationResult> {
    try {
      const response = await api<{
        ok: boolean;
        requiresEmailVerification?: boolean;
        emailSent?: boolean;
        message?: string;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: params.name.trim(),
          email: params.email.trim().toLowerCase(),
          password: params.passwordPlain,
          phone: params.phone?.trim() || null,
          age: params.age ?? null,
          ...(params.turnstileToken ? { turnstileToken: params.turnstileToken } : {}),
        }),
      });
      return {
        success: response.ok,
        requiresEmailVerification: response.requiresEmailVerification !== false,
        emailSent: response.emailSent,
        message: response.message,
      };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Registration failed.' };
    }
  }

  public async resendVerification(email: string): Promise<{ success: boolean; message?: string; error?: string }> {
    try {
      const response = await api<{ ok: boolean; message?: string }>('/api/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      return { success: response.ok, message: response.message };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unable to resend verification.' };
    }
  }

  public async verifyEmail(token: string): Promise<{ success: boolean; message?: string; error?: string }> {
    try {
      const response = await api<{ ok: boolean; message?: string }>('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      return { success: response.ok, message: response.message };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unable to verify this link.' };
    }
  }

  public async logout(): Promise<void> {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // Local transient state is cleared even if the network request fails.
    } finally {
      this.sessionChecked = true;
      this.setSessionUserInternal(null);
    }
  }

  public async loginWithGoogleCredential(credential: string): Promise<AuthResult> {
    try {
      const response = await api<{ ok: boolean; user: PublicUser }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ credential }),
      });
      if (!response.ok || !response.user) return { success: false, error: 'Google authentication failed.' };
      this.sessionChecked = true;
      this.setSessionUserInternal(response.user);
      void this.syncServerProjects().catch(() => {});
      return { success: true, user: response.user };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Google authentication failed.' };
    }
  }

  public async syncServerProjects(): Promise<void> {
    const user = this.sessionUser;
    if (!user) return;
    const [projectResponse, notificationResponse] = await Promise.all([
      api<{ ok: boolean; projects: Project[] }>('/api/projects'),
      api<{ ok: boolean; notifications: Notification[] }>('/api/notifications'),
    ]);
    if (projectResponse.ok && Array.isArray(projectResponse.projects)) this.projects = projectResponse.projects;
    if (notificationResponse.ok && Array.isArray(notificationResponse.notifications)) {
      this.notifications = notificationResponse.notifications;
    }
    this.emit();
  }

  public getProjects(userId?: string): Project[] {
    const user = this.sessionUser;
    if (!user || (userId && userId !== user.id)) return [];
    return this.projects.filter((project) => project.clientId === user.id).map((project) => ({ ...project }));
  }

  public getProjectByPublicId(publicId: string): Project | undefined {
    return this.getProjects().find((project) => project.projectId.toUpperCase() === publicId.trim().toUpperCase());
  }

  public async claimProject(token: string): Promise<{ success: boolean; message?: string; error?: string }> {
    try {
      const response = await api<{ ok: boolean; projectId: string }>('/api/projects/claim', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      if (!response.ok || !response.projectId) {
        return { success: false, error: 'The server did not confirm the project claim.' };
      }
      await this.syncServerProjects().catch(() => {});
      return { success: true, message: `Project ${response.projectId} claimed successfully.` };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Unable to claim this project.' };
    }
  }

  public addProject(project: Project): void {
    if (!this.sessionUser || project.clientId !== this.sessionUser.id) return;
    if (!this.projects.some((item) => item.id === project.id || item.projectId === project.projectId)) {
      this.projects.unshift(project);
      this.emit();
    }
  }

  public async updateUserProfile(
    userId: string,
    data: { name?: string; phone?: string; age?: number | null },
  ): Promise<{ success: boolean; error?: string }> {
    if (!this.sessionUser || this.sessionUser.id !== userId) return { success: false, error: 'Authentication required.' };
    try {
      const response = await api<{ ok: boolean; user: PublicUser }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      this.setSessionUserInternal(response.user);
      return { success: response.ok };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Profile update failed.' };
    }
  }

  public async changePassword(
    _userId: string,
    currentPlain: string,
    newPlain: string,
  ): Promise<{ success: boolean; error?: string }> {
    if (!currentPlain || !newPlain || newPlain.length < 8) {
      return { success: false, error: 'Current password and a new password of at least 8 characters are required.' };
    }
    try {
      const response = await api<{ ok: boolean }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: currentPlain, newPassword: newPlain }),
      });
      return { success: response.ok };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Password update failed.' };
    }
  }

  public async requestPasswordReset(
    email: string,
    turnstileToken?: string | null,
  ): Promise<{ success: boolean; message?: string; error?: string; code?: string }> {
    try {
      const response = await api<{ ok: boolean; message?: string; code?: string }>('/api/auth/forgot', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), ...(turnstileToken ? { turnstileToken } : {}) }),
      });
      return { success: response.ok, message: response.message, code: response.code };
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      return {
        success: false,
        error: apiError?.message || 'Password reset request failed.',
        code: typeof apiError?.data.code === 'string' ? apiError.data.code : undefined,
      };
    }
  }

  public async completePasswordReset(
    token: string,
    newPlain: string,
    turnstileToken?: string | null,
  ): Promise<{ success: boolean; error?: string }> {
    if (!token.trim() || newPlain.length < 8) return { success: false, error: 'A valid token and new password are required.' };
    try {
      const response = await api<{ ok: boolean }>('/api/auth/reset', {
        method: 'POST',
        body: JSON.stringify({ token: token.trim(), password: newPlain, ...(turnstileToken ? { turnstileToken } : {}) }),
      });
      return { success: response.ok };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Password reset failed.' };
    }
  }

  public async validateResetToken(token: string): Promise<{ valid: boolean; error?: string }> {
    if (!token.trim()) return { valid: false, error: 'Reset token is required.' };
    try {
      const response = await api<{ ok: boolean; valid: boolean; error?: string }>(
        `/api/auth/reset/validate?token=${encodeURIComponent(token.trim())}`,
      );
      return response.valid ? { valid: true } : { valid: false, error: response.error || 'Invalid or expired reset token.' };
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Invalid or expired reset token.' };
    }
  }

  public getNotifications(userId: string): Notification[] {
    if (this.sessionUser?.id !== userId) return [];
    return this.notifications.map((notification) => ({ ...notification }));
  }

  public async markAllNotificationsRead(userId: string): Promise<boolean> {
    if (this.sessionUser?.id !== userId) return false;
    try {
      await api('/api/notifications/read-all', { method: 'PATCH' });
      this.notifications = this.notifications.map((notification) => ({ ...notification, read: true }));
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  // Retained for callers that used the old local audit helper. Audits are
  // server-side only; browser callers cannot create persistent audit records.
  public logAudit(_actor: string, _action: string, _detail?: string): void {
    // Intentionally no browser persistence.
  }
}

export const store = new AppStore();
