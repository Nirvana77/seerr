// Fork (Nirvana77/seerr): which quality profiles a user may pick.
import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { getRepository } from '@server/datasource';
import type { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import type {
  ProfileRule,
  RequestRulesResponse,
} from '@server/interfaces/api/requestRulesInterfaces';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

type Service = ProfileRule['service'];

/** What the admin set as default is always allowed, or plain requests would fail */
export const defaultProfileIds = (
  server: RadarrSettings | SonarrSettings
): number[] =>
  [
    server.activeProfileId,
    'activeAnimeProfileId' in server ? server.activeAnimeProfileId : undefined,
  ].filter((id): id is number => !!id);

/**
 * Returns a check for the profiles the user may pick on a server. Falls back to the
 * default server like requests do when serverId is missing or unknown.
 */
export const getProfileCheck = async (
  user: User | undefined,
  service: Service,
  serverId: number | null | undefined,
  is4k: boolean
): Promise<(profileId: number) => boolean> => {
  if (!user) {
    return () => false;
  }

  if (user.hasPermission(Permission.MANAGE_REQUESTS)) {
    return () => true;
  }

  const servers: (RadarrSettings | SonarrSettings)[] = getSettings()[service];
  const candidates = servers.filter((s) => s.is4k === is4k);
  const server =
    candidates.find((s) => s.id === serverId) ??
    candidates.find((s) => s.isDefault);
  const rules = await getRepository(UserRequestRules).findOne({
    where: { userId: user.id },
  });
  const isServer = (r: ProfileRule) =>
    r.service === service && r.serverId === server?.id;
  // The user's own rule for a server replaces the default one, also when it is wider
  const rule =
    rules?.profiles.find(isServer) ??
    getSettings().main.defaultRequestRules?.find(isServer);

  if (!server || !rule?.profileIds) {
    return () => true;
  }

  const allowed = new Set([...rule.profileIds, ...defaultProfileIds(server)]);
  return (profileId) => allowed.has(profileId);
};

/** Drops unknown fields and duplicate ids */
export const cleanRules = (rules: ProfileRule[]): ProfileRule[] =>
  rules.map(({ service, serverId, profileIds }) => ({
    service,
    serverId,
    profileIds: profileIds && [...new Set(profileIds)],
  }));

/** The servers with their profiles, for the settings pages */
export const getRuleServers = (): Promise<RequestRulesResponse['servers']> => {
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
