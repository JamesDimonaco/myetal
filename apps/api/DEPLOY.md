# MyEtAl API: deployment

The API and its Postgres run on Railway. The web app runs on Vercel. Merging to
`main` deploys both, separately, so one can be live before the other.

## What happens on deploy

1. Railway builds `Dockerfile` (settings are in `railway.json`).
2. The container runs `alembic upgrade head`, then starts uvicorn.
3. Railway sends traffic to it once `/healthz` answers.

A failing migration stops the new container from starting.

If the web app needs a new column, ship the migration first in its own pull
request, and wait for that deploy to be live.

## Rolling back

Redeploy the previous version in Railway. This only works if the bad deploy had
no migration. An older image does not know the newer migration, so it will not
start. In that case fix it with a new deploy.

Take a database backup before any migration that drops or rewrites data.

## One worker only

Keep `--workers 1`. Rate limits, email caps, PDF upload sessions and view
de-duplication live in the process's memory. If one worker is not enough, move
those to Redis first.

## Settings

Every variable is in `.env.example`. The API will not start outside `dev`
without `SECRET_KEY` and `BETTER_AUTH_SECRET`. `BETTER_AUTH_SECRET` must match
the one on Vercel.

Admins are the emails in `ADMIN_EMAILS`.

## Checks

```bash
curl -fsS https://api.myetal.app/healthz    # the process is up
curl -fsS https://api.myetal.app/readyz     # the database answers
curl -fsS https://myetal.app/api/auth/jwks  # sign-in keys; must list at least one
```

## Sign-in callback addresses

These must be allowed in each provider's settings:

- Google: `https://myetal.app/api/auth/callback/google`
- GitHub: `https://myetal.app/api/auth/callback/github`
- ORCID: `https://myetal.app/api/auth/oauth2/callback/orcid`

The mobile app goes through `https://myetal.app/auth/mobile-bounce`, which hands
the session to the app. The providers never see that address.
