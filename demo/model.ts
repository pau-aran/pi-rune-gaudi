// Scripted model for the demo: an OpenAI chat-completions endpoint that streams the next step of
// the scene the user's last prompt starts. A step is a reply text, tool calls, or both.
type Call = [name: string, args: unknown];
type Step = { text?: string; calls?: Call[] };

const AREAS = `| Estancia | Superficie útil |
| --- | ---: |
| Salón-comedor | 20,40 m² |
| Dormitorio 1 | 11,18 m² |
| Cocina | 10,00 m² |
| Dormitorio 2 | 8,80 m² |
| Pasillo | 7,30 m² |
| Baño | 6,08 m² |
| **Total** | **63,76 m²** |

Medido sobre las 6 polilíneas cerradas de la capa SUPERFICIES; coincide con los textos del plano.`;

const SCENES: Array<{ match: RegExp; steps: Step[] }> = [
  {
    match: /útil/i,
    steps: [
      { calls: [["gaudi_info", {}], ["gaudi_query", { layers: ["SUPERFICIES"], types: ["polyline"] }]] },
      {
        calls: [
          ["gaudi_aggregate", { groupBy: "layer", layers: ["SUPERFICIES"] }],
          ["gaudi_show", { handles: ["3A1", "3A2", "3A3", "3A4", "3A5", "3A6"] }],
          ["gaudi_snapshot", {}],
        ],
      },
      { text: `Superficies útiles de la vivienda 2ºB:\n\n${AREAS}` },
    ],
  },
  {
    match: /tabique/i,
    steps: [
      {
        calls: [
          ["gaudi_query", { layers: ["TABIQUES"], within: [5300, 4600, 5600, 8800] }],
          ["gaudi_query", { types: ["dimension"], layers: ["COTAS"] }],
        ],
      },
      {
        text: `El tabique salón | cocina es la polilínea \`1F4C\` (capa TABIQUES, 100 mm). Plan:

1. Desplazar \`1F4C\` −200 mm en X (de x=5400 a x=5200).
2. Estirar la cota \`2B07\`: 5100 → **4900**.
3. Estirar la cota \`2B08\`: 2500 → **2700**.`,
        calls: [
          [
            "gaudi_edit",
            {
              label: "Mover tabique salón/cocina",
              ops: [
                { op: "move", handles: ["1F4C"], delta: [-200, 0] },
                { op: "stretch", window: [5350, 9500, 5550, 10100], delta: [-200, 0] },
              ],
            },
          ],
        ],
      },
      { calls: [["gaudi_snapshot", { window: [3900, 4200, 7000, 10200] }]] },
      {
        text: `Hecho en AutoCAD: el tabique está ahora entre x=5200 y x=5300 y las cotas marcan **4900** y **2700**. La cadena total sigue sumando 10600.

Con el cambio, el salón-comedor pasa de 20,40 a **19,60 m²** y la cocina de 10,00 a **10,80 m²**. Los textos de superficie del plano todavía dicen los valores antiguos: ¿los actualizo?`,
      },
    ],
  },
];

type Message = { role: string; content?: unknown };

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
  return "";
}

// The scene of the last prompt that starts one; tool results' images also come as user messages.
function nextStep(messages: Message[]): Step {
  const sceneOf = (m: Message) => (m.role === "user" ? SCENES.find((s) => s.match.test(textOf(m.content))) : undefined);
  const last = messages.findLastIndex((m) => sceneOf(m) !== undefined);
  const done = messages.slice(last + 1).filter((m) => m.role === "assistant").length;
  return (last >= 0 && sceneOf(messages[last]!)!.steps[done]) || { text: "De acuerdo." };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const delay = Number(process.env.DEMO_MODEL_DELAY ?? 1);

function stream(step: Step): ReadableStream {
  const enc = new TextEncoder();
  const chunk = (delta: unknown, finish: string | null = null) =>
    enc.encode(`data: ${JSON.stringify({ id: "demo", object: "chat.completion.chunk", model: "demo", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  return new ReadableStream({
    async start(ctl) {
      await sleep(700 * delay);
      ctl.enqueue(chunk({ role: "assistant", content: "" }));
      // Word by word, as a model streams.
      for (const word of (step.text ?? "").match(/\S+\s*/g) ?? []) {
        ctl.enqueue(chunk({ content: word }));
        await sleep(28 * delay);
      }
      (step.calls ?? []).forEach(([name, args], index) =>
        ctl.enqueue(chunk({ tool_calls: [{ index, id: `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] })),
      );
      ctl.enqueue(chunk({}, step.calls ? "tool_calls" : "stop"));
      ctl.enqueue(enc.encode(`data: ${JSON.stringify({ id: "demo", object: "chat.completion.chunk", model: "demo", choices: [], usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } })}\n\n`));
      ctl.enqueue(enc.encode("data: [DONE]\n\n"));
      ctl.close();
    },
  });
}

const port = Number(process.env.DEMO_MODEL_PORT ?? 47703);
Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    if (!new URL(req.url).pathname.endsWith("/chat/completions")) return new Response("not found", { status: 404 });
    const body = (await req.json()) as { messages: Message[] };
    return new Response(stream(nextStep(body.messages)), { headers: { "content-type": "text/event-stream" } });
  },
});
console.log(`scripted model on http://127.0.0.1:${port}/v1`);
