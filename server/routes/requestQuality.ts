// Fork (Nirvana77/seerr): change the quality profile of a request, also after it
// was approved. Kept out of request.ts to avoid conflicts with upstream.
import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import type { User } from '@server/entity/User';
import type { RequestQualityResponse } from '@server/interfaces/api/requestInterfaces';
import { Permission } from '@server/lib/permissions';
import { getProfileCheck } from '@server/lib/requestRules';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import requestLock, { requestKey } from '@server/utils/requestLock';
import { Router } from 'express';
import { In, Not } from 'typeorm';

class QualityError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

const loadRequest = async (id: number, user?: User): Promise<MediaRequest> => {
  const request = await getRepository(MediaRequest).findOne({
    where: { id },
    relations: { requestedBy: true, modifiedBy: true },
  });

  if (!request) {
    throw new QualityError(404, 'Request not found.');
  }

  if (!user?.hasPermission(Permission.MANAGE_REQUESTS)) {
    if (
      request.requestedBy.id !== user?.id ||
      !user.hasPermission(Permission.EDIT_OWN_QUALITY)
    ) {
      throw new QualityError(
        403,
        'You do not have permission to change the quality of this request.'
      );
    }

    // The profile belongs to the whole movie or series, not to one request
    const others = await getRepository(MediaRequest).count({
      where: {
        media: { id: request.media.id },
        is4k: request.is4k,
        status: Not(MediaRequestStatus.DECLINED),
        requestedBy: { id: Not(request.requestedBy.id) },
      },
    });

    if (others > 0) {
      throw new QualityError(
        403,
        'Someone else has also requested this title, so only a request manager can change its quality.'
      );
    }
  }

  if (request.status === MediaRequestStatus.DECLINED) {
    throw new QualityError(
      409,
      'The quality of a declined request cannot be changed.'
    );
  }

  return request;
};

/** Already sent to Radarr/Sonarr, so the profile has to be changed there too */
const isSent = (request: MediaRequest) =>
  request.status === MediaRequestStatus.APPROVED ||
  request.status === MediaRequestStatus.COMPLETED;

const pickServer = <
  T extends { id: number; is4k: boolean; isDefault: boolean },
>(
  servers: T[],
  request: MediaRequest
): T => {
  const candidates = servers.filter((s) => s.is4k === request.is4k);
  const serviceId = isSent(request)
    ? request.media[request.is4k ? 'serviceId4k' : 'serviceId']
    : undefined;
  const server =
    candidates.find((s) => s.id === serviceId) ??
    candidates.find((s) => s.id === request.serverId) ??
    candidates.find((s) => s.isDefault);

  if (!server) {
    throw new QualityError(409, 'No server is configured for this request.');
  }

  return server;
};

/** One interface over Radarr and Sonarr for the title behind a request */
const getTarget = async (request: MediaRequest) => {
  const settings = getSettings();
  const { media } = request;

  if (request.type === MediaType.MOVIE) {
    const server = pickServer(settings.radarr, request);
    const radarr = new RadarrAPI({
      apiKey: server.apiKey,
      url: RadarrAPI.buildUrl(server, '/api/v3'),
    });
    const movie = isSent(request)
      ? (await radarr.getLibraryMoviesByTmdbId(media.tmdbId))[0]
      : undefined;

    return {
      server,
      profiles: await radarr.getProfiles(),
      title: movie,
      setProfile: async (profileId: number) => {
        if (movie) {
          await radarr.setQualityProfile(movie.id, profileId);
        }
      },
      search: async () => {
        if (movie) {
          await radarr.searchMovie(movie.id);
        }
      },
    };
  }

  const server = pickServer(settings.sonarr, request);
  const sonarr = new SonarrAPI({
    apiKey: server.apiKey,
    url: SonarrAPI.buildUrl(server, '/api/v3'),
  });
  const series =
    isSent(request) && media.tvdbId
      ? (await sonarr.getLibrarySeriesByTvdbId(media.tvdbId))[0]
      : undefined;
  const seriesId = series?.id;

  return {
    server,
    profiles: await sonarr.getProfiles(),
    title: series,
    setProfile: async (profileId: number) => {
      if (seriesId) {
        await sonarr.setQualityProfile(seriesId, profileId);
      }
    },
    search: async () => {
      if (seriesId) {
        for (const season of request.seasons) {
          await sonarr.searchSeason(seriesId, season.seasonNumber);
        }
      }
    },
  };
};

