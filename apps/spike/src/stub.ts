// Stands in for Groq, so a hundred turns cost none of the daily allowance. The
// replies are about the size of real ones, so parsing them costs about the same.
import { RERANK_BATCH_SIZE } from "@starthunt/core";

interface Body {
  model: string;
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
  response_format?: { type: string };
  stream?: boolean;
}

// Real replies carry hidden reasoning; low-effort re-rank writes about this much.
const REASONING = "Compare the candidate's shipped work with what each role asks for. ".repeat(30);

const WHY =
  "They are building internal tools for onboarding teams, and the candidate has already shipped onboarding flows with React and Postgres in a real internship, which is the closest overlap here.";

function scores(prompt: string) {
  const count = (prompt.match(/^\[\d+\] /gm) ?? []).length || RERANK_BATCH_SIZE;
  return {
    matches: Array.from({ length: count }, (_, i) => ({
      jobIndex: i + 1,
      score: 80 - i * 3,
      leadProof: "Software engineering internship",
      leadProofType: "experience",
      standoutProject: null,
      gaps: ["Kubernetes in production", "Two more years of experience"],
      rationale: WHY,
      hiringSignal: "verified",
    })),
  };
}

export function stubGroq(raw: string): Response {
  const body = JSON.parse(raw) as Body;
  const last = body.messages.at(-1);
  const said = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
  const canSearch = body.tools?.some((t) => t.function.name === "searchJobs");

  let message: Record<string, unknown>;
  if (body.response_format) {
    message = { role: "assistant", content: JSON.stringify(scores(said)), reasoning: REASONING };
  } else if (canSearch && /find me/i.test(said)) {
    message = {
      role: "assistant",
      content: null,
      reasoning: REASONING,
      tool_calls: [
        {
          id: "call_spike",
          type: "function",
          function: {
            name: "searchJobs",
            arguments: JSON.stringify({ roleFocus: "full-stack", locationPref: "local", teamSizeBucket: "any" }),
          },
        },
      ],
    };
  } else {
    message = { role: "assistant", content: "hey! good to see you. want me to run a search?", reasoning: REASONING };
  }

  const head = { id: "chatcmpl-spike", created: Math.floor(Date.now() / 1000), model: body.model };
  const finish_reason = message.tool_calls ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 3000, completion_tokens: 900, total_tokens: 3900 };
  if (body.stream) return streamed(head, message, finish_reason, usage);
  return Response.json({ ...head, choices: [{ index: 0, message, finish_reason }], usage });
}

// The same reply as server-sent events, a few characters at a time: the chat
// streams, and parsing many small chunks is part of what it costs.
function streamed(head: object, message: Record<string, unknown>, finish_reason: string, usage: object): Response {
  const chunk = (delta: object, more: object = {}) =>
    `data: ${JSON.stringify({ ...head, choices: [{ index: 0, delta, finish_reason: null }], ...more })}\n\n`;
  const pieces = (text: unknown) => (typeof text === "string" ? (text.match(/[\s\S]{1,4}/g) ?? []) : []);
  const calls = message.tool_calls as object[] | undefined;

  const events = [
    ...pieces(message.reasoning).map((reasoning) => chunk({ reasoning })),
    ...pieces(message.content).map((content) => chunk({ content })),
    ...(calls ? [chunk({ tool_calls: calls.map((call, index) => ({ index, ...call })) })] : []),
    `data: ${JSON.stringify({ ...head, choices: [{ index: 0, delta: {}, finish_reason }], x_groq: { usage } })}\n\n`,
    "data: [DONE]\n\n",
  ];
  return new Response(events.join(""), { headers: { "content-type": "text/event-stream" } });
}
