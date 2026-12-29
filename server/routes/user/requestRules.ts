// Fork (Nirvana77/seerr): per-user request rules, shown on the user's permissions page.
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import type {
  ProfileRule,
  RequestRulesResponse,
} from '@server/interfaces/api/requestRulesInterfaces';
import { Permission } from '@server/lib/permissions';
import { cleanRules, getRuleServers } from '@server/lib/requestRules';
import { getSettings } from '@server/lib/settings';
import { isAuthenticated } from '@server/middleware/auth';
import { Router } from 'express';
import { canModifyUser } from '.';

const requestRulesRoutes = Router({ mergeParams: true });

requestRulesRoutes.get<{ id: string }, RequestRulesResponse>(
  '/request-rules',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);

      if (!(await getRepository(User).findOne({ where: { id: userId } }))) {
        return next({ status: 404, message: 'User not found.' });
      }

      const rules = await getRepository(UserRequestRules).findOne({
        where: { userId },
      });

      return res.status(200).json({
        rules: rules?.profiles ?? [],
        defaults: getSettings().main.defaultRequestRules ?? [],
        servers: await getRuleServers(),
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

requestRulesRoutes.put<
  { id: string },
  { rules: ProfileRule[] },
  { rules: ProfileRule[] }
>(
  '/request-rules',
  isAuthenticated(Permission.MANAGE_USERS),
  async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      const user = await getRepository(User).findOne({ where: { id: userId } });

      if (!user) {
        return next({ status: 404, message: 'User not found.' });
      }

      // Same as for permissions: nobody lifts their own limits
      if (req.user?.id === user.id || !canModifyUser(user, req.user)) {
        return next({
          status: 403,
          message: 'You do not have permission to modify this user',
        });
      }

      const rules = cleanRules(req.body.rules);
      await getRepository(UserRequestRules).save(
        new UserRequestRules({ userId, profiles: rules })
      );

      return res.status(200).json({ rules });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

export default requestRulesRoutes;