const loadTarget = async (request: MediaRequest) => {
  const app = request.type === MediaType.MOVIE ? 'Radarr' : 'Sonarr';
  let target: Awaited<ReturnType<typeof getTarget>>;

  try {
    target = await getTarget(request);
  } catch (e) {
    if (e instanceof QualityError) {
      throw e;
    }
    logger.error(`Failed to reach ${app} for a quality change`, {
      label: 'Media Request',
      requestId: request.id,
      errorMessage: e.message,
    });
    throw new QualityError(502, `${app} could not be reached.`);
  }

  if (isSent(request) && !target.title) {
    throw new QualityError(409, `This title is not in ${app}.`);
  }

  return {
    ...target,
    app,
    currentProfileId:
      target.title?.qualityProfileId ??
      request.profileId ??
      target.server.activeProfileId,
  };
};

const profileCheck = (
  request: MediaRequest,
  serverId: number,
  user: User | undefined
) =>
  getProfileCheck(
    user,
    request.type === MediaType.MOVIE ? 'radarr' : 'sonarr',
    serverId,
    request.is4k
  );

const requestQualityRoutes = Router();

requestQualityRoutes.get<{ requestId: string }, RequestQualityResponse>(
  '/:requestId/quality',
  async (req, res, next) => {
    try {
      const request = await loadRequest(Number(req.params.requestId), req.user);
      const target = await loadTarget(request);
      const isAllowed = await profileCheck(request, target.server.id, req.user);

      return res.status(200).json({
        currentProfileId: target.currentProfileId,
        profiles: target.profiles
          .filter(({ id }) => id === target.currentProfileId || isAllowed(id))
          .map(({ id, name }) => ({ id, name })),
      });
    } catch (e) {
      next({ status: e.status ?? 500, message: e.message });
    }
  }
);

requestQualityRoutes.put<{ requestId: string }>(
  '/:requestId/quality',
  async (req, res, next) => {
    const requestId = Number(req.params.requestId);
    const profileId = req.body.profileId;

    try {
      return await requestLock.dispatch(requestKey(requestId), async () => {
        const request = await loadRequest(requestId, req.user);
        const target = await loadTarget(request);

        if (!target.profiles.some((profile) => profile.id === profileId)) {
          throw new QualityError(400, 'Unknown quality profile.');
        }

        const changed = target.currentProfileId !== profileId;

        if (
          changed &&
          !(await profileCheck(request, target.server.id, req.user))(profileId)
        ) {
          throw new QualityError(
            403,
            'You are not allowed to use this quality profile.'
          );
        }

        if (changed) {
          try {
            await target.setProfile(profileId);
          } catch (e) {
            logger.error(`Failed to change the quality in ${target.app}`, {
              label: 'Media Request',
              requestId,
              errorMessage: e.message,
            });
            throw new QualityError(
              502,
              `${target.app} did not accept the quality change.`
            );
          }
        }

        // Every request for the title shows the new profile. No listeners: saving
        // an approved request would send it to Radarr/Sonarr again.
        await getRepository(MediaRequest)
          .createQueryBuilder()
          .update()
          .set({
            profileId,
            serverId: target.server.id,
            modifiedBy: req.user,
          })
          .where(
            isSent(request)
              ? {
                  media: { id: request.media.id },
                  is4k: request.is4k,
                  status: In([
                    MediaRequestStatus.APPROVED,
                    MediaRequestStatus.COMPLETED,
                  ]),
                }
              : { id: requestId }
          )
          .callListeners(false)
          .execute();

        if (changed) {
          logger.info('Quality profile of a request changed', {
            label: 'Media Request',
            requestId,
            userId: req.user?.id,
            from: target.currentProfileId,
            to: profileId,
          });

          if (isSent(request) && !target.server.preventSearch) {
            await target.search();
          }
        }

        return res.status(200).json(await loadRequest(requestId, req.user));
      });
    } catch (e) {
      next({ status: e.status ?? 500, message: e.message });
    }
  }
);

export default requestQualityRoutes;
