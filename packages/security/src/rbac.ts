export type SystemRole =
  'OWNER' | 'ADMIN' | 'MANAGER' | 'MODERATOR' | 'SUPPORT_STAFF' | 'VIEWER' | 'MEMBER';

export const PERMISSIONS = {
  // Admin & System
  ADMIN_ALL: 'admin:all',
  CONFIG_READ: 'config:read',
  CONFIG_WRITE: 'config:write',
  KILL_SWITCH: 'config:kill_switch',
  RBAC_MANAGE: 'rbac:manage',

  // AI, Models & Credentials
  AI_TEST: 'ai:test',
  AI_CONFIGURE: 'ai:configure',
  AI_USAGE_READ: 'ai:usage_read',
  SECRET_ROTATE: 'secret:rotate',

  // Voice & Stats
  VOICE_CONFIGURE: 'voice:configure',
  STATS_CONFIGURE: 'stats:configure',

  // Tickets
  TICKETS_READ: 'tickets:read',
  TICKETS_MANAGE: 'tickets:manage',
  TICKETS_CLAIM: 'tickets:claim',
  TICKETS_NOTES: 'tickets:notes',
  TICKETS_RESOLVE: 'tickets:resolve',

  // Moderation
  MODERATION_READ: 'moderation:read',
  MODERATION_ACTION: 'moderation:action',
  MODERATION_RULES: 'moderation:rules',
  MODERATION_APPEALS: 'moderation:appeals',

  // Knowledge Base
  KNOWLEDGE_READ: 'knowledge:read',
  KNOWLEDGE_WRITE: 'knowledge:write',
  KNOWLEDGE_PUBLISH: 'knowledge:publish',

  // Product Catalog & Website
  CATALOG_READ: 'catalog:read',
  CATALOG_WRITE: 'catalog:write',
  CATALOG_SYNC: 'catalog:sync',
  CATALOG_APPROVE: 'catalog:approve',
  INTEGRATIONS_MANAGE: 'integrations:manage',

  // Audit & Error Logs
  AUDIT_READ: 'audit:read',
  ERRORS_READ: 'errors:read',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ROLE_PERMISSIONS: Record<SystemRole, Permission[]> = {
  OWNER: Object.values(PERMISSIONS),
  ADMIN: [
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.CONFIG_WRITE,
    PERMISSIONS.KILL_SWITCH,
    PERMISSIONS.RBAC_MANAGE,
    PERMISSIONS.AI_TEST,
    PERMISSIONS.AI_CONFIGURE,
    PERMISSIONS.AI_USAGE_READ,
    PERMISSIONS.SECRET_ROTATE,
    PERMISSIONS.VOICE_CONFIGURE,
    PERMISSIONS.STATS_CONFIGURE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_MANAGE,
    PERMISSIONS.TICKETS_CLAIM,
    PERMISSIONS.TICKETS_NOTES,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.MODERATION_READ,
    PERMISSIONS.MODERATION_ACTION,
    PERMISSIONS.MODERATION_RULES,
    PERMISSIONS.MODERATION_APPEALS,
    PERMISSIONS.KNOWLEDGE_READ,
    PERMISSIONS.KNOWLEDGE_WRITE,
    PERMISSIONS.KNOWLEDGE_PUBLISH,
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.CATALOG_WRITE,
    PERMISSIONS.CATALOG_SYNC,
    PERMISSIONS.CATALOG_APPROVE,
    PERMISSIONS.INTEGRATIONS_MANAGE,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.ERRORS_READ,
  ],
  MANAGER: [
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.CONFIG_WRITE,
    PERMISSIONS.AI_TEST,
    PERMISSIONS.AI_USAGE_READ,
    PERMISSIONS.VOICE_CONFIGURE,
    PERMISSIONS.STATS_CONFIGURE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_MANAGE,
    PERMISSIONS.TICKETS_CLAIM,
    PERMISSIONS.TICKETS_NOTES,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.MODERATION_READ,
    PERMISSIONS.MODERATION_APPEALS,
    PERMISSIONS.KNOWLEDGE_READ,
    PERMISSIONS.KNOWLEDGE_WRITE,
    PERMISSIONS.KNOWLEDGE_PUBLISH,
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.CATALOG_SYNC,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.ERRORS_READ,
  ],
  MODERATOR: [
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.MODERATION_READ,
    PERMISSIONS.MODERATION_ACTION,
    PERMISSIONS.MODERATION_RULES,
    PERMISSIONS.MODERATION_APPEALS,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.KNOWLEDGE_READ,
    PERMISSIONS.AUDIT_READ,
  ],
  SUPPORT_STAFF: [
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_CLAIM,
    PERMISSIONS.TICKETS_NOTES,
    PERMISSIONS.TICKETS_RESOLVE,
    PERMISSIONS.KNOWLEDGE_READ,
    PERMISSIONS.CATALOG_READ,
  ],
  VIEWER: [
    PERMISSIONS.CONFIG_READ,
    PERMISSIONS.AI_USAGE_READ,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.MODERATION_READ,
    PERMISSIONS.KNOWLEDGE_READ,
    PERMISSIONS.CATALOG_READ,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.ERRORS_READ,
  ],
  MEMBER: [],
};

/**
 * Checks if a set of roles has the required permission
 */
export function hasPermission(
  userRoles: string[],
  requiredPermission: Permission,
  customRolePermissions?: Record<string, string[]>
): boolean {
  for (const role of userRoles) {
    const normalized = role.toUpperCase();
    if (normalized === 'OWNER' || role === PERMISSIONS.ADMIN_ALL) {
      return true;
    }
    const perms = ROLE_PERMISSIONS[normalized as SystemRole];
    if (perms && perms.includes(requiredPermission)) {
      return true;
    }
    if (customRolePermissions && customRolePermissions[normalized]?.includes(requiredPermission)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks if user is authorized for staff-level actions
 */
export function isStaff(userRoles: string[]): boolean {
  return userRoles.some((r) =>
    ['OWNER', 'ADMIN', 'MANAGER', 'MODERATOR', 'SUPPORT_STAFF', 'VIEWER'].includes(r.toUpperCase())
  );
}

/**
 * Resolves effective permissions for a set of roles
 */
export function getEffectivePermissions(userRoles: string[]): Permission[] {
  const permSet = new Set<Permission>();
  for (const role of userRoles) {
    const perms = ROLE_PERMISSIONS[role.toUpperCase() as SystemRole];
    if (perms) {
      perms.forEach((p) => permSet.add(p));
    }
  }
  return Array.from(permSet);
}
