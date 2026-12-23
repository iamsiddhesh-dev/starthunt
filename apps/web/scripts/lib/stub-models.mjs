// Loaded into the server by measure:crash (NODE_OPTIONS --import). It answers in
// place of the model and embedding providers, slowly enough that a turn can be
// killed at a chosen moment, and costs nothing. The database stays real.

import { readFileSync } from "node:fs";

const facts = readFileSync(new URL("../fixtures/synthetic-facts.json", import.meta.url), "utf8");
const realFetch = globalThis.fetch;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHUNK_MS = 60;
const RERANK_MS = 1_500;
const REPLY =
  "honestly the backend work is your strongest card, so lead with the reconciliation service and the report you took from nine seconds to under one. the projects back it up but they come second. before you apply anywhere, write down two numbers you can defend in an interview, because someone will ask how you measured them. after that, pick three roles that ask for exactly what you have shipped, send those today, and chase them in a week.";

const DRAFTS = {
  email: {
    subject: "Application for your backend role",
    body: "Hi team,\n\nI built the reconciliation service at Ledgerly and took its report from nine seconds to under one.\n\nCould we talk for 15 minutes this week?\n\nThank you",
  },
  linkedin: { body: "Hi, I saw your backend role. I built a reconciliation service at Ledgerly. Could we talk this week?" },
};

const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
const head = () => ({ id: "stub", created: Math.floor(Date.now() / 1000), model: "stub" });

function scores(prompt) {
  const count = (prompt.match(/^\[\d+\] /gm) ?? []).length || 8;
  return {
    matches: Array.from({ length: count }, (_, i) => ({
      jobIndex: i + 1,
      score: 80 - i * 3,
      leadProof: "Software Engineer at Ledgerly",
      leadProofType: "experience",
      standoutProject: null,
      gaps: [],
      rationale: "their backend work overlaps with what you have shipped.",
      hiringSignal: "verified",
    })),
  };
}

// A search when the message asks for one, with the role and place it names, so
// no two searches of a run are the same and none is answered from the cache.
function searchCall(said) {
  const roleFocus = ["backend", "frontend", "full-stack", "data", "any"].find((r) => said.includes(r)) ?? "any";
  const locationPref = ["remote", "anywhere"].find((p) => said.includes(p)) ?? "local";
  return {
    id: "call_stub",
    type: "function",
    function: { name: "searchJobs", arguments: JSON.stringify({ roleFocus, locationPref, teamSizeBucket: "any" }) },
  };
}

function reply(body) {
  const last = body.messages.at(-1);
  const said = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
  if (body.response_format) {
    if (JSON.stringify(body.messages).includes("outreach assistant")) {
      return { message: { role: "assistant", content: JSON.stringify(DRAFTS) }, delay: RERANK_MS };
    }
    const asked = said.includes("structured facts") ? facts : JSON.stringify(scores(said));
    return { message: { role: "assistant", content: asked }, delay: said.includes("structured facts") ? 0 : RERANK_MS };
  }
  if (body.tools?.some((t) => t.function.name === "searchJobs") && said.includes("find me")) {
    return { message: { role: "assistant", content: null, tool_calls: [searchCall(said)] }, delay: 300 };
  }
  return { message: { role: "assistant", content: REPLY }, delay: 0 };
}

function streamed(message) {
  const words = message.content?.match(/\S+\s*/g) ?? [];
  const chunk = (delta) => `data: ${JSON.stringify({ ...head(), choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
  const finish_reason = message.tool_calls ? "tool_calls" : "stop";
  const events = [
    ...words.map((content) => chunk({ content })),
    ...(message.tool_calls ? [chunk({ tool_calls: message.tool_calls.map((c, index) => ({ index, ...c })) })] : []),
    `data: ${JSON.stringify({ ...head(), choices: [{ index: 0, delta: {}, finish_reason }], x_groq: { usage }, usage })}\n\n`,
    "data: [DONE]\n\n",
  ];
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async pull(controller) {
        const next = events.shift();
        if (next === undefined) return controller.close();
        await sleep(CHUNK_MS);
        controller.enqueue(encoder.encode(next));
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

async function chat(body) {
  const { message, delay } = reply(body);
  await sleep(delay);
  if (body.stream) return streamed(message);
  // Unstreamed, the whole reply takes as long to arrive as it would streamed.
  await sleep((message.content?.match(/\S+/g)?.length ?? 0) * (body.response_format ? 0 : CHUNK_MS));
  const finish_reason = message.tool_calls ? "tool_calls" : "stop";
  return Response.json({ ...head(), choices: [{ index: 0, message, finish_reason }], usage });
}

// Any vector will do: what matters is that a search finds jobs.
const vector = Array.from({ length: 1024 }, (_, i) => Math.sin(i + 1) / 20);

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "api.groq.com" || url.hostname === "api.cloudflare.com") return chat(JSON.parse(String(init.body)));
  if (url.hostname === "api.cohere.com") {
    const { texts } = JSON.parse(String(init.body));
    return Response.json({ embeddings: { float: texts.map(() => vector) } });
  }
  // A search checks its apply links. Twenty of these need not ask a job board.
  if (init?.method === "HEAD") return new Response(null, { status: 200 });
  return realFetch(input, init);
};
