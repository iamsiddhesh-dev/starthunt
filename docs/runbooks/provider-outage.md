# Runbook: a model provider is failing

Users see "rate-limited right now", "took way too long" or "something glitched".

## Find out what is wrong

```bash
pnpm --filter web measure:llm -- --days 1
```

The second table counts failed tries per task and provider.

| Failure | Meaning | What to do |
|---|---|---|
| `busy` | A rate limit: per minute, or per day | `pnpm --filter web probe:providers -- --limits` shows what is left today. Past the daily limit, only the backup answers until it resets. |
| `server`, `network`, `timeout` | The provider is down or slow | Check its status page. The breaker already tries it last. |
| `key` | A key was refused | The log line names it: `groq:2` is the second key in `GROQ_API_KEYS`. Replace it on Vercel and redeploy. |
| `gone` | A model was retired | Change it in `packages/llm/src/routes.ts`, after `probe:providers` passes on the new one. |
| `schema` | A reply did not fit the schema | Occasional is normal. Many in a row means a model changed: run `probe:providers`. |
| `bug` | Our request was wrong | Read Sentry. |

## If everything is down

The chain ends at Cloudflare Workers AI. If both it and Groq fail there is no
third provider: users get the "busy" or "glitched" line and their quota is
refunded. Adding a provider is a change to `routes.ts`, and it must not train on
what it is sent.
