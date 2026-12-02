import { getMigrations } from 'better-auth/db/migration';
import { accountByEmail } from '#server/auth/accounts';
import { getAuth } from '#server/auth/auth';
import { prepareExistingOwner, temporaryOwnerPassword } from './owner-setup';

const requestedEmail = process.argv[2];
const email = (requestedEmail ?? process.env.TRIAXIS_ANALYST_EMAIL)?.trim().toLowerCase();
const password = requestedEmail ? undefined : process.env.TRIAXIS_ANALYST_PASSWORD || undefined;
if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error('Pass an owner email to auth:setup or set TRIAXIS_ANALYST_EMAIL.');
}
if (password && (password.length < 12 || password.length > 128)) {
  throw new Error('TRIAXIS_ANALYST_PASSWORD must be between 12 and 128 characters.');
}

const auth = getAuth();
const migration = await getMigrations(auth.options);
await migration.runMigrations();

const existing = accountByEmail(email);

if (existing?.role === 'admin') {
  console.log('The admin account already exists. Use Forgot password on /sign-in if you need access.');
} else if (existing) {
  if (!requestedEmail) throw new Error('An account already uses this email. Pass it explicitly to auth:setup to make it an admin.');
  await prepareExistingOwner(email);
  console.log('Prepared the admin account. Use Forgot password on /sign-in to claim it by email.');
} else {
  await auth.api.createUser({
    body: { email, password: password ?? temporaryOwnerPassword(), name: 'Triaxis Admin', role: 'admin' },
  });
  console.log('Created the admin account. Use Forgot password on /sign-in to claim it by email.');
}
