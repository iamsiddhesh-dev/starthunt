// Asks GitHub to run the harvest workflow. If GitHub refuses, nothing would run
// and nothing would ping, so this says so at once.

export type Env = {
  GITHUB_TOKEN: string; // fine-grained: this repository, Actions read and write
  HEARTBEAT_URL?: string;
  REPO: string;
  WORKFLOW: string;
  REF: string;
};

export async function dispatchHarvest(env: Env): Promise<void> {
  const res = await fetch(`https://api.github.com/repos/${env.REPO}/actions/workflows/${env.WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "User-Agent": "starthunt-cron",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ ref: env.REF }),
  });
  if (res.ok) return;

  if (env.HEARTBEAT_URL) await fetch(`${env.HEARTBEAT_URL.replace(/\/+$/, "")}/fail`).catch(() => {});
  throw new Error(`GitHub answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await dispatchHarvest(env);
  },
};

export default worker;
