// A fetch stub for tests: it answers every call and keeps what the SDK sent.
import { vi } from "vitest";

/** One call the SDK made, as the fetch stub saw it. */
export interface RecordedCall {
  /** Upper case, like GET. */
  method: string;
  /** The path of the URL as sent (still encoded), with no query. */
  path: string;
  query: Record<string, string>;
  /** Header names are lower case. */
  headers: Record<string, string>;
  /** The JSON body as sent, or undefined when the call had none. */
  body: unknown;
}

/** What the stub answers to one call. */
export type Answer = (call: RecordedCall) => Response;

export const jsonAnswer = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/**
 * Replace `fetch` and return the list that fills with every call made. With
 * no `answer`, each call gets 200 and an empty object. Undo it with
 * `vi.restoreAllMocks()`.
 */
export const recordFetch = (answer: Answer = () => jsonAnswer(200, {})): RecordedCall[] => {
  const calls: RecordedCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const call: RecordedCall = {
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return answer(call);
  });
  return calls;
};
