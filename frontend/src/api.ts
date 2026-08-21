import type { User } from 'firebase/auth';

import { env } from './env';

export interface MeResponse {
  uid: string;
  email?: string;
  emailVerified: boolean;
  signInProvider?: string;
  roles: string[];
  groups: string[];
  issuedAt: string;
  expiresAt: string;
}

export interface BootstrapResponse {
  uid: string;
  assigned: boolean;
  roles: string[];
  groups: string[];
  refreshRequired: boolean;
}

export interface UserSummary {
  uid: string;
  email?: string;
  displayName?: string;
  disabled: boolean;
  providers: string[];
  roles: string[];
  groups: string[];
  rolesUpdatedAt?: string;
  lastSignInAt?: string;
}

export interface AdminUsersResponse {
  users: UserSummary[];
  nextPageToken?: string;
}

export interface RoleCatalog {
  roles: string[];
  groups: Array<{ name: string; roles: string[] }>;
}

export interface AssignResponse {
  user: UserSummary;
  refreshRequired: boolean;
  revoked: boolean;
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

  bootstrap: (user: User) =>
    request<BootstrapResponse>(user, '/api/session/bootstrap', { method: 'POST' }),

  roleCatalog: (user: User) => request<RoleCatalog>(user, '/api/roles'),

  adminUsers: (user: User) => request<AdminUsersResponse>(user, '/api/admin/users'),

  assignRoles: (user: User, uid: string, roles: string[], groups: string[]) =>
    request<AssignResponse>(user, `/api/admin/users/${encodeURIComponent(uid)}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ roles, groups }),
    }),
};
