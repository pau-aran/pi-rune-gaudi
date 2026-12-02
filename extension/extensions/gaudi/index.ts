import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSessionState, registerPhase2Tools } from "./edit-tools.ts";
import { registerPhase0Tools, registerPhase1Tools, registerPhase3Tools } from "./tools.ts";

const TURN_MESSAGE_TYPE = "gaudi.turn";

export default function gaudiExtension(pi: ExtensionAPI): void {
  const state = createSessionState();

  pi.on("session_start", () => {
    state.currentTurnId = null;
    state.lastTurnId = null;
    state.allowEditsInSession = false;
  });

  pi.on("agent_start", () => {
    const turn = crypto.randomUUID();
    state.currentTurnId = turn;
    state.lastTurnId = turn;
    pi.sendMessage(
      { customType: TURN_MESSAGE_TYPE, content: [], display: false, details: { phase: "start", turn } },
      { triggerTurn: false },
    );
  });

  pi.on("agent_settled", () => {
    const turn = state.currentTurnId;
    if (!turn) return;
    state.currentTurnId = null;
    pi.sendMessage(
      { customType: TURN_MESSAGE_TYPE, content: [], display: false, details: { phase: "end", turn } },
      { triggerTurn: false },
    );
  });

  pi.on("context", (event) => {
    const filtered = event.messages.filter(
      (m) => !(m.role === "custom" && m.customType === TURN_MESSAGE_TYPE),
    );
    if (filtered.length !== event.messages.length) {
      return { messages: filtered };
    }
  });

  registerPhase0Tools(pi);
  registerPhase1Tools(pi, state);
  registerPhase2Tools(pi, state);
  registerPhase3Tools(pi);
}
