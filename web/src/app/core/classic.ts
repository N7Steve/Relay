/** Port of the classic Relay interface, served by the same server. */
export const CLASSIC_PORT = '3002';

type Place = Pick<Location, 'protocol' | 'hostname' | 'port'>;

/**
 * Link to a page of classic Relay. Both interfaces share the session cookie,
 * so the user stays signed in. In development (ng serve on :4200) the local Docker app runs on :3002.
 */
export function classicUrl(path = '/', place: Place = window.location): string {
  return `${place.protocol}//${place.hostname}:${CLASSIC_PORT}${path}`;
}
