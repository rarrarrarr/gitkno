// What the API sends to the page. Both sides use these, so a change to one that breaks the other is a type error.
export type Item = {
  level: number;
  text: string;
  code: string;
  options: string[];
  picked: number | null;
  right?: number; // right and why are left out until the answer is allowed to be known
  why?: string;
};
export type Round = { id: string | null; level: number; retry: boolean; items: Item[] };
export type State = {
  ready: boolean; // people can sign in
  board: boolean; // there's a leaderboard
  user: { name: string; image?: string | null } | null;
  round: Round | null;
  best: Record<string, number>; // best score by level
};
export type BoardRow = { rank: number; points: number; name: string; image: string | null; me: boolean };
