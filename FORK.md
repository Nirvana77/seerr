# Nirvana77/seerr: what this fork adds

This is a fork of [seerr-team/seerr](https://github.com/seerr-team/seerr). Everything in upstream's [README](README.md) still applies. This page lists what's different.

## Branches

| Branch | Contains |
|---|---|
| `main` | Upstream's `main`, untouched. It only moves when upstream makes a release. Never commit here. |
| `develop` | The latest upstream release plus our changes. Default branch; build and deploy from here. |

`develop` here is **not** upstream's `develop` (their unreleased work).

A daily CronJob in the k8s repo (`Arr/prod/50-seerr-fork-sync.yaml`) fast-forwards `main` and rebases `develop` onto it. If a commit conflicts, `develop` is left alone and ntfy says so. GitHub Actions are turned off on this fork.

Nothing is rebuilt automatically. Run `k8s/Arr/build-seerr.sh` to deploy `develop`.

## Changes

### Permission "Change Quality of Own Requests"

Users with it get a **Change Quality** button on their own requests in the request list. Upstream only lets requests be edited while they are pending, so auto-approved users could never change anything.
- **Pending or failed request:** only the stored profile changes; it is used when the request is sent.
- **Approved or completed request:** the profile is also changed in Radarr or Sonarr, and a new search starts (for series, only the seasons of that request). Whether existing files get replaced is up to the profile: "Upgrades Allowed" must be on in Radarr/Sonarr.
- **Shared titles:** a profile belongs to the whole movie or series. If someone else requested the same title too (and wasn't declined), only a request manager can change it.
- Request managers and admins can do this for every request.

Code: `server/routes/requestQuality.ts` (`GET`/`PUT /api/v1/request/{id}/quality`), `src/components/RequestList/ChangeQualityModal`.

The permission is bit 536870912 (`EDIT_OWN_QUALITY`), the last free one in upstream's 32-bit permission number. If upstream ever uses that bit, clear it from all users before updating, or they silently get upstream's new permission. Further fork permissions need their own storage.

## Tests

`npx pnpm@10.24.0 install`, then `node server/test/index.mts [file]`, `pnpm typecheck`, `pnpm lint`.
