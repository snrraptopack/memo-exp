import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { getMigrations } from 'better-auth/db/migration';
import { eq } from 'drizzle-orm';
import type { StaffMember } from '../src/desk/analysis';
import { getAnalyst, getAuth } from '../server/auth/auth';
import { prepareExistingOwner } from '../server/auth/owner-setup';
import { finishPasswordReset, sendPasswordReset } from '../server/auth/recovery';
import { registerMember } from '../server/auth/registration';
import { closeSession, loginMember } from '../server/auth/session';
import { confirmVerification } from '../server/auth/verification';
import { analystInvitations, users } from '../server/database/schema';
import { triaxisDatabase } from '../server/database/sqlite';
import { sendEmail } from '../server/email/resend';
import { analystInvitationEmail } from '../server/email/templates';
import { getMember } from '../server/members/access';
import { listAnalysts, revokeAnalystRole } from '../server/staff/analysts';
import { acceptInvitation, inviteAnalyst, viewAnalystInvitation } from '../server/staff/invitations/invitations';

const request = new Request('http://127.0.0.1:3070/analyst-invite');
const authRequest = new Request(request.url, { method: 'POST', headers: { origin: new URL(request.url).origin } });
const admin: StaffMember = { id: 'test-admin', name: 'Test admin', role: 'admin' };
const oldEnvironment = {
  TRIAXIS_DESK_DB: process.env.TRIAXIS_DESK_DB,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  TRIAXIS_EMAIL_FROM: process.env.TRIAXIS_EMAIL_FROM,
};

beforeAll(async () => {
  process.env.TRIAXIS_DESK_DB = ':memory:';
  process.env.BETTER_AUTH_URL = new URL(request.url).origin;
  process.env.BETTER_AUTH_SECRET = 'test-only-analyst-invitation-secret-1234';
  delete process.env.RESEND_API_KEY;
  await (await getMigrations(getAuth().options)).runMigrations();
});

