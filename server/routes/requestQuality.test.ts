import assert from 'node:assert/strict';
import { before, beforeEach, describe, it, mock } from 'node:test';

import ServarrBase from '@server/api/servarr/base';
import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import requestQualityRoutes from './requestQuality';

mock.method(MediaRequest, 'sendNotification', async () => undefined);
const sendToRadarr = mock.method(
  MediaRequestSubscriber.prototype,
  'sendToRadarr',
  async () => undefined
).mock;
mock.method(
  MediaRequestSubscriber.prototype,
  'sendToSonarr',
  async () => undefined
);

// Fake Radarr/Sonarr: records what would have been sent
let calls: string[] = [];
let inLibrary = true;
let failProfile = false;

const stub = (proto: object, name: string, fn: unknown) =>
  Object.defineProperty(proto, name, {
    get: () => fn,
    set() {},
    configurable: true,
  });

stub(ServarrBase.prototype, 'getProfiles', async () => [
  { id: 1, name: 'HD' },
  { id: 2, name: 'UHD' },
]);
stub(RadarrAPI.prototype, 'getLibraryMoviesByTmdbId', async () =>
  inLibrary ? [{ id: 70, qualityProfileId: 1 }] : []
);
stub(SonarrAPI.prototype, 'getLibrarySeriesByTvdbId', async () =>
  inLibrary ? [{ id: 80, qualityProfileId: 1 }] : []
);
stub(
  RadarrAPI.prototype,
  'setQualityProfile',
  async (id: number, p: number) => {
    if (failProfile) throw new Error('nope');
    calls.push(`radarr profile ${id} ${p}`);
  }
);
stub(RadarrAPI.prototype, 'searchMovie', async (id: number) => {
  calls.push(`radarr search ${id}`);
});
stub(
  SonarrAPI.prototype,
  'setQualityProfile',
  async (id: number, p: number) => {
    calls.push(`sonarr profile ${id} ${p}`);
  }
);
stub(SonarrAPI.prototype, 'searchSeason', async (id: number, s: number) => {
  calls.push(`sonarr search ${id} S${s}`);
});

let app: Express;

before(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: 'test', resave: false, saveUninitialized: false }));
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/request', requestQualityRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
});

setupTestDb();

beforeEach(() => {
  calls = [];
  inLibrary = true;
  failProfile = false;
  const server = {
    id: 0,
    name: 'main',
    hostname: 'localhost',
    port: 1,
    apiKey: 'k',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    is4k: false,
    isDefault: true,
    preventSearch: false,
    tags: [],
  };
  const settings = getSettings();
  settings.main.localLogin = true;
  settings.radarr = [server as unknown as RadarrSettings];
  settings.sonarr = [server as unknown as SonarrSettings];
});

const user = (email: string) =>
  getRepository(User).findOneOrFail({ where: { email } });

/** Logs in as demo with exactly these permissions */
async function demo(...permissions: Permission[]) {
  const account = await user('demo@seerr.dev');
  account.permissions = permissions.reduce((a, b) => a + b, 0);
  await getRepository(User).save(account);
  return login('demo@seerr.dev');
}

