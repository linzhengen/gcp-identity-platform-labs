import type { UserRecord } from 'firebase-admin/auth';

import { userAuth } from './firebase.js';
import { config } from './config.js';
import { badRequest } from './http-error.js';
import {
  APP_GROUPS,
  APP_ROLES,
  DEFAULT_GROUPS,
  buildRoleClaims,
  isAppGroup,
  isAppRole,
  type AppRole,
} from './roles.js';

export interface UserSummary {
  uid: string;
  email?: string;
  displayName?: string;
  disabled: boolean;
  providers: string[];
  roles: AppRole[];
  groups: string[];
  rolesUpdatedAt?: string;
  lastSignInAt?: string;
}

function readClaims(record: UserRecord): { roles: AppRole[]; groups: string[]; updatedAt?: string } {
  const claims = (record.customClaims ?? {}) as Record<string, unknown>;
  const roles = Array.isArray(claims.roles) ? claims.roles.filter(isAppRole) : [];
  const groups = Array.isArray(claims.groups) ? claims.groups.filter(isAppGroup) : [];
  const updatedAt = typeof claims.updatedAt === 'string' ? claims.updatedAt : undefined;

  return { roles, groups, updatedAt };
}

export function toSummary(record: UserRecord): UserSummary {
  const { roles, groups, updatedAt } = readClaims(record);

  return {
    uid: record.uid,
    email: record.email,
    displayName: record.displayName,
    disabled: record.disabled,
    providers: record.providerData.map((provider) => provider.providerId),
    roles,
    groups,
    rolesUpdatedAt: updatedAt,
    lastSignInAt: record.metadata.lastSignInTime,
  };
}

export async function listUsers(limit = 50, pageToken?: string) {
  const result = await userAuth.listUsers(limit, pageToken);
  return {
    users: result.users.map(toSummary),
    nextPageToken: result.pageToken,
  };
}

/**
 * ロール / グループの割り当てを書き換える。
 *
 * カスタムクレームは setCustomUserClaims が「全置換」なので、
 * ロール以外のクレームを保持したい場合は既存値とマージしてから書き込む。
 */
export async function assignRoles(
  uid: string,
  input: { roles?: unknown; groups?: unknown },
): Promise<UserSummary> {
  const roles = normalizeList(input.roles, 'roles');
  const groups = normalizeList(input.groups, 'groups');

  const unknownRoles = roles.filter((role) => !isAppRole(role));
  if (unknownRoles.length > 0) {
    throw badRequest(
      `未定義のロールです: ${unknownRoles.join(', ')} (利用可能: ${APP_ROLES.join(', ')})`,
    );
  }

  const unknownGroups = groups.filter((group) => !isAppGroup(group));
  if (unknownGroups.length > 0) {
    throw badRequest(
      `未定義のグループです: ${unknownGroups.join(', ')} (利用可能: ${Object.keys(APP_GROUPS).join(', ')})`,
    );
  }

  const record = await userAuth.getUser(uid);
  const existing = (record.customClaims ?? {}) as Record<string, unknown>;
  const roleClaims = buildRoleClaims(roles, groups);

  const merged = { ...existing, ...roleClaims };
  assertClaimsSize(merged);

  await userAuth.setCustomUserClaims(uid, merged);

  if (config.revokeOnRoleChange) {
    // 既存の ID トークンを即座に無効化する。クライアントは再サインインが必要。
    await userAuth.revokeRefreshTokens(uid);
  }

  return toSummary(await userAuth.getUser(uid));
}

/** 初回サインイン時に既定グループを付与する (未設定のユーザーのみ)。 */
export async function ensureDefaultGroups(uid: string): Promise<UserSummary | null> {
  const record = await userAuth.getUser(uid);
  const claims = (record.customClaims ?? {}) as Record<string, unknown>;

  if (Array.isArray(claims.roles) || Array.isArray(claims.groups)) {
    return null;
  }

  const roleClaims = buildRoleClaims([], DEFAULT_GROUPS);
  const merged = { ...claims, ...roleClaims };
  assertClaimsSize(merged);

  await userAuth.setCustomUserClaims(uid, merged);
  return toSummary(await userAuth.getUser(uid));
}

function normalizeList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw badRequest(`${field} は文字列の配列である必要があります。`);
  }
  return value as string[];
}

/** カスタムクレームは合計 1000 バイトまで。超えると Identity Platform 側で拒否される。 */
function assertClaimsSize(claims: Record<string, unknown>): void {
  const size = Buffer.byteLength(JSON.stringify(claims), 'utf8');
  if (size > 1000) {
    throw badRequest(`カスタムクレームが 1000 バイト制限を超えています (${size} バイト)。`);
  }
}
