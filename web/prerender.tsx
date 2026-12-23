// The page before anything has loaded, as HTML. bundle.ts puts it in index.html, so it's there before the script runs.
import { renderToString } from "preact-render-to-string";
import { Quiz } from "./quiz.ts";
import { App } from "./view.tsx";

export const html = renderToString(<App quiz={new Quiz()} />);
