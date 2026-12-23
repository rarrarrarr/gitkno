// What the page looks like. Each function draws one part from what quiz.ts knows, and Preact changes only what's different.
// The styles are in index.html, and the tests find things by id and data attribute.
import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Item, Round } from "../lib/api-types.ts";
import { isRight, type Quiz } from "./quiz.ts";

const LEVELS = ["Mixed", "Basics", "Everyday", "Deep"];
const STOPGAP = "Saved progress isn't available right now, so this round is only practice and won't be saved.";

// Text from questions.ts, where `backticks` mark code.
const Marked = ({ text = "" }: { text?: string }) => <>{text.split(/`([^`]+)`/).map((part, n) => (n % 2 ? <code>{part}</code> : part))}</>;

export function App({ quiz }: { quiz: Quiz }) {
  const { round, at } = quiz;
  const finished = !!round && at >= round.items.length;
  return (
    <>
      <header>
        <div class="in">
          <div id="top">
            <h1>Git knowledge quiz</h1>
            <button id="in" hidden={!!quiz.user || !quiz.ready} onClick={quiz.signIn}>Sign in</button>
          </div>
          <div id="lv" role="group" aria-label="Difficulty">
            {LEVELS.map((name, n) => (
              <button data-l={n} aria-pressed={round ? round.level === n : undefined} onClick={() => quiz.pickLevel(n)}>{name}</button>
            ))}
          </div>
          <Graph round={round} at={at} />
        </div>
      </header>
      <main class="in">
        <Question quiz={quiz} hidden={finished} />
        <section id="r" hidden={!finished}>{finished && <Results quiz={quiz} round={round} />}</section>
        <p id="s" role="status">{quiz.stopgap && STOPGAP}</p>
        <Leaderboard quiz={quiz} />
        <div id="me" class="row" hidden={!quiz.user}>
          <span id="who" class="fine">{quiz.user && "Signed in as " + quiz.user.name}</span>
          <button id="out" onClick={quiz.signOut}>Sign out</button>
          <button id="del" onClick={quiz.deleteAccount}>{quiz.sure ? "Tap again to delete everything" : "Delete my account"}</button>
        </div>
      </main>
      <p id="m" role="status">{quiz.message}</p>
    </>
  );
}

function Question({ quiz, hidden }: { quiz: Quiz; hidden: boolean }) {
  const { round, at, reveals } = quiz;
  const q: Item | undefined = round?.items[at];
  const done = !!q && q.picked !== null;
  const why = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  // After an answer, moves to the explanation and gets the next button ready for the keyboard.
  useLayoutEffect(() => {
    if (!reveals) return;
    const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    next.current!.focus({ preventScroll: true });
    why.current!.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
  }, [reveals]);

  const mark = (n: number) => (!done ? "" : n === q.right ? "y" : n === q.picked ? "x" : "");
  return (
    <section id="q" hidden={hidden}>
      <p id="n">
        <span id="c">{q && `Question ${at + 1} of ${round!.items.length}`}</span>
        <span id="t">{q && LEVELS[q.level]}</span>
      </p>
      <h2 id="p"><Marked text={q?.text} /></h2>
      <pre id="k" hidden={!q?.code}>{q?.code}</pre>
      {/* The key gives each question new buttons, so the one that was tapped doesn't stay focused. */}
      <div id="o" key={`${at} ${q?.text}`}>
        {q?.options.map((option, n) => (
          <button data-j={n} disabled={done} class={mark(n)} onClick={() => quiz.answer(n)}><Marked text={option} /></button>
        ))}
      </div>
      <div id="w" ref={why} aria-live="polite" hidden={!done}>
        <b id="v" style={{ color: done ? `var(${isRight(q) ? "--go" : "--no"})` : undefined }}>{done && (isRight(q) ? "Correct" : "Not quite")}</b>
        <p id="e">{done && <Marked text={q.why} />}</p>
        <button class="big" id="next" ref={next} onClick={quiz.next}>{done && (at === round!.items.length - 1 ? "See results" : "Next question")}</button>
      </div>
    </section>
  );
}

function Results({ quiz, round }: { quiz: Quiz; round: Round }) {
  const n = round.items.length;
  const missed = round.items.filter((q) => !isRight(q));
  const score = n - missed.length;
  const best = quiz.best[round.level];
  let note = "";
  if (round.retry) note = missed.length ? "A few are still loose. Go again?" : "All your misses are merged back in.";
  else if (score === n) note = "Clean history. Not a single stray branch.";
  if (best != null) note += ` Best ${LEVELS[round.level]} round: ${best} of 10.`;
  if (!quiz.user && quiz.ready) note += " Sign in to save your progress and join the leaderboard.";
  return (
    <>
      <h2>{`${score} of ${n} landed on main`}</h2>
      <p>{note}</p>
      <button class="big" id="new" onClick={quiz.newRound}>New round</button>
      {missed.length > 0 && (
        <>
          <button class="big alt" id="again" onClick={quiz.retry}>{`Retry the ${missed.length} you missed`}</button>
          <h3>What you missed</h3>
          <ul>
            {missed.map((q) => (
              <li>
                <Marked text={q.text} />{q.code && <> <code>{q.code}</code></>}
                <p class="a"><Marked text={q.options[q.right!]} /></p>
                <p><Marked text={q.why} /></p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Leaderboard({ quiz }: { quiz: Quiz }) {
  return (
    <section id="b">
      <div class="row">
        <h2>Leaderboard</h2>
        <div>
          <button class="tab" id="week" aria-pressed={quiz.span === "week"} onClick={() => quiz.showBoard("week")}>This week</button>{" "}
          <button class="tab" id="all" aria-pressed={quiz.span === "all"} onClick={() => quiz.showBoard("all")}>All time</button>
        </div>
      </div>
      <ol id="bl">
        {quiz.rows.map((r) => (
          <li key={r.rank} class={r.me ? "me" : ""}>
            <b>{r.rank}</b>
            {r.image?.startsWith("https://") ? <img src={r.image} alt="" loading="lazy" referrerpolicy="no-referrer" /> : <i />}
            <span>{r.me ? r.name + " (you)" : r.name}</span>
            <b>{r.points}</b>
          </li>
        ))}
      </ol>
      <p class="fine" id="bs">{quiz.boardNote}</p>
      <p class="fine">Each question you get right counts once: 1 point for basics, 2 for everyday, 3 for deep. Weeks start Monday, UTC. Retries don't score.</p>
    </section>
  );
}

// The commit graph: right answers stay on main, and wrong ones branch off.
function Graph({ round, at }: { round: Round | null; at: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(svg.current!.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, []);
  return <svg id="g" ref={svg} role="img" aria-label="Your answers as a commit graph">{round && width > 0 && <Commits round={round} at={at} width={width} />}</svg>;
}
function Commits({ round: { items }, at: i, width }: { round: Round; at: number; width: number }) {
  const MAIN = 42;
  const BRANCH = 90;
  const DARK = "#1d0a05";
  const n = items.length;
  const k = items.filter((q) => q.picked !== null).length; // answered so far
  const bad = k - items.filter(isRight).length;
  const x = (j: number) => 16 + ((width - 32) * (j + 1)) / n;
  const ok = (j: number) => isRight(items[j]);
  const head = x(Math.min(i, n - 1));
  const lines: ComponentChildren[] = [];
  const dots: ComponentChildren[] = [];
  const line = (d: string) => lines.push(<path fill="none" stroke={DARK} stroke-width="5" d={d} />);
  for (let j = 0; j < n; j++) {
    const here = x(j);
    const before = x(j - 1);
    const next = x(j + 1);
    if (j < k && !ok(j)) {
      const m = (before + here) / 2;
      const c = (here + next) / 2;
      line(j && !ok(j - 1) ? `M${before} ${BRANCH}H${here}` : `M${before} ${MAIN}C${m} ${MAIN} ${m} ${BRANCH} ${here} ${BRANCH}`);
      if (j + 1 < n && j + 1 <= i && (j + 1 >= k || ok(j + 1))) line(`M${here} ${BRANCH}C${c} ${BRANCH} ${c} ${MAIN} ${next} ${MAIN}`);
      dots.push(
        <Fragment key={j}>
          <circle cx={here} cy={BRANCH} r="9" fill={DARK} />
          <path d={`M${here - 3} ${BRANCH - 3}l6 6m0-6l-6 6`} stroke="#fff" stroke-width="2" />
        </Fragment>,
      );
    } else if (j < k) dots.push(<circle key={j} cx={here} cy={MAIN} r="9" fill="#fff" stroke={DARK} stroke-width="3" />);
    else if (j === i) dots.push(<circle key={j} cx={here} cy={MAIN} r="9" fill="#f4623f" stroke={DARK} stroke-width="3" />);
    else dots.push(<circle key={j} cx={here} cy={MAIN} r="4" fill={DARK} fill-opacity=".5" />);
  }
  // The last text is one string because browsers space SVG text differently when it comes in pieces.
  return (
    <>
      <path d={`M16 ${MAIN}H${width - 16}`} stroke={DARK} stroke-opacity=".35" stroke-width="2" stroke-dasharray="3 5" />
      <path d={`M16 ${MAIN}H${head}`} stroke="#fff" stroke-width="6" stroke-linecap="round" />
      {lines}
      {dots}
      <circle cx="16" cy={MAIN} r="6" fill="#fff" />
      <text x="8" y="20">main</text>
      {head > 80 && <text x={Math.min(head, width - 22)} y="20" text-anchor="middle">HEAD</text>}
      <text x="8" y="122">{`${k - bad} on main, ${bad} branched off`}</text>
    </>
  );
}
