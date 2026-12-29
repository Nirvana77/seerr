import assert from 'node:assert/strict';
import { before, beforeEach, describe, it, mock } from 'node:test';

import ServarrBase from '@server/api/servarr/base';
import TheMovieDb from '@server/api/themoviedb';
import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { MediaRequest } from '@server/entity/MediaRequest';
import OverrideRule from '@server/entity/OverrideRule';
import { User } from '@server/entity/User';
import { UserRequestRules } from '@server/entity/UserRequestRules';
import { Permission } from '@server/lib/permissions';
import type { RadarrSettings, SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import requestRoutes from '@server/routes/request';
import serviceRoutes from '@server/routes/service';
import settingsRoutes from '@server/routes/settings';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import userRoutes from '.';

mock.method(MediaRequest, 'sendNotification', async () => undefined);
for (const name of ['sendToRadarr', 'sendToSonarr'] as const) {
  mock.method(MediaRequestSubscriber.prototype, name, async () => undefined);
}

const stub = (proto: object, name: string, fn: unknown) =>
  Object.defineProperty(proto, name, {
    get: () => fn,
    set() {},
    configurable: true,
  });

const profiles = [
  { id: 1, name: 'Default' },
  { id: 2, name: 'Anime' },
  { id: 3, name: 'HD' },
  { id: 4, name: 'UHD' },
];
stub(ServarrBase.prototype, 'getProfiles', async () => profiles);
stub(ServarrBase.prototype, 'getRootFolders', async () => []);
stub(ServarrBase.prototype, 'getTags', async () => []);
stub(ServarrBase.prototype, 'getSystemStatus', async () => ({
  version: '4.0.0',
}));
const tmdbTitle = {
  genres: [],
  original_language: 'en',
  keywords: { keywords: [], results: [] },
  seasons: [{ season_number: 1, episode_count: 5 }],
};
stub(TheMovieDb.prototype, 'getMovie', async (a: { movieId: number }) => ({
  ...tmdbTitle,
  id: a.movieId,
  external_ids: {},
}));
stub(TheMovieDb.prototype, 'getTvShow', async (a: { tvId: number }) => ({
  ...tmdbTitle,
  id: a.tvId,
  external_ids: { tvdb_id: a.tvId },
}));

let app: Express;
before(() => {
  app = express();
  app.use(express.json());
  app.use(session({ secret: 't', resave: false, saveUninitialized: false }));
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/user', isAuthenticated(), userRoutes);
  app.use('/request', isAuthenticated(), requestRoutes);
  app.use('/service', isAuthenticated(), serviceRoutes);
  app.use('/settings', isAuthenticated(Permission.ADMIN), settingsRoutes);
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

let userId: number;
let url: string;

beforeEach(async () => {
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
    tags: [],
  };
  const settings = getSettings();
  settings.main.localLogin = true;
  settings.main.defaultRequestRules = undefined;
  mock.method(settings, 'save', async () => undefined);
  settings.radarr = [server as unknown as RadarrSettings];
  settings.sonarr = [
    { ...server, activeAnimeProfileId: 2 } as unknown as SonarrSettings,
  ];
  userId = (await demoUser()).id;
  url = `/user/${userId}/settings/request-rules`;
});

const demoUser = () =>
  getRepository(User).findOneOrFail({ where: { email: 'demo@seerr.dev' } });

async function login(email: string) {
  const agent = request.agent(app);
  const res = await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' });
  assert.strictEqual(res.status, 200);
  return agent;
}

async function demo(...permissions: Permission[]) {
  const user = await demoUser();
  user.permissions = permissions.reduce((a, b) => a + b, 0);
  await getRepository(User).save(user);
  return login('demo@seerr.dev');
}

const limit = (...rules: UserRequestRules['profiles']) =>
  getRepository(UserRequestRules).save(
    new UserRequestRules({ userId, profiles: rules })
  );
const onlyHd = () =>
  limit(
    { service: 'radarr', serverId: 0, profileIds: [3] },
    { service: 'sonarr', serverId: 0, profileIds: [3] }
  );

describe('/user/:id/settings/request-rules', () => {
  it('lets an admin read and replace the rules', async () => {
    const admin = await login('admin@seerr.dev');
    const empty = await admin.get(url);
    assert.deepStrictEqual(empty.body.rules, []);
    assert.deepStrictEqual(empty.body.servers[1], {
      service: 'sonarr',
      id: 0,
      name: 'main',
      defaultProfileIds: [1, 2],
      profiles,
    });

    const rules = [{ service: 'radarr', serverId: 0, profileIds: [3] }];
    assert.strictEqual((await admin.put(url).send({ rules })).status, 200);
    assert.deepStrictEqual((await admin.get(url)).body.rules, rules);
    await admin.put(url).send({ rules: [] });
    assert.deepStrictEqual((await admin.get(url)).body.rules, []);
    assert.strictEqual(
      (await admin.get('/user/999/settings/request-rules')).status,
      404
    );
  });

  it('refuses normal users, and user managers changing their own rules', async () => {
    let agent = await demo(Permission.REQUEST);
    assert.strictEqual((await agent.get(url)).status, 403);
    assert.strictEqual((await agent.put(url).send({ rules: [] })).status, 403);

    agent = await demo(Permission.MANAGE_USERS);
    assert.strictEqual((await agent.put(url).send({ rules: [] })).status, 403);
  });

  it('removes the rules together with the user', async () => {
    await onlyHd();
    await getRepository(User).delete(userId);
    assert.strictEqual(await getRepository(UserRequestRules).count(), 0);
  });
});

describe('allowed quality profiles', () => {
  const advanced = [Permission.REQUEST, Permission.REQUEST_ADVANCED];
  const movie = (profileId?: number, mediaId = 11) => ({
    mediaType: MediaType.MOVIE,
    mediaId,
    serverId: 0,
    profileId,
  });

  it('are enforced on new movie requests', async () => {
    await onlyHd();
    const agent = await demo(...advanced);
    const post = async (body: object) =>
      (await agent.post('/request').send(body)).status;

    assert.strictEqual(await post(movie(4)), 403);
    // leaving the server out must not get around the limit
    assert.strictEqual(await post({ ...movie(4), serverId: undefined }), 403);
    assert.strictEqual(await getRepository(MediaRequest).count(), 0);
    assert.strictEqual(await post(movie(3, 21)), 201);
    assert.strictEqual(await post(movie(1, 22)), 201);
    assert.strictEqual(await post(movie(undefined, 23)), 201);
  });

  it('are enforced on new series requests, with the anime default allowed', async () => {
    await onlyHd();
    const agent = await demo(...advanced);
    const post = async (profileId: number, mediaId: number) =>
      (
        await agent.post('/request').send({
          mediaType: MediaType.TV,
          mediaId,
          serverId: 0,
          seasons: [1],
          profileId,
        })
      ).status;

    assert.strictEqual(await post(4, 31), 403);
    assert.strictEqual(await post(2, 32), 201);
    assert.strictEqual(await post(3, 33), 201);
  });

  it('do not limit managers or users without rules', async () => {
    let agent = await demo(...advanced);
    assert.strictEqual(
      (await agent.post('/request').send(movie(4, 41))).status,
      201
    );
    await onlyHd();
    agent = await demo(Permission.REQUEST, Permission.MANAGE_REQUESTS);
    assert.strictEqual(
      (await agent.post('/request').send(movie(4, 42))).status,
      201
    );
  });

  it('accept the profile an override rule picks', async () => {
    await onlyHd();
    await getRepository(OverrideRule).save(
      new OverrideRule({ radarrServiceId: 0, language: 'en', profileId: 4 })
    );
    const agent = await demo(...advanced);
    const res = await agent.post('/request').send(movie(4));
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.profileId, 4);
  });

  it('are enforced when editing a pending request', async () => {
    const agent = await demo(...advanced);
    const { body } = await agent.post('/request').send(movie(4));
    assert.strictEqual(body.status, MediaRequestStatus.PENDING);
    await onlyHd();
    const put = async (profileId: number) =>
      (
        await agent
          .put(`/request/${body.id}`)
          .send({ mediaType: MediaType.MOVIE, serverId: 0, profileId })
      ).status;

    assert.strictEqual(await put(4), 200); // unchanged
    assert.strictEqual(await put(3), 200);
    assert.strictEqual(await put(4), 403);
  });

  it('are marked in the profile list of the request dialog', async () => {
    await onlyHd();
    const agent = await demo(...advanced);
    const allowed = async (service: string) =>
      (await agent.get(`/service/${service}/0`)).body.profiles
        .filter((p: { allowed: boolean }) => p.allowed)
        .map((p: { id: number }) => p.id);

    assert.deepStrictEqual(await allowed('radarr'), [1, 3]);
    assert.deepStrictEqual(await allowed('sonarr'), [1, 2, 3]);
  });

  it('come from the default unless the user has an own rule', async () => {
    const rule = (profileIds: number[] | null) => ({
      service: 'radarr' as const,
      serverId: 0,
      profileIds,
    });
    const admin = await login('admin@seerr.dev');
    const res = await admin
      .put('/settings/request-rules')
      .send({ rules: [rule([3, 3])] });
    assert.deepStrictEqual(res.body.rules, [rule([3])]);
    assert.deepStrictEqual(
      (await admin.get('/settings/request-rules')).body.rules,
      [rule([3])]
    );
    assert.deepStrictEqual((await admin.get(url)).body.defaults, [rule([3])]);

    const agent = await demo(...advanced);
    const allowed = async (service = 'radarr') =>
      (await agent.get(`/service/${service}/0`)).body.profiles
        .filter((p: { allowed: boolean }) => p.allowed)
        .map((p: { id: number }) => p.id);

    // default applies to existing users, only on the server it is for
    assert.deepStrictEqual(await allowed(), [1, 3]);
    assert.deepStrictEqual(await allowed('sonarr'), [1, 2, 3, 4]);
    assert.strictEqual(
      (await agent.post('/request').send(movie(4))).status,
      403
    );

    // a rule for another server keeps the default here
    await limit({ service: 'sonarr', serverId: 0, profileIds: [] });
    assert.deepStrictEqual(await allowed(), [1, 3]);
    // the own rule replaces the default instead of adding to it
    await limit(rule([4]));
    assert.deepStrictEqual(await allowed(), [1, 4]);
    // and can lift it
    await limit(rule(null));
    assert.deepStrictEqual(await allowed(), [1, 2, 3, 4]);
    assert.strictEqual(
      (await agent.post('/request').send(movie(4))).status,
      201
    );
  });

  it('only lets admins change the default', async () => {
    const agent = await demo(Permission.MANAGE_USERS);
    const target = '/settings/request-rules';
    assert.strictEqual((await agent.get(target)).status, 403);
    assert.strictEqual(
      (await agent.put(target).send({ rules: [] })).status,
      403
    );
  });
});
