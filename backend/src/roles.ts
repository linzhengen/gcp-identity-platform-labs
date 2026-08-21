/**
 * ロール / グループの定義。
 *
 * Identity Platform には「ロール」「グループ」という組み込みのエンティティが存在しないため、
 * アプリ側でマスタを定義し、ユーザーへの割り当てをカスタムクレームとして保存する。
 * 割り当ての実体は Identity Platform のユーザーレコード上にあるので、
 * IdP (Keycloak) 側のロール定義には一切依存しない。
 */

/** アプリが認可判定に使うロール。 */
export const APP_ROLES = ['app-admin', 'app-editor', 'app-viewer'] as const;
export type AppRole = (typeof APP_ROLES)[number];

/**
 * グループ。組織上のまとまりを表し、内包するロールへ展開される。
 * 「ロールを直接付ける」「グループで束ねる」のどちらでも運用できるようにしている。
 */
export const APP_GROUPS: Record<string, readonly AppRole[]> = {
  'platform-admins': ['app-admin', 'app-editor'],
  engineering: ['app-editor'],
  everyone: ['app-viewer'],
};

export type AppGroup = keyof typeof APP_GROUPS;

/** 新規ユーザーに自動で付与するグループ。 */
export const DEFAULT_GROUPS: readonly string[] = ['everyone'];

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value);
}

export function isAppGroup(value: unknown): value is string {
  return typeof value === 'string' && Object.hasOwn(APP_GROUPS, value);
}

/**
 * 直接割り当てたロールとグループ由来のロールを合成した「実効ロール」を返す。
 * ID トークンに載せるのはこの実効ロールなので、認可判定側はグループを知らなくてよい。
 */
export function effectiveRoles(roles: readonly string[], groups: readonly string[]): AppRole[] {
  const fromGroups = groups.filter(isAppGroup).flatMap((group) => APP_GROUPS[group] ?? []);
  const all = [...roles.filter(isAppRole), ...fromGroups];
  return [...new Set(all)].sort();
}

/** カスタムクレームとして保存する形。1000 バイト制限があるので最小限に保つ。 */
export interface RoleClaims {
  roles: AppRole[];
  groups: string[];
  updatedAt: string;
}

export function buildRoleClaims(roles: readonly string[], groups: readonly string[]): RoleClaims {
  const validGroups = [...new Set(groups.filter(isAppGroup))].sort();

  return {
    roles: effectiveRoles(roles, validGroups),
    groups: validGroups,
    updatedAt: new Date().toISOString(),
  };
}
