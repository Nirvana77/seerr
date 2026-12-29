// Fork (Nirvana77/seerr): the request rules of every user without rules of their own.
import type {
  ProfileRule,
  RequestRulesResponse,
} from '@server/interfaces/api/requestRulesInterfaces';
import { cleanRules, getRuleServers } from '@server/lib/requestRules';
import { getSettings } from '@server/lib/settings';
import { Router } from 'express';

const defaultRequestRulesRoutes = Router();

defaultRequestRulesRoutes.get<never, RequestRulesResponse>(
  '/',
  async (_req, res, next) => {
    try {
      return res.status(200).json({
        rules: getSettings().main.defaultRequestRules ?? [],
        servers: await getRuleServers(),
      });
    } catch (e) {
      next({ status: 500, message: e.message });
    }
  }
);

defaultRequestRulesRoutes.put<
  never,
  { rules: ProfileRule[] },
  { rules: ProfileRule[] }
>('/', async (req, res, next) => {
  try {
    const settings = getSettings();
    const rules = cleanRules(req.body.rules);
    settings.main.defaultRequestRules = rules;
    await settings.save();

    return res.status(200).json({ rules });
  } catch (e) {
    next({ status: 500, message: e.message });
  }
});

export default defaultRequestRulesRoutes;
