/** Port of the deprecated classic Relay interface, served by the same server. */
export const CLASSIC_PORT = '3003';

type Place = Pick<Location, 'protocol' | 'hostname' | 'port'>;

/**
 * Link to a page of classic Relay, kept only for what Relay web does not cover
 * yet (SSO, passkeys and a few settings). Both interfaces share the session
 * cookie, so the user stays signed in. In development (ng serve on :4200) the
 * local Docker app publishes classic Relay on :3003 too.
 */
export function classicUrl(path = '/', place: Place = window.location): string {
  return `${place.protocol}//${place.hostname}:${CLASSIC_PORT}${path}`;
}
