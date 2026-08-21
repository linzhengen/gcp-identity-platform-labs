import { useEffect, useState } from 'react';

import type { RoleCatalog, UserSummary } from './api';

interface Props {
  user: UserSummary;
  catalog: RoleCatalog;
  disabled: boolean;
  onSubmit: (roles: string[], groups: string[]) => void;
}

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/**
 * 1 ユーザー分のロール / グループ割り当てフォーム。
 *
 * roles はユーザーへ直接付与するロール、groups はグループ経由でロールを束ねたもの。
 * バックエンドは両者を合成した「実効ロール」をカスタムクレームへ書き込む。
 */
export function RoleEditor({ user, catalog, disabled, onSubmit }: Props) {
  // グループ由来のロールはサーバー側で合成されるため、編集対象は直接付与分のみ
  const groupDerived = new Set(
    user.groups.flatMap((name) => catalog.groups.find((g) => g.name === name)?.roles ?? []),
  );

  const [roles, setRoles] = useState<string[]>(user.roles.filter((r) => !groupDerived.has(r)));
  const [groups, setGroups] = useState<string[]>(user.groups);

  // 保存後にサーバーから返ってきた値へ同期する
  useEffect(() => {
    const derived = new Set(
      user.groups.flatMap((name) => catalog.groups.find((g) => g.name === name)?.roles ?? []),
    );
    setRoles(user.roles.filter((r) => !derived.has(r)));
    setGroups(user.groups);
  }, [user, catalog]);

  return (
    <div className="user-row">
      <div className="user-row__head">
        <strong>{user.email ?? user.uid}</strong>
        <span className="muted">{user.providers.join(', ')}</span>
      </div>

      <div className="chips">
        <span className="chips__label">グループ</span>
        {catalog.groups.map((group) => (
          <label key={group.name} className="chip" title={`→ ${group.roles.join(', ')}`}>
            <input
              type="checkbox"
              checked={groups.includes(group.name)}
              disabled={disabled}
              onChange={() => setGroups((current) => toggle(current, group.name))}
            />
            {group.name}
          </label>
        ))}
      </div>

      <div className="chips">
        <span className="chips__label">ロール</span>
        {catalog.roles.map((role) => (
          <label key={role} className={`chip${groupDerived.has(role) ? ' chip--derived' : ''}`}>
            <input
              type="checkbox"
              checked={roles.includes(role) || groupDerived.has(role)}
              disabled={disabled || groupDerived.has(role)}
              onChange={() => setRoles((current) => toggle(current, role))}
            />
            {role}
            {groupDerived.has(role) ? <span className="muted"> (グループ由来)</span> : null}
          </label>
        ))}
      </div>

      <div className="user-row__foot">
        <span className="muted">
          実効ロール: {user.roles.join(', ') || '(なし)'}
          {user.rolesUpdatedAt ? ` / 更新: ${new Date(user.rolesUpdatedAt).toLocaleString()}` : ''}
        </span>
        <button disabled={disabled} onClick={() => onSubmit(roles, groups)}>
          保存
        </button>
      </div>
    </div>
  );
}
