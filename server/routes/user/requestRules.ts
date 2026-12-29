// Fork (Nirvana77/seerr): per-user request rules, shown on the user's permissions page.
import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import type {
  ProfileRule,
  RequestRulesResponse,
} from '@server/interfaces/api/requestRulesInterfaces';
import { Permission } from '@server/lib/permissions';
import { defaultProfileIds } from '@server/lib/requestRules';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { Router } from 'express';
import { canModifyUser } from '.';

const requestRulesRoutes = Router({ mergeParams: true });

const getServers = (): Promise<RequestRulesResponse['servers']> => {
  const { radarr, sonarr } = getSettings();
  const all = [
    ...radarr.map((server) => ({
      service: 'radarr' as const,
      server,
      api: new RadarrAPI({
        apiKey: server.apiKey,
        url: RadarrAPI.buildUrl(server, '/api/v3'),
      }),
    })),
    ...sonarr.map((server) => ({
      service: 'sonarr' as const,
      server,
      api: new SonarrAPI({
        apiKey: server.apiKey,
        url: SonarrAPI.buildUrl(server, '/api/v3'),
      }),
    })),
  ];

  return Promise.all(
    all.map(async ({ service, server, api }) => ({
      service,
      id: server.id,
      name: server.name,
      defaultProfileIds: defaultProfileIds(server),
      profiles: await api
        .getProfiles()
        .then((profiles) => profiles.map(({ id, name }) => ({ id, name })))
        .catch((e) => {
          logger.warn('Failed to load quality profiles', {
            label: 'Request Rules',
            server: server.name,
            errorMessage: e.message,
          });
          return null;
        }),
    }))
  );
};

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

      return res
        .status(200)
        .json({ rules: rules?.profiles ?? [], servers: await getServers() });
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

      const rules = req.body.rules.map(({ service, serverId, profileIds }) => ({
        service,
        serverId,
        profileIds: [...new Set(profileIds)],
      }));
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
