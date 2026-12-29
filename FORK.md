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

None yet: `develop` is the upstream release plus this file.
