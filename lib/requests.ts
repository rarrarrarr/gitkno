// What the page sends to the API. The API checks requests against these, and the page uses only the types, so sending
// something the API would refuse is a type error and none of this ends up in the page's script.
import { z } from "zod";

const level = z.int().min(0).max(3);
export const practiceQuery = z.object({ level: z.coerce.number().pipe(level).default(0) });
export const roundBody = z.object({ level, retry: z.boolean().default(false) });
export const answerBody = z.object({ round: z.uuid(), n: z.int().min(0).max(99), pick: z.int().min(0).max(3) });

export type RoundBody = z.input<typeof roundBody>;
export type AnswerBody = z.input<typeof answerBody>;
