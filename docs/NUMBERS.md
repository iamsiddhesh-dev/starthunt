# Numbers

Every number claimed about this project, with the command that reproduces it.

## Latency of the read endpoints

`npm run measure:latency`: 50 sequential requests per path from a client in India, one anonymous account, time to the last byte. The database is in Mumbai.

| Date | Commit | Function region | Path | p50 ms | p95 ms |
|---|---|---|---|---|---|
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/` (static, control) | 40 | 54 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/usage` | 1898 | 2117 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/account` | 1073 | 1260 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/applications` | 1463 | 1508 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/conversations` | 1056 | 1183 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/keys` | 1422 | 1456 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/` (static, control) | 49 | 276 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/usage` | 81 | 756 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/account` | 66 | 91 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/applications` | 65 | 91 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/conversations` | 60 | 206 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/keys` | 71 | 367 |

## Security

| Date | Commit | Metric | Value | How to check |
|---|---|---|---|---|
| 2026-12-10 | `3715e60` | Known security issues open | 4 before, 0 after | `npm test` covers the owner check, per-user cache and quota refunds; the unused route is gone from `next build` output |