afterAll(() => {
  for (const [name, value] of Object.entries(oldEnvironment)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

async function account(email: string) {
  const { user } = await getAuth().api.createUser({
    body: { email, name: 'Invitation tester', password: 'Invitation-Test-Password', role: 'user' },
  });
  return user;
}

function markVerified(id: string) {
  triaxisDatabase().update(users).set({ emailVerified: true }).where(eq(users.id, id)).run();
}

function captureDeferredEmail() {
  const started = Promise.withResolvers<void>();
  const send = Object.assign(async () => {
    started.resolve();
    return new Response(null, { status: 200 });
  }, { preconnect: fetch.preconnect });
  return { sender: spyOn(globalThis, 'fetch').mockImplementation(send), started: started.promise };
}

async function issue(email: string) {
  const result = await inviteAnalyst(request, email, admin);
  if (result instanceof Response) throw new Error(`Invitation failed with ${result.status}`);
  expect(result.delivery).toBe('unconfigured');
  const token = new URL(result.url).pathname.split('/').at(-1)!;
  return token;
}

test('only an admin can issue an invitation and only its matching account can accept', async () => {
  const member = await account('member-invite@example.test');
  const other = await account('other-invite@example.test');
  expect(await inviteAnalyst(request, member.email, { ...admin, role: 'analyst' })).toHaveProperty('status', 403);
  const token = await issue('  MEMBER-INVITE@example.test ');

  expect(await viewAnalystInvitation(request, token)).toMatchObject({ email: member.email, accountExists: true });
  expect(acceptInvitation(token, other.id)).toHaveProperty('status', 403);
  expect(acceptInvitation(token, member.id)).toHaveProperty('status', 403);
  markVerified(member.id);
  expect(acceptInvitation(token, member.id)).toEqual({ accepted: true });
  expect(acceptInvitation(token, member.id)).toEqual({ accepted: true });
  expect(await viewAnalystInvitation(request, token)).toBeNull();
  expect(await inviteAnalyst(request, member.email, admin)).toHaveProperty('status', 409);

  const signedIn = await loginMember(authRequest, member.email, 'Invitation-Test-Password');
  expect(signedIn.status).toBe(200);
  expect(await signedIn.json()).toEqual({ signedIn: true, staff: true });
  const cookie = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
  expect(await getAnalyst(new Request(request.url, { headers: { cookie } }))).toMatchObject({
    id: member.id, role: 'analyst',
  });
});

test('new accounts can accept a replacement invitation while revoked and expired links fail', async () => {
  const email = 'new-invite@example.test';
  const original = await issue(email);
  const replacement = await issue(email);
  expect(await viewAnalystInvitation(request, replacement)).toMatchObject({ email, accountExists: false });
  expect(await viewAnalystInvitation(request, original)).toBeNull();

  const member = await account(email);
  markVerified(member.id);
  expect(acceptInvitation(original, member.id)).toHaveProperty('status', 404);
  expect(acceptInvitation(replacement, member.id)).toEqual({ accepted: true });

  const later = await account('expired-invite@example.test');
  markVerified(later.id);
  const expired = await issue(later.email);
  triaxisDatabase().update(analystInvitations).set({ expiresAt: '2000-01-01T00:00:00.000Z' })
    .where(eq(analystInvitations.email, later.email)).run();
  expect(await viewAnalystInvitation(request, expired)).toBeNull();
  expect(acceptInvitation(expired, later.id)).toHaveProperty('status', 404);
});

test('admins can revoke analyst access without removing the member account', async () => {
  const member = await account('revoke-analyst@example.test');
  markVerified(member.id);
  const pending = await issue(member.email);
  triaxisDatabase().update(users).set({ role: 'analyst' }).where(eq(users.id, member.id)).run();

  const adminAccount = await account('revoke-admin@example.test');
  triaxisDatabase().update(users).set({ role: 'admin' }).where(eq(users.id, adminAccount.id)).run();
  expect(listAnalysts()).toContainEqual({ id: member.id, name: member.name, email: member.email });
  expect(listAnalysts().some(analyst => analyst.id === adminAccount.id)).toBe(false);

  const session = await getAuth().api.signInEmail({
    body: { email: member.email, password: 'Invitation-Test-Password' }, asResponse: true,
  });
  const cookie = session.headers.getSetCookie()[0]!.split(';')[0]!;
  const signedIn = new Request(request.url, { headers: { cookie } });
  expect(await getAnalyst(signedIn)).toHaveProperty('role', 'analyst');

  expect(revokeAnalystRole({ ...admin, role: 'analyst' }, member.id)).toHaveProperty('status', 403);
  expect(revokeAnalystRole(admin, adminAccount.id)).toHaveProperty('status', 409);
  expect(revokeAnalystRole(admin, member.id)).toEqual({ name: member.name });
  expect(listAnalysts().some(analyst => analyst.id === member.id)).toBe(false);
  expect(revokeAnalystRole(admin, member.id)).toHaveProperty('status', 409);
  expect(acceptInvitation(pending, member.id)).toHaveProperty('status', 404);
  expect(await getAnalyst(signedIn)).toBeNull();
  expect(await getMember(signedIn)).toMatchObject({ member: { id: member.id, staffRole: null }, role: 'user' });

  const replacement = await issue(member.email);
  expect(acceptInvitation(replacement, member.id)).toEqual({ accepted: true });
});

test('sign-out expires the session cookie and invalidates the session', async () => {
  const member = await account('session-close@example.test');
  markVerified(member.id);
  const signIn = await getAuth().api.signInEmail({
    body: { email: member.email, password: 'Invitation-Test-Password' }, asResponse: true,
  });
  const cookie = signIn.headers.getSetCookie()[0]!.split(';')[0]!;
  const signedIn = new Request(authRequest, { headers: { origin: new URL(request.url).origin, cookie } });
  expect(await getMember(signedIn)).toHaveProperty('member.id', member.id);

  const signedOut = await closeSession(signedIn);
  expect(await signedOut.json()).toEqual({ signedOut: true });
  expect(signedOut.headers.getSetCookie().some(value => /session_token=.*max-age=0/i.test(value))).toBe(true);
  expect(await getMember(signedIn)).toBeNull();
});

test('delivery uses the configured Resend sender and reports provider failure', async () => {
  process.env.RESEND_API_KEY = 'test-only-key';
  process.env.TRIAXIS_EMAIL_FROM = 'Triaxis <invitations@auwla.dev>';
  const sender = spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const url = 'https://example.test/analyst-invite/test-link';
  const sent = await sendEmail('invitee@example.test', analystInvitationEmail(url));
  const rejected = await sendEmail('invitee@example.test', analystInvitationEmail(url));
  const firstCall = sender.mock.calls[0];
  sender.mockRestore();
  delete process.env.RESEND_API_KEY;

  expect(sent).toBe('sent');
  expect(rejected).toBe('failed');
  expect(firstCall?.[0]).toBe('https://api.resend.com/emails');
  const body = JSON.parse(String(firstCall?.[1]?.body));
  expect(body).toMatchObject({ from: 'Triaxis <invitations@auwla.dev>', to: ['invitee@example.test'] });
  expect(body.text).toContain(url);
  expect(body.html).toContain('Accept invitation');
});

test('sign-up sends a verification link and grants no session until the email is verified', async () => {
  process.env.RESEND_API_KEY = 'test-only-key';
  process.env.TRIAXIS_EMAIL_FROM = 'Triaxis <invitations@auwla.dev>';
  const { sender, started } = captureDeferredEmail();
  const email = 'verify-member@example.test';
  const password = 'Invitation-Test-Password';
  const destination = '/sign-in?plan=single-1m&axis=crypto';
  const signup = await registerMember(authRequest, 'Verify Tester', email, password, destination);
  await started;
  const emailRequest = sender.mock.calls[0];
  sender.mockRestore();
  delete process.env.RESEND_API_KEY;

  expect(signup.status).toBe(200);
  expect(signup.headers.getSetCookie()).toHaveLength(0);
  expect((await loginMember(authRequest, email, password)).status).toBe(403);
  const message = JSON.parse(String(emailRequest?.[1]?.body));
  expect(message.html).toContain('Verify email address');
  const link = new URL(message.text.match(/https?:\/\/\S+/)[0]);
  expect(link.pathname).toBe('/verify-email');
  expect(link.searchParams.get('next')).toBe(destination);

  const verified = await confirmVerification(authRequest, link.searchParams.get('token')!, destination);
  expect(await verified.json()).toEqual({ next: destination });
  const signedIn = await loginMember(authRequest, email, password);
  expect(signedIn.status).toBe(200);
  expect(await signedIn.json()).toEqual({ signedIn: true, staff: false });
  expect(signedIn.headers.getSetCookie()).not.toHaveLength(0);
});

test('the operator can provision an existing email as admin and the owner claims it with a single-use reset link', async () => {
  const recoveryRequest = new Request(authRequest, { headers: { origin: new URL(request.url).origin, 'x-forwarded-for': '192.0.2.20' } });
  const user = await account('owner-recovery@example.test');
  markVerified(user.id);
  const previousSignIn = await loginMember(recoveryRequest, user.email, 'Invitation-Test-Password');
  expect(previousSignIn.status).toBe(200);
  const cookie = previousSignIn.headers.getSetCookie()[0]!.split(';')[0]!;
  const formerSession = new Headers({ cookie });
  expect(await getAuth().api.getSession({ headers: formerSession })).toHaveProperty('user.id', user.id);

  await prepareExistingOwner(user.email);
  expect(await getAuth().api.getSession({ headers: formerSession })).toBeNull();
  expect((await loginMember(recoveryRequest, user.email, 'Invitation-Test-Password')).status).toBe(401);

  process.env.RESEND_API_KEY = 'test-only-key';
  process.env.TRIAXIS_EMAIL_FROM = 'Triaxis <invitations@auwla.dev>';
  const { sender, started } = captureDeferredEmail();
  const next = '/sign-in';
  const reset = await sendPasswordReset(recoveryRequest, user.email, next);
  const unknown = await sendPasswordReset(recoveryRequest, 'unknown-recovery@example.test', next);
  await started;
  const emailCall = sender.mock.calls[0];
  sender.mockRestore();
  delete process.env.RESEND_API_KEY;

  expect(await unknown.json()).toEqual(await reset.json());
  expect(emailCall?.[0]).toBe('https://api.resend.com/emails');
  const message = JSON.parse(String(emailCall?.[1]?.body));
  expect(message.to).toEqual([user.email]);
  const link = new URL(message.text.match(/https?:\/\/\S+/)[0]);
  expect(link.pathname).toBe('/reset-password');
  expect(link.searchParams.get('next')).toBe(next);

  const token = link.searchParams.get('token')!;
  const password = 'New-Owner-Test-Password';
  expect(await (await finishPasswordReset(recoveryRequest, token, password, next)).json()).toEqual({ next });
  expect((await finishPasswordReset(recoveryRequest, token, password, next)).status).toBe(400);
  const signedIn = await loginMember(recoveryRequest, user.email, password);
  expect(signedIn.status).toBe(200);
  expect(await signedIn.json()).toEqual({ signedIn: true, staff: true });
  const adminCookie = signedIn.headers.getSetCookie()[0]!.split(';')[0]!;
  expect(await getAnalyst(new Request(request.url, { headers: { cookie: adminCookie } }))).toMatchObject({
    id: user.id, role: 'admin',
  });
});
