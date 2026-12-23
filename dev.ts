// Local server: `npm run dev`, then open http://localhost:3000
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import api from "./api/index.ts";

const port = process.env.PORT || 3000;
createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${port}`);
  if (!url.pathname.startsWith("/api")) {
    if (url.pathname === "/page.js") {
      // Built on each load, so a refresh shows the latest edit. A mistake is printed here and the server keeps going.
      const page = await build({ entryPoints: ["web/page.ts"], bundle: true, format: "esm", write: false }).catch(() => null);
      return res.writeHead(page ? 200 : 500, { "content-type": "text/javascript; charset=utf-8" }).end(page?.outputFiles[0].text);
    }
    if (url.pathname !== "/") return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(await readFile(new URL("./public/index.html", import.meta.url)));
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const r = await api.fetch(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined }));
  r.headers.forEach((v, k) => k !== "set-cookie" && res.setHeader(k, v));
  if (r.headers.getSetCookie().length) res.setHeader("set-cookie", r.headers.getSetCookie());
  res.writeHead(r.status).end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`http://localhost:${port}`));
