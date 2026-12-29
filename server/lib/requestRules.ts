// Fork (Nirvana77/seerr): which quality profiles a user may pick.
import { getRepository } from '@server/datasource';
import type { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import type { ProfileRule } from '@server/interfaces/api/requestRulesInterfaces';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';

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
  const rule = rules?.profiles.find(
    (r) => r.service === service && r.serverId === server?.id
  );

  if (!server || !rule) {
    return () => true;
  }

  const allowed = new Set([...rule.profileIds, ...defaultProfileIds(server)]);
  return (profileId) => allowed.has(profileId);
};
