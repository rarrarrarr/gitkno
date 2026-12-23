// Local server: `npm run dev`, then open http://localhost:3000
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { build } from "esbuild";
import { Hono } from "hono";
import api from "./api/index.ts";

const app = new Hono();
app.all("/api/*", (c) => api.fetch(c.req.raw));
// Built on each load, so a refresh shows the latest edit. A mistake is printed here and the server keeps going.
app.get("/page.js", async (c) => {
  const page = await build({ entryPoints: ["web/page.ts"], bundle: true, format: "esm", write: false }).catch(() => null);
  return c.body(page?.outputFiles[0].text ?? "", page ? 200 : 500, { "content-type": "text/javascript; charset=utf-8" });
});
app.use(serveStatic({ root: "public" }));

serve({ fetch: app.fetch, port: Number(process.env.PORT || 3000) }, ({ port }) => console.log(`http://localhost:${port}`));
