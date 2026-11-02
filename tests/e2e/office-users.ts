// Office users seeded for the e2e database only. global-setup passes BACKOFFICE_USERS to the seed.
export const E2E_CLERK = { username: 'e2e-clerk', password: 'e2e-clerk-pass-1' } as const;
export const E2E_ADMIN = { username: 'e2e-admin', password: 'e2e-admin-pass-1' } as const;

export const E2E_BACKOFFICE_USERS = `${E2E_CLERK.username}:${E2E_CLERK.password}:clerk,${E2E_ADMIN.username}:${E2E_ADMIN.password}:admin`;
