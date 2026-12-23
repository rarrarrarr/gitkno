// Requests to the API. Each one knows what to send and what comes back.
import type { BoardRow, Item, Round, State } from "../lib/api-types.ts";
import type { AnswerBody, RoundBody } from "../lib/requests.ts";

export type Span = "week" | "all";

// status is 0 if no proper reply came back.
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
// The server gives up on the database after about 10 seconds, so its own error normally gets here first.
async function call<T>(path: string, method = "GET", body?: unknown, wait = 15_000): Promise<T> {
  const signal = AbortSignal.timeout(wait);
  let res: Response | undefined;
  let data;
  try {
    res = await fetch("/api/" + path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    data = await res.json();
  } catch {
    if (signal.aborted) throw new ApiError("The server is taking too long", 504);
    if (!res || res.ok) throw new ApiError("Can't reach the server", 0);
  }
  if (!res.ok) throw new ApiError(data?.error || "Something went wrong", res.status);
  return data;
}

export const getState = (wait?: number) => call<State>("state", "GET", undefined, wait);
export const getPractice = (level: number) => call<Round>("practice?level=" + level);
export const getBoard = (span: Span) => call<BoardRow[]>("board?span=" + span);
export const startRound = (body: RoundBody) => call<Round>("round", "POST", body);
export const sendAnswer = (body: AnswerBody) => call<Item>("answer", "POST", body);

// Better Auth answers these.
export const signIn = (callbackURL: string, errorCallbackURL: string) =>
  call<{ url: string }>("auth/sign-in/social", "POST", { provider: "github", callbackURL, errorCallbackURL });
export const signOut = () => call("auth/sign-out", "POST", {});
export const deleteAccount = () => call("auth/delete-user", "POST", {});
