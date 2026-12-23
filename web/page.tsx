// The page's script: draws the quiz, and listens for what happens outside its buttons. bundle.ts turns it into page.js.
import { hydrate, render } from "preact";
import { Quiz } from "./quiz.ts";
import { App } from "./view.tsx";

const root = document.getElementById("app")!;
const quiz = new Quiz();
hydrate(<App quiz={quiz} />, root); // takes over the HTML that prerender.tsx made
quiz.changed = () => render(<App quiz={quiz} />, root);

// In the capture phase, so that it comes before what the button itself does.
document.addEventListener("click", (e) => {
  const button = (e.target as Element).closest("button");
  if (button) quiz.tapped(button.id);
}, true);
addEventListener("keydown", (e) => {
  if (/^[1-4]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) quiz.answer(+e.key - 1);
});
document.addEventListener("visibilitychange", quiz.checkIn);
addEventListener("online", quiz.checkIn);

const failed = new URLSearchParams(location.search).has("error");
if (failed) history.replaceState(null, "", "/");
quiz.start().then(() => {
  if (failed && quiz.round) quiz.say("GitHub sign-in didn't finish. Try again.");
});
