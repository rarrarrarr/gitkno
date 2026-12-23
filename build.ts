// `npm run page`: writes what Vercel serves into public/.
import { mkdir, writeFile } from "node:fs/promises";
import { pageHtml, pageScript } from "./bundle.ts";

await mkdir("public", { recursive: true });
await writeFile("public/index.html", await pageHtml());
await writeFile("public/page.js", await pageScript(true));
