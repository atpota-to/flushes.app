import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError, fetchJson } from './fetch-json';

/**
 * Which of the two error fields reaches a person.
 *
 * An XRPC failure carries both, and they are different kinds of thing: `error`
 * is a machine code, `message` is the sentence written for a reader. Preferring
 * the code is how the literal string "InvalidRequest" ended up rendered under a
 * profile header. This app's own routes carry no `message` and put their
 * sentence in `error`, so both orders have to work.
 */

function respond(status: number, body: unknown, ok = false) {
  vi.stubGlobal('fetch', async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
  return ok;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchJson error messages', () => {
  it('prefers the human sentence over the machine code', async () => {
    respond(400, { error: 'InvalidRequest', message: 'Unable to resolve handle' });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow('Unable to resolve handle');
  });

  it('falls back to `error` when there is no `message`', async () => {
    // The shape this app's own route handlers return.
    respond(400, { error: 'Expected a DID' });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow('Expected a DID');
  });

  it('falls back to the status when the body carries neither', async () => {
    respond(503, { nothing: 'useful' });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow(
      'Request failed with status 503',
    );
  });

  it('falls back to the status when the body is not JSON', async () => {
    respond(502, '<html>gateway</html>');
    await expect(fetchJson('https://example.test/x')).rejects.toThrow(
      'Request failed with status 502',
    );
  });

  it('refuses a supplied message long enough to be a page of text', async () => {
    respond(500, { message: 'x'.repeat(201) });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow(
      'Request failed with status 500',
    );
  });

  it('keeps a message right at the limit', async () => {
    const exact = 'y'.repeat(200);
    respond(500, { message: exact });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow(exact);
  });

  it('carries the status on the thrown error, for callers that branch on it', async () => {
    respond(404, { message: 'gone' });
    await expect(fetchJson('https://example.test/x')).rejects.toBeInstanceOf(HttpError);
    respond(404, { message: 'gone' });
    await fetchJson('https://example.test/x').catch((err) => {
      expect((err as HttpError).status).toBe(404);
    });
  });

  it('ignores a non-string message', async () => {
    respond(400, { message: { nested: true }, error: 'FallbackCode' });
    await expect(fetchJson('https://example.test/x')).rejects.toThrow('FallbackCode');
  });
});
