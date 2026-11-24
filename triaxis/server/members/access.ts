// Who the signed-in member is and which axes they hold. Every member page and every signal
// read goes through here, so access is decided on the server and never only in the page.
import type { StaffRole } from '../../src/desk/analysis';
import { axes, isAxis } from '../../src/desk/draft/model/signal-fields';
import { axisLabel } from '../../src/members/plans';
import type { AxisAccess, Member } from '../../src/members/membership';
import type { PublishedSignal } from '../../src/signals/signal-card';
import { authConfigured, getAuth, isStaffRole } from '../auth/auth';
import { listPublishedSignals } from '../desk/publications';
import { subscriptionExpiries } from './subscriptions';

export interface SignedInMember {
  member: Member;
  role: string;
}

/** The signed-in person, member or staff, or null for a visitor. */
export async function getMember(request: Request): Promise<SignedInMember | null> {
  if (!authConfigured()) {
    return null;
  }

  const session = await getAuth().api.getSession({ headers: request.headers });
  const user = session?.user;
  if (!user?.emailVerified) {
    return null;
  }

  const role = typeof user.role === 'string' ? user.role : 'user';
  return {
    member: { id: user.id, name: user.name || user.email, email: user.email, staffRole: staffRoleOf(role) },
    role,
  };
}

function staffRoleOf(role: string): StaffRole | null {
  if (isStaffRole(role)) {
    return role;
  }
  return null;
}

/** Staff can see all axes while their role is active. Members get access from subscriptions. */
export function accessFor(signedIn: SignedInMember): AxisAccess[] {
  if (isStaffRole(signedIn.role)) {
    return axes.map(axis => ({ axis, label: axisLabel(axis), active: true, expiresAt: null }));
  }

  const expiries = subscriptionExpiries(signedIn.member.id);

  return axes.map(axis => {
    const expiresAt = expiries.get(axis);
    if (!expiresAt) {
      return { axis, label: axisLabel(axis), active: false, expiresAt: '' };
    }
    return { axis, label: axisLabel(axis), active: true, expiresAt };
  });
}

/** Posted signals on the axes `access` holds, newest first. Locked axes contribute nothing. */
export function signalsFor(access: AxisAccess[]): PublishedSignal[] {
  const held = access.filter(entry => entry.active).map(entry => entry.axis).filter(isAxis);
  return listPublishedSignals(held);
}
