# Production Build Notes

## Deploy from git

Production deploys now come from GitHub, not from file upload.

- Repo: `mapmobile5280/MMCProd`, branch `main`.
- The Vercel project `MMCProd` builds every push to `main`.
- The push must be a fast-forward. Do not force push.
- Flow: commit on the chat branch, then run one command.

```bash
node scripts/push-deploy.mjs
```

The script pushes to `main`, then asks Vercel to build that exact commit and
points `mapmobileco.vercel.app` at it.

Commit author rule: Vercel blocks a build that a plain push starts when it
cannot match the commit author to a project member. A commit authored as
`noreply@codebuff.com` shows `BLOCKED` on the Vercel dashboard.

Fix: author commits with the GitHub email of the project member. This chat
uses `365428996+mapmobilecodenver@users.noreply.github.com`:

```bash
git config user.email '365428996+mapmobilecodenver@users.noreply.github.com'
```

A plain `git push` then builds by itself. Keep `scripts/push-deploy.mjs` as
the fallback. The build from the same Git ref has the same code and history,
so nothing is lost and no file upload happens.

Secrets: `github_token` (repo write) and `vercel_token`. Never write a token
in a file, a commit or a chat message.

Why: the old path uploaded every file to the Vercel API and stopped with
`api-upload-free` after 5000 files in a day.


## Map & Data Requirements
- **No Mock Data**: All installation markers and service data must be pulled from the production database.
- **Remove Jitter**: Sequential rendering and jitter effects used for demonstration should be disabled or replaced with real-time streaming data.
- **Location Accuracy**: Implementation must use real customer service addresses but obfuscated to **1 mile accuracy** (approx. 0.015 decimal degrees) to protect customer privacy while maintaining visual density.
- **Live Updates**: The "Live Updates" dashboard should connect to the actual installation job stream.
