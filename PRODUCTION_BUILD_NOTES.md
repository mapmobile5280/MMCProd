# Production Build Notes

## Deploy from git

Production deploys now come from GitHub, not from file upload.

- Repo: `mapmobile5280/MMCProd`, branch `main`.
- The Vercel project `MMCProd` builds every push to `main`.
- The push must be a fast-forward. Do not force push.
- Flow: commit on the chat branch, then push it to `main`.

```bash
git push "https://x-access-token:${GITHUB_TOKEN}@github.com/mapmobile5280/MMCProd.git" HEAD:main
```

The token comes from project secrets as `GITHUB_TOKEN` and needs `repo`
write access. Never write the token in a file, a commit or a chat message.

Why: the old path uploaded every file to the Vercel API and stopped with
`api-upload-free` after 5000 files in a day.


## Map & Data Requirements
- **No Mock Data**: All installation markers and service data must be pulled from the production database.
- **Remove Jitter**: Sequential rendering and jitter effects used for demonstration should be disabled or replaced with real-time streaming data.
- **Location Accuracy**: Implementation must use real customer service addresses but obfuscated to **1 mile accuracy** (approx. 0.015 decimal degrees) to protect customer privacy while maintaining visual density.
- **Live Updates**: The "Live Updates" dashboard should connect to the actual installation job stream.
