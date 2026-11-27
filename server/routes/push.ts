import express, { type Response } from 'express';
import {
  createAuthMiddleware,
  requireRole,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import type { HotelRepository } from '../db/database.ts';
import {
  dispatchTestPushForStaff,
  getOrInitVapidConfig,
  validatePushSubscriptionInput,
} from '../notifications/pushService.ts';

export function createPushRouter(repo: HotelRepository): express.Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(repo);

  // GET /api/push/vapid-public-key — Staff ONLY
  router.get(
    '/vapid-public-key',
    requireAuth,
    requireRole('staff'),
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const vapid = getOrInitVapidConfig(repo);
      const subscriptions = repo.listPushSubscriptionsForStaffName(
        req.authUser.name
      );

      res.json({
        public_key: vapid.publicKey,
        subscribed_count: subscriptions.length,
      });
    }
  );

  // POST /api/push/subscribe — Staff ONLY
  router.post(
    '/subscribe',
    requireAuth,
    requireRole('staff'),
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const validated = validatePushSubscriptionInput(req.body?.subscription);
      if (!validated) {
        res.status(400).json({
          error:
            'Invalid push subscription payload. A valid HTTPS browser push endpoint and encryption keys are required.',
        });
        return;
      }

      const userAgent =
        typeof req.headers['user-agent'] === 'string'
          ? req.headers['user-agent'].slice(0, 240)
          : null;

      const saved = repo.upsertPushSubscription({
        staff_id: req.authUser.staff_id ?? null,
        staff_name: req.authUser.name,
        department: req.authUser.department ?? null,
        endpoint: validated.endpoint,
        p256dh: validated.p256dh,
        auth: validated.auth,
        user_agent: userAgent,
      });

      res.status(201).json({
        subscribed: true,
        subscription_id: saved.id,
        staff_name: saved.staff_name,
        department: saved.department,
      });
    }
  );

  // POST /api/push/unsubscribe — Staff ONLY (owner-scoped by staff_name)
  router.post(
    '/unsubscribe',
    requireAuth,
    requireRole('staff'),
    (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const endpoint =
        typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
      if (!endpoint || endpoint.length > 2048) {
        res.status(400).json({ error: 'Valid subscription endpoint is required.' });
        return;
      }

      const removed = repo.deletePushSubscriptionForStaff(
        endpoint,
        req.authUser.name
      );

      res.json({
        unsubscribed: true,
        removed_count: removed,
      });
    }
  );

  // POST /api/push/test — Staff ONLY (sends real Web Push + staff socket event to verify alerts)
  router.post(
    '/test',
    requireAuth,
    requireRole('staff'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const lang = req.body?.language === 'ar' ? 'ar' : 'en';
      const result = await dispatchTestPushForStaff(repo, req.authUser, lang);

      res.json({
        sent: result.pushSent > 0 || result.socketsNotified > 0,
        push_sent: result.pushSent,
        push_failed: result.pushFailed,
        sockets_notified: result.socketsNotified,
        payload: result.payload,
      });
    }
  );

  return router;
}
