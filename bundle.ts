// Turns web/ into the two files that browsers get. build.ts, dev.ts and the page's tests all use this.
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const bundle = async (file: string, minify = false) => {
  const { outputFiles } = await build({ entryPoints: [file], bundle: true, minify, format: "esm", write: false });
  return outputFiles[0].text;
};
export const pageScript = (minify = false) => bundle("web/page.tsx", minify);

export async function pageHtml(): Promise<string> {
  const prerender = await bundle("web/prerender.tsx");
  const { html } = (await import("data:text/javascript," + encodeURIComponent(prerender))) as { html: string };
  return (await readFile("web/index.html", "utf8")).replace("<!--app-->", () => html);
}
