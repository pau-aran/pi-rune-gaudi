import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import gaudiExtension from "../extensions/gaudi/index.ts";

export interface MockUI {
  hasUI: boolean;
  selectCalls: Array<{ title: string; options: string[] }>;
  confirmCalls: Array<{ title: string; message: string }>;
  selectResult: string | undefined | ((title: string, options: string[]) => string | undefined);
  confirmResult: boolean | ((title: string, message: string) => boolean);
}

export interface SentCustomMessage {
  customType: string;
  content: unknown;
  display: boolean;
  details: unknown;
  options?: unknown;
}

export interface TestHarness {
  tools: Map<string, ToolDefinition<any, any, any>>;
  handlers: Map<string, Array<(event: any, ctx: any) => any>>;
  sentMessages: SentCustomMessage[];
  ui: MockUI;
  createContext(): ExtensionToolContext;
  callTool(name: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<AgentToolResult<any>>;
  emit(eventName: string, event?: Record<string, unknown>): Promise<any>;
}

export function createExtensionHarness(): TestHarness {
  const tools = new Map<string, ToolDefinition<any, any, any>>();
  const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
  const sentMessages: SentCustomMessage[] = [];
  const ui: MockUI = {
    hasUI: true,
    selectCalls: [],
    confirmCalls: [],
    selectResult: "Apply",
    confirmResult: true,
  };

  const api = {
    registerTool(def: ToolDefinition<any, any, any>) {
      tools.set(def.name, def);
    },
    on(event: string, handler: (event: any, ctx: any) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    sendMessage(message: any, options?: any) {
      sentMessages.push({
        customType: message.customType,
        content: message.content,
        display: message.display,
        details: message.details,
        options,
      });
    },
  } as unknown as ExtensionAPI;

  gaudiExtension(api);

  const createContext = (): ExtensionToolContext =>
    ({
      hasUI: ui.hasUI,
      mode: ui.hasUI ? "tui" : "print",
      cwd: process.cwd(),
      ui: {
        async select(title: string, options: string[]) {
          ui.selectCalls.push({ title, options });
          return typeof ui.selectResult === "function" ? ui.selectResult(title, options) : ui.selectResult;
        },
        async confirm(title: string, message: string) {
          ui.confirmCalls.push({ title, message });
          return typeof ui.confirmResult === "function" ? ui.confirmResult(title, message) : ui.confirmResult;
        },
        notify() {},
      },
    }) as unknown as ExtensionToolContext;

  return {
    tools,
    handlers,
    sentMessages,
    ui,
    createContext,
    async callTool(name: string, params: Record<string, unknown> = {}, signal?: AbortSignal) {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Tool not registered: ${name}`);
      return tool.execute("call-1", params, signal, undefined, createContext());
    },
    async emit(eventName: string, event: Record<string, unknown> = {}) {
      const list = handlers.get(eventName) ?? [];
      let last: any;
      for (const fn of list) {
        last = await fn(event, createContext());
      }
      return last;
    },
  };
}
