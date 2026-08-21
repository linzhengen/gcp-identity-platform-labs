import type { User } from 'firebase/auth';

import { env } from './env';

export interface MeResponse {
  uid: string;
  email?: string;
  emailVerified: boolean;
  signInProvider?: string;
  roles: string[];
  issuedAt: string;
  expiresAt: string;
}

export interface SyncRolesResponse {
  uid: string;
  roles: string[];
  refreshRequired: boolean;
}

export interface AdminUsersResponse {
  users: Array<{
    uid: string;
    email?: string;
    displayName?: string;
    disabled: boolean;
    providers: string[];
    roles: string[];
    lastSignInAt?: string;
  }>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(
  user: User,
  path: string,
  init: RequestInit = {},
  forceRefresh = false,
): Promise<T> {
  // Identity Platform の ID トークン。既定で 1 時間有効で、SDK が自動更新する。
  const idToken = await user.getIdToken(forceRefresh);

  const response = await fetch(`${env.apiBaseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
      Authorization: `Bearer ${idToken}`,
    },
  });

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const message =
      (payload as { error?: { message?: string } } | null)?.error?.message ??
      `${response.status} ${response.statusText}`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

export const api = {
  me: (user: User, forceRefresh = false) => request<MeResponse>(user, '/api/me', {}, forceRefresh),

  syncRoles: (user: User, keycloakIdToken: string) =>
    request<SyncRolesResponse>(user, '/api/sync-roles', {
      method: 'POST',
      body: JSON.stringify({ keycloakIdToken }),
    }),

  adminUsers: (user: User) => request<AdminUsersResponse>(user, '/api/admin/users'),
};
