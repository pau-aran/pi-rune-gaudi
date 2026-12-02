import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerPhase0Tools, registerPhase1Tools } from "./tools.ts";

export default function gaudiExtension(pi: ExtensionAPI): void {
  registerPhase0Tools(pi);
  registerPhase1Tools(pi);
}
