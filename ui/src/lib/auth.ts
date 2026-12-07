import type { components } from '@services/openapi/schema';
import { getStorageItem } from '@services/openapi/session-storage';

/**
 * Get user role from localStorage
 * This matches the logic in AuthProvider but works outside React context
 *
 * Used in router beforeLoad hooks where React context is not available.
 * For components, use useAuthState().role instead.
 * SSR-safe: returns '' when localStorage is not available (e.g. during server render).
 *
 * @returns user role string or empty string if not logged in
 */
function getRole(): string {
    return getStorageItem('role') || '';
}

/** Whether the role is admin, as AuthProvider's isAdmin. */
function isAdmin(role: string): boolean {
    return role === 'admin';
}

/** Whether the role is manager or admin, as AuthProvider's isManager. */
function isManager(role: string): boolean {
    return role === 'manager' || role === 'admin';
}

const ADMIN_MANAGE_PATHS = [
    '/manage/users',
    '/manage/settings',
    '/manage/report-templates',
    '/manage/enrichment',
];
// Team leads need not be managers, so team pages and entity settings stay open to everyone;
// the API decides what each user may see there.
const TEAM_MANAGE_PATHS = [/^\/manage\/teams(\/|$)/, /^\/manage\/entities\/[^/]+\/?$/];

/**
 * Whether a user may open a page under /manage: admin pages need admin, team pages and
 * entity settings are open to everyone, and the rest needs manager.
 *
 * The role defaults to the stored one, for router beforeLoad hooks where React context
 * is not available; components pass useAuthState().role.
 */
export function canOpenManagePath(path: string, role: string = getRole()): boolean {
    if (ADMIN_MANAGE_PATHS.some((p) => path.startsWith(p))) return isAdmin(role);
    return isManager(role) || TEAM_MANAGE_PATHS.some((pattern) => pattern.test(path));
}

type UserRole = components['schemas']['UserRoleEnum'];

export const USER_ROLE_LABELS = {
    author: 'Author',
    manager: 'Manager',
    admin: 'Admin',
} satisfies Record<UserRole, string>;

export function roleBadgeVariant(
    role?: UserRole,
): 'destructive' | 'default' | 'outline' {
    switch (role) {
        case 'admin':
            return 'destructive';
        case 'manager':
            return 'default';
        default:
            return 'outline';
    }
}

export const USER_ROLE_OPTIONS = (Object.keys(USER_ROLE_LABELS) as UserRole[]).map(
    (value) => ({ value, label: USER_ROLE_LABELS[value] }),
);
