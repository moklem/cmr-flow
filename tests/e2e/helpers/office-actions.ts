import { expect, type APIRequestContext } from '@playwright/test';
import { E2E_CLERK } from '../office-users';

const ORIGIN = 'http://localhost:3100';

/**
 * Rejects a record the way the office does, through the real back-office API: log in as the
 * seeded clerk (the session cookie stays in the request context), then POST the reason. The
 * route calls rejectRecord() (lib/cmr/review.ts), a hash-chained `rejected` event by an office
 * actor plus the projection in one transaction. Going through HTTP keeps the Playwright process
 * free of the server's database and job-queue singletons.
 */
export async function rejectAsClerk(request: APIRequestContext, cmrId: string, reason: string): Promise<void> {
  const login = await request.post('/api/internal/office/login', {
    data: { username: E2E_CLERK.username, password: E2E_CLERK.password },
    headers: { origin: ORIGIN },
  });
  expect(login.status()).toBe(200);
  const res = await request.post(`/api/internal/office/cmrs/${cmrId}/reject`, {
    data: { reason },
    headers: { origin: ORIGIN },
  });
  expect(res.status()).toBe(200);
}
