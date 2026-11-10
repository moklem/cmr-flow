// Office users seeded for the e2e database only. global-setup passes BACKOFFICE_USERS to the seed.
export const E2E_CLERK = { username: 'e2e-clerk', password: 'e2e-clerk-pass-1' } as const;
export const E2E_ADMIN = { username: 'e2e-admin', password: 'e2e-admin-pass-1' } as const;

export const E2E_BACKOFFICE_USERS = `${E2E_CLERK.username}:${E2E_CLERK.password}:clerk,${E2E_ADMIN.username}:${E2E_ADMIN.password}:admin`;

/**
 * Demo API key for the e2e database only (global-setup passes it as SEED_API_KEY, so the seed stores its hash).
 * Test-only value; it exists nowhere else.
 */
export const E2E_API_KEY = 'cmr_e2e_demo_key_not_for_production_0123456789abcdef';