async function login(email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

async function seed(
  status: MediaRequestStatus,
  owner = 'demo@seerr.dev',
  type = MediaType.MOVIE,
  existing?: Media
) {
  const media =
    existing ??
    (await getRepository(Media).save(
      new Media({
        mediaType: type,
        tmdbId: 123,
        tvdbId: type === MediaType.TV ? 456 : undefined,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
      })
    ));
  return getRepository(MediaRequest).save(
    new MediaRequest({
      type,
      status,
      media,
      requestedBy: await user(owner),
      is4k: false,
      seasons:
        type === MediaType.TV
          ? [2, 3].map(
              (seasonNumber) => new SeasonRequest({ seasonNumber, status })
            )
          : [],
    })
  );
}

const stored = (id: number) =>
  getRepository(MediaRequest).findOneOrFail({ where: { id } });

describe('/request/:requestId/quality', () => {
  for (const status of [
    MediaRequestStatus.APPROVED,
    MediaRequestStatus.COMPLETED,
  ]) {
    it(`changes and searches an own movie with status ${status}`, async () => {
      const own = await seed(status);
      const agent = await demo(Permission.REQUEST, Permission.EDIT_OWN_QUALITY);
      sendToRadarr.resetCalls();

      const options = await agent.get(`/request/${own.id}/quality`);
      assert.deepStrictEqual(options.body, {
        currentProfileId: 1,
        profiles: [
          { id: 1, name: 'HD' },
          { id: 2, name: 'UHD' },
        ],
      });

      const res = await agent
        .put(`/request/${own.id}/quality`)
        .send({ profileId: 2 });
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(calls, [
        'radarr profile 70 2',
        'radarr search 70',
      ]);

      const after = await stored(own.id);
      assert.strictEqual(after.profileId, 2);
      assert.strictEqual(after.status, status);
      // must not go through the normal "send approved request" path again
      assert.strictEqual(sendToRadarr.callCount(), 0);
    });
  }

  it('searches only the requested seasons of a series', async () => {
    const own = await seed(
      MediaRequestStatus.APPROVED,
      undefined,
      MediaType.TV
    );
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const res = await agent
      .put(`/request/${own.id}/quality`)
      .send({ profileId: 2 });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls, [
      'sonarr profile 80 2',
      'sonarr search 80 S2',
      'sonarr search 80 S3',
    ]);
  });

  it('only stores the profile while the request is pending', async () => {
    const own = await seed(MediaRequestStatus.PENDING);
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const res = await agent
      .put(`/request/${own.id}/quality`)
      .send({ profileId: 2 });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual((await stored(own.id)).profileId, 2);
  });

  it('refuses users without the permission, also with advanced requests', async () => {
    const own = await seed(MediaRequestStatus.APPROVED);
    const agent = await demo(Permission.REQUEST, Permission.REQUEST_ADVANCED);

    assert.strictEqual(
      (await agent.get(`/request/${own.id}/quality`)).status,
      403
    );
    const res = await agent
      .put(`/request/${own.id}/quality`)
      .send({ profileId: 2 });
    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(calls, []);
  });

  it("refuses someone else's request, but lets a manager change it", async () => {
    const other = await seed(MediaRequestStatus.APPROVED, 'admin@seerr.dev');
    const url = `/request/${other.id}/quality`;

    let agent = await demo(Permission.EDIT_OWN_QUALITY);
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      403
    );
    assert.deepStrictEqual(calls, []);

    agent = await demo(Permission.MANAGE_REQUESTS);
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      200
    );
    assert.strictEqual(calls.length, 2);
  });

  it('refuses a title someone else also requested, unless theirs was declined', async () => {
    const own = await seed(MediaRequestStatus.APPROVED);
    const other = await seed(
      MediaRequestStatus.COMPLETED,
      'admin@seerr.dev',
      MediaType.MOVIE,
      own.media
    );
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const url = `/request/${own.id}/quality`;
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      403
    );
    assert.deepStrictEqual(calls, []);

    await getRepository(MediaRequest).update(other.id, {
      status: MediaRequestStatus.DECLINED,
    });
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      200
    );
  });

  it('rejects declined requests, unknown profiles and missing titles', async () => {
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const put = async (id: number, profileId: number) =>
      (await agent.put(`/request/${id}/quality`).send({ profileId })).status;

    const own = await seed(MediaRequestStatus.APPROVED);
    assert.strictEqual(await put(own.id, 99), 400);
    inLibrary = false;
    assert.strictEqual(await put(own.id, 2), 409);
    await getRepository(MediaRequest).update(own.id, {
      status: MediaRequestStatus.DECLINED,
    });
    assert.strictEqual(await put(own.id, 2), 409);
    assert.strictEqual(await put(99999, 2), 404);
    assert.deepStrictEqual(calls, []);
  });

  it('does not search again when the profile stays the same', async () => {
    const own = await seed(MediaRequestStatus.APPROVED);
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const res = await agent
      .put(`/request/${own.id}/quality`)
      .send({ profileId: 1 });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls, []);
  });

  it('keeps the old profile when Radarr refuses the change', async () => {
    const own = await seed(MediaRequestStatus.APPROVED);
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    failProfile = true;
    const res = await agent
      .put(`/request/${own.id}/quality`)
      .send({ profileId: 2 });

    assert.strictEqual(res.status, 502);
    assert.notStrictEqual((await stored(own.id)).profileId, 2);
    assert.deepStrictEqual(calls, []);
  });

  it('only offers and accepts the allowed profiles', async () => {
    const own = await seed(MediaRequestStatus.APPROVED);
    const agent = await demo(Permission.EDIT_OWN_QUALITY);
    const url = `/request/${own.id}/quality`;
    const { id: userId } = await user('demo@seerr.dev');
    const allow = (profileIds: number[], serverId = 0) =>
      getRepository(UserRequestRules).save(
        new UserRequestRules({
          userId,
          profiles: [{ service: 'radarr', serverId, profileIds }],
        })
      );

    await allow([]);
    assert.deepStrictEqual((await agent.get(url)).body.profiles, [
      { id: 1, name: 'HD' },
    ]);
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      403
    );
    assert.deepStrictEqual(calls, []);

    // a rule for another server doesn't count
    await allow([], 5);
    assert.strictEqual((await agent.get(url)).body.profiles.length, 2);

    await allow([2]);
    assert.strictEqual(
      (await agent.put(url).send({ profileId: 2 })).status,
      200
    );
  });
});
