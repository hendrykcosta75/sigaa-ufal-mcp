#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Sigaa, configFromEnv } from "./sigaa.js";
import { createServer } from "./server.js";

try {
  const sigaa = new Sigaa(configFromEnv());
  await createServer(sigaa).connect(new StdioServerTransport());
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
