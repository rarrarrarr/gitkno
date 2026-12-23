// Local server: `npm run dev`, then open http://localhost:3000
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import api from "./api/index.ts";
import { pageHtml, pageScript } from "./bundle.ts";

const app = new Hono();
app.all("/api/*", (c) => api.fetch(c.req.raw));
// Built on each load, so a refresh shows the latest edit. A mistake is printed here and the server keeps going.
app.get("/", async (c) => c.html(await pageHtml()));
app.get("/page.js", async (c) => c.body(await pageScript(), 200, { "content-type": "text/javascript; charset=utf-8" }));
app.onError((e, c) => {
  console.error(e.message);
  return c.text("The page didn't build. See the terminal.", 500);
});

serve({ fetch: app.fetch, port: Number(process.env.PORT || 3000) }, ({ port }) => console.log(`http://localhost:${port}`));
