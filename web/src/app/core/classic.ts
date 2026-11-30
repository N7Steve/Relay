/** Port of the classic Relay interface, served by the same server. */
export const CLASSIC_PORT = '3002';

type Place = Pick<Location, 'protocol' | 'hostname' | 'port'>;

/**
 * Link to a page of classic Relay. Both interfaces share the session cookie,
 * so the user stays signed in. In development (ng serve) Rails runs on :3000.
 */
export function classicUrl(path = '/', place: Place = window.location): string {
  const port = place.port === '4200' ? '3000' : CLASSIC_PORT;
  return `${place.protocol}//${place.hostname}:${port}${path}`;
}
