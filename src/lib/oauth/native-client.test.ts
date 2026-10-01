import { describe, expect, it } from 'vitest';
import {
  assertOAuthDiscoverableClientId,
  oauthClientMetadataSchema,
} from '@atproto/oauth-types';
import { GET } from '@/app/oauth-client-metadata-ios.json/route';
import { NATIVE_CLIENT_METADATA_PATH, nativeRedirectScheme } from './config';
import { SCOPE } from './scopes';

function request(host: string): Request {
  return new Request(`https://${host}${NATIVE_CLIENT_METADATA_PATH}`, {
    headers: { host, 'x-forwarded-proto': 'https' },
  });
}

describe('nativeRedirectScheme', () => {
  it('reverses the hostname', () => {
    expect(nativeRedirectScheme('flushes.app')).toBe('app.flushes');
    expect(nativeRedirectScheme('testing.flushes.app')).toBe('app.flushes.testing');
  });

  it('lowercases, since a scheme is case-insensitive and a Host header can arrive in any case', () => {
    expect(nativeRedirectScheme('Flushes.App')).toBe('app.flushes');
  });
});

describe('the iOS client metadata document', () => {
  it('passes the atproto OAuth client metadata schema', async () => {
    const response = await GET(request('flushes.app'));
    expect(response.status).toBe(200);

    const body = await response.json();
    // The library's own schema, which validates every redirect URI, including
    // the RFC 8252 single-slash form a private-use scheme has to take.
    const metadata = oauthClientMetadataSchema.parse(body);
    expect(() => assertOAuthDiscoverableClientId(metadata.client_id!)).not.toThrow();

    expect(metadata.client_id).toBe('https://flushes.app/oauth-client-metadata-ios.json');
    expect(metadata.application_type).toBe('native');
    expect(metadata.token_endpoint_auth_method).toBe('none');
    expect(metadata.dpop_bound_access_tokens).toBe(true);
    expect(metadata.scope).toBe(SCOPE);
  });

  it('redirects to the client id hostname in reverse-domain order', async () => {
    // The atproto profile's rule, which the schema above cannot check because
    // it validates a redirect URI without knowing the client id.
    const body = await (await GET(request('testing.flushes.app'))).json();
    expect(body.redirect_uris).toEqual(['app.flushes.testing:/oauth/callback']);
    const scheme = (body.redirect_uris[0] as string).split(':')[0];
    expect(scheme.split('.').reverse().join('.')).toBe(new URL(body.client_id).hostname);
  });

  it('refuses a host that is not one of ours', async () => {
    const response = await GET(request('flushes.example'));
    expect(response.status).toBe(400);
  });
});
