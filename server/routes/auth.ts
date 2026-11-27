import express, { type Request, type Response } from 'express';
import { isCloudSqlConfigured } from '../../src/db/index.ts';
import { getOrCreateCloudUser } from '../../src/db/users.ts';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import {
  createAuthMiddleware,
  createSessionToken,
  hashPassword,
  timingSafeStringEqual,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import type { HotelRepository } from '../db/database.ts';
import {
  DEPARTMENTS,
  ROOM_TYPES,
  type AuthUser,
  type Department,
  type RoomType,
} from '../types.ts';

function getEnvAdminPasscode(): string | null {
  const val = process.env.ADMIN_PASSCODE?.trim();
  return val && val.length > 0 ? val : null;
}

function parsePositiveInt(value: unknown): number | null {
  const str = String(value ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const parsed = Number.parseInt(str, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

function isDepartment(val: unknown): val is Department {
  return (
    typeof val === 'string' &&
    (DEPARTMENTS as readonly string[]).includes(val)
  );
}

function isRoomType(val: unknown): val is RoomType {
  return (
    typeof val === 'string' &&
    (ROOM_TYPES as readonly string[]).includes(val)
  );
}

async function syncUserToCloudSql(input: {
  uid: string;
  email: string;
  displayName: string;
  role: 'guest' | 'staff' | 'admin';
  roomNumber?: string | null;
  department?: string | null;
}): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await getOrCreateCloudUser(input);
  } catch (err) {
    // Non-blocking fallback when Cloud SQL credentials are absent in local tests
    console.error('[Cloud SQL User Sync]', err);
  }
}

export function createAuthRouter(repo: HotelRepository): express.Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(repo);

  // GET /api/auth/status — public metadata for login UI (zero PII, zero password hashes)
  router.get('/status', (_req: Request, res: Response) => {
    const envPasscode = getEnvAdminPasscode();
    const adminAccount = repo.getAdminAccount();
    const staffRoster = repo.listStaff().map((s) => ({
      id: s.id,
      name: s.name,
      role: s.role,
      department: s.department,
      is_claimed: Boolean(s.is_claimed),
    }));
    const roomDirectory = repo.listRooms().map((r) => ({
      room_number: r.room_number,
      room_type: r.room_type,
      floor: r.floor,
    }));

    res.json({
      admin_configured: Boolean(envPasscode || adminAccount),
      admin_env_override: Boolean(envPasscode),
      staff_roster: staffRoster,
      room_directory: roomDirectory,
    });
  });

  // POST /api/auth/setup-admin — one-time passcode lock when ADMIN_PASSCODE env secret is unset
  router.post('/setup-admin', async (req: Request, res: Response) => {
    if (getEnvAdminPasscode()) {
      res.status(409).json({
        error:
          'Admin passcode is configured via server environment secrets. Please sign in directly.',
      });
      return;
    }

    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Admin passcode must be between 8 and 128 characters.',
      });
      return;
    }

    const passwordHash = hashPassword(password);
    const created = repo.createAdminAccountOnce({
      name: 'Camille Deschamps',
      email: 'admin@lumiere-hotel.com',
      password_hash: passwordHash,
    });

    if (!created) {
      res.status(409).json({
        error: 'Admin passcode is already configured. Please sign in.',
      });
      return;
    }

    const user: AuthUser = {
      id: `admin-${created.id}`,
      cloud_uid: `admin-${created.id}`,
      role: 'admin',
      name: created.name,
      email: created.email,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email: created.email,
      displayName: created.name,
      role: 'admin',
    });

    repo.addAuditLog({
      ticket_id: null,
      action: 'Admin Passcode Locked',
      actor: created.name,
      details: 'Duty Manager sign-in passcode configured on server.',
    });

    res.status(201).json({ token, user });
  });

  // POST /api/auth/login/admin — Duty Manager (Admin) sign-in ONLY (no registration)
  router.post('/login/admin', async (req: Request, res: Response) => {
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPasscode = getEnvAdminPasscode();
    if (envPasscode) {
      if (!timingSafeStringEqual(password, envPasscode)) {
        res.status(401).json({ error: 'Invalid Duty Manager passcode.' });
        return;
      }
      const existing = repo.getAdminAccount();
      const user: AuthUser = {
        id: existing ? `admin-${existing.id}` : 'admin-env',
        cloud_uid: existing ? `admin-${existing.id}` : 'admin-env',
        role: 'admin',
        name: existing?.name || 'Camille Deschamps',
        email: existing?.email || 'admin@lumiere-hotel.com',
      };
      const token = createSessionToken(repo, user);
      await syncUserToCloudSql({
        uid: user.cloud_uid!,
        email: user.email!,
        displayName: user.name,
        role: 'admin',
      });
      res.json({ token, user });
      return;
    }

    const adminAccount = repo.getAdminAccount();
    if (!adminAccount) {
      res.status(409).json({
        error:
          'Duty Manager account has not been initialized yet. Complete first-run setup first.',
      });
      return;
    }

    if (!verifyPassword(password, adminAccount.password_hash)) {
      res.status(401).json({ error: 'Invalid Duty Manager password.' });
      return;
    }

    const user: AuthUser = {
      id: `admin-${adminAccount.id}`,
      cloud_uid: `admin-${adminAccount.id}`,
      role: 'admin',
      name: adminAccount.name,
      email: adminAccount.email,
    };
    const token = createSessionToken(repo, user);
    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email: adminAccount.email,
      displayName: adminAccount.name,
      role: 'admin',
    });
    res.json({ token, user });
  });

  // POST /api/auth/register/staff — Normal registration for new Department Staff
  router.post('/register/staff', async (req: Request, res: Response) => {
    const name =
      typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    const roleTitle =
      typeof req.body?.role === 'string' && req.body.role.trim().length > 0
        ? req.body.role.trim().slice(0, 80)
        : 'Department Specialist';
    const departmentRaw = req.body?.department;
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid work email address.' });
      return;
    }
    if (!isDepartment(departmentRaw)) {
      res.status(400).json({ error: 'Please select a valid hotel department.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Password must be between 8 and 128 characters.',
      });
      return;
    }

    const created = repo.registerStaffMember({
      name,
      email,
      role: roleTitle,
      department: departmentRaw,
      password_hash: hashPassword(password),
    });

    if (!created) {
      res.status(409).json({
        error: 'A staff account with this name or email already exists. Please sign in.',
      });
      return;
    }

    const user: AuthUser = {
      id: `staff-${created.id}`,
      cloud_uid: `staff-email-${email}`,
      role: 'staff',
      name: created.name,
      email,
      department: created.department,
      staff_id: created.id,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email,
      displayName: created.name,
      role: 'staff',
      department: created.department,
    });

    repo.addAuditLog({
      ticket_id: null,
      action: 'Staff Registered',
      actor: `${created.name} (${created.department})`,
      details: `New staff account registered for ${created.department} (${roleTitle}).`,
    });

    res.status(201).json({ token, user });
  });

  // POST /api/auth/staff/claim — first-time shift password setup for an existing roster staff member
  router.post('/staff/claim', async (req: Request, res: Response) => {
    const staffId = parsePositiveInt(req.body?.staff_id);
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (!staffId) {
      res.status(400).json({ error: 'Valid staff member selection is required.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Staff password must be between 8 and 128 characters.',
      });
      return;
    }

    const staffRow = repo.getStaffAuthById(staffId);
    if (!staffRow) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    if (staffRow.password_hash) {
      res.status(409).json({
        error:
          'This staff account is already activated. Please sign in with your password.',
      });
      return;
    }

    const updated = repo.claimStaffPasswordOnce(
      staffId,
      hashPassword(password)
    );
    if (!updated) {
      res.status(409).json({
        error: 'Staff account was already activated.',
      });
      return;
    }

    const user: AuthUser = {
      id: `staff-${updated.id}`,
      cloud_uid: `staff-${updated.id}`,
      role: 'staff',
      name: updated.name,
      department: updated.department,
      staff_id: updated.id,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email: `staff-${updated.id}@lumiere-hotel.com`,
      displayName: updated.name,
      role: 'staff',
      department: updated.department,
    });

    repo.addAuditLog({
      ticket_id: null,
      action: 'Staff Access Activated',
      actor: `${updated.name} (${updated.department})`,
      details: `Staff member activated shift credentials for ${updated.department}.`,
    });

    res.status(201).json({ token, user });
  });

  // POST /api/auth/login/staff — Department Staff sign-in (supports email+password OR roster staff_id+password)
  router.post('/login/staff', async (req: Request, res: Response) => {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    const staffId = parsePositiveInt(req.body?.staff_id);
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if ((!email && !staffId) || !password) {
      res.status(400).json({
        error: 'Staff email (or profile selection) and password are required.',
      });
      return;
    }

    const staffRow = email
      ? repo.getStaffAuthByEmail(email)
      : staffId
        ? repo.getStaffAuthById(staffId)
        : null;

    if (!staffRow || !staffRow.password_hash) {
      res.status(401).json({
        error:
          'Invalid credentials or staff account has not been activated yet.',
      });
      return;
    }

    if (!verifyPassword(password, staffRow.password_hash)) {
      res.status(401).json({ error: 'Incorrect staff password.' });
      return;
    }

    const staffEmailVal =
      'email' in staffRow && typeof staffRow.email === 'string'
        ? staffRow.email
        : null;
    const resolvedEmail: string =
      staffEmailVal || `staff-${staffRow.id}@lumiere-hotel.com`;

    const user: AuthUser = {
      id: `staff-${staffRow.id}`,
      cloud_uid: email ? `staff-email-${email}` : `staff-${staffRow.id}`,
      role: 'staff',
      name: staffRow.name,
      email: resolvedEmail,
      department: staffRow.department,
      staff_id: staffRow.id,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email: resolvedEmail,
      displayName: staffRow.name,
      role: 'staff',
      department: staffRow.department,
    });

    res.json({ token, user });
  });

  // POST /api/auth/register/guest — Normal registration for Guests (creates account + allocates suite)
  router.post('/register/guest', async (req: Request, res: Response) => {
    const fullName =
      typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    const roomType: RoomType = isRoomType(req.body?.room_type)
      ? req.body.room_type
      : 'Suite';

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Password must be between 8 and 128 characters.',
      });
      return;
    }

    const result = repo.registerGuestAccount({
      full_name: fullName,
      email,
      password_hash: hashPassword(password),
      room_type: roomType,
    });

    if (!result) {
      res.status(409).json({
        error: 'An account with this email already exists. Please sign in instead.',
      });
      return;
    }

    const user: AuthUser = {
      id: `guest-${result.room.room_number}`,
      cloud_uid: `guest-email-${email}`,
      role: 'guest',
      name: result.room.guest_name,
      email,
      room_number: result.room.room_number,
      vip_status: result.room.vip_status,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email,
      displayName: result.room.guest_name,
      role: 'guest',
      roomNumber: result.room.room_number,
    });

    repo.addAuditLog({
      ticket_id: null,
      action: 'Guest Registered',
      actor: `${result.room.guest_name} (Guest)`,
      details: `Registered new guest account and checked into ${result.room.room_type} #${result.room.room_number}.`,
    });

    res.status(201).json({ token, user, room: result.room });
  });

  // POST /api/auth/login/guest — Guest Sign-In (supports email+password OR checked-in room_number+last_name)
  router.post('/login/guest', async (req: Request, res: Response) => {
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    // Path A: Registered Guest Email + Password sign-in
    if (email) {
      if (!password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }
      const account = repo.getGuestAccountByEmail(email);
      if (!account || !verifyPassword(password, account.password_hash)) {
        res.status(401).json({ error: 'Invalid guest email or password.' });
        return;
      }
      const room = repo.getRoomByNumber(account.room_number);
      if (!room) {
        res.status(404).json({ error: 'Assigned guest suite was not found.' });
        return;
      }
      const user: AuthUser = {
        id: `guest-${room.room_number}`,
        cloud_uid: `guest-email-${email}`,
        role: 'guest',
        name: room.guest_name,
        email,
        room_number: room.room_number,
        vip_status: room.vip_status,
      };
      const token = createSessionToken(repo, user);
      await syncUserToCloudSql({
        uid: user.cloud_uid!,
        email,
        displayName: room.guest_name,
        role: 'guest',
        roomNumber: room.room_number,
      });
      res.json({ token, user });
      return;
    }

    // Path B: Checked-In Suite Room Number + Last Name verification
    const roomNumber =
      typeof req.body?.room_number === 'string'
        ? req.body.room_number.trim()
        : '';
    const lastNameInput =
      typeof req.body?.last_name === 'string'
        ? req.body.last_name.trim().toLowerCase()
        : '';

    if (!roomNumber || !lastNameInput) {
      res.status(400).json({
        error: 'Room number and registered guest last name are required.',
      });
      return;
    }

    const room = repo.getRoomByNumber(roomNumber);
    if (!room) {
      res.status(401).json({
        error: 'Suite number or guest last name does not match our register.',
      });
      return;
    }

    const fullNameLower = room.guest_name.trim().toLowerCase();
    const parts = fullNameLower.split(/\s+/);
    const surname = parts[parts.length - 1] || fullNameLower;

    const matches =
      timingSafeStringEqual(lastNameInput, surname) ||
      timingSafeStringEqual(lastNameInput, fullNameLower);

    if (!matches) {
      res.status(401).json({
        error: 'Suite number or guest last name does not match our register.',
      });
      return;
    }

    const user: AuthUser = {
      id: `guest-${room.room_number}`,
      cloud_uid: `guest-room-${room.room_number}`,
      role: 'guest',
      name: room.guest_name,
      room_number: room.room_number,
      vip_status: room.vip_status,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: user.cloud_uid!,
      email: `suite-${room.room_number}@lumiere-hotel.com`,
      displayName: room.guest_name,
      role: 'guest',
      roomNumber: room.room_number,
    });

    res.json({ token, user });
  });

  // POST /api/auth/firebase — Google Sign-In via Firebase Auth (Guest or Staff ONLY; Admin remains passcode-only)
  router.post('/firebase', async (req: Request, res: Response) => {
    const idToken =
      typeof req.body?.id_token === 'string' ? req.body.id_token.trim() : '';
    const requestedRole = req.body?.role === 'staff' ? 'staff' : 'guest';
    const department: Department = isDepartment(req.body?.department)
      ? req.body.department
      : 'Concierge';
    const roomType: RoomType = isRoomType(req.body?.room_type)
      ? req.body.room_type
      : 'Suite';

    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch {
      res.status(401).json({
        error: 'Google authentication token is invalid or expired. Please try again.',
      });
      return;
    }

    const email = (decoded.email || `${decoded.uid}@google-user.lumiere`).toLowerCase();
    const displayName = (decoded.name || email.split('@')[0] || 'Lumière Member').slice(0, 80);

    if (requestedRole === 'staff') {
      let staff = repo.getStaffAuthByEmail(email);
      if (!staff) {
        const created = repo.registerStaffMember({
          name: displayName,
          email,
          role: 'Hospitality Specialist',
          department,
          password_hash: hashPassword(`oauth-${decoded.uid}-${Date.now()}`),
        });
        if (!created) {
          // Name collision fallback — append short suffix
          const suffixed = repo.registerStaffMember({
            name: `${displayName} (${decoded.uid.slice(0, 4)})`,
            email,
            role: 'Hospitality Specialist',
            department,
            password_hash: hashPassword(`oauth-${decoded.uid}-${Date.now()}`),
          });
          if (!suffixed) {
            res.status(409).json({
              error: 'Unable to provision staff profile for this Google account.',
            });
            return;
          }
          staff = { ...suffixed, email, password_hash: null };
        } else {
          staff = { ...created, email, password_hash: null };
        }
      }

      const user: AuthUser = {
        id: `staff-${staff.id}`,
        cloud_uid: decoded.uid,
        role: 'staff',
        name: staff.name,
        email,
        department: staff.department,
        staff_id: staff.id,
      };
      const token = createSessionToken(repo, user);

      await syncUserToCloudSql({
        uid: decoded.uid,
        email,
        displayName: staff.name,
        role: 'staff',
        department: staff.department,
      });

      res.json({ token, user });
      return;
    }

    // Guest Google Sign-In
    let guestAcc = repo.getGuestAccountByEmail(email);
    let room = guestAcc ? repo.getRoomByNumber(guestAcc.room_number) : null;
    if (!guestAcc || !room) {
      const reg = repo.registerGuestAccount({
        full_name: displayName,
        email,
        password_hash: hashPassword(`oauth-${decoded.uid}-${Date.now()}`),
        room_type: roomType,
      });
      if (!reg) {
        res.status(409).json({
          error: 'Unable to provision guest suite for this Google account.',
        });
        return;
      }
      guestAcc = reg.account;
      room = reg.room;
    }

    const user: AuthUser = {
      id: `guest-${room.room_number}`,
      cloud_uid: decoded.uid,
      role: 'guest',
      name: room.guest_name,
      email,
      room_number: room.room_number,
      vip_status: room.vip_status,
    };
    const token = createSessionToken(repo, user);

    await syncUserToCloudSql({
      uid: decoded.uid,
      email,
      displayName: room.guest_name,
      role: 'guest',
      roomNumber: room.room_number,
    });

    res.json({ token, user });
  });

  // GET /api/auth/me — verify active Bearer session
  router.get('/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser });
  });

  // POST /api/auth/logout — revoke Bearer session
  router.post(
    '/logout',
    requireAuth,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.authTokenId) {
        repo.revokeSession(req.authTokenId);
      }
      res.json({ ok: true });
    }
  );

  return router;
}
