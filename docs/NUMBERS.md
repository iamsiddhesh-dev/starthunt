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
