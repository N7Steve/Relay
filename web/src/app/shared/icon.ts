/**
 * `<relay-icon name="…">`: any Lucide icon by name (categories store theirs). The implementation
 * lives in icon-library.ts: bundled interface icons render at once and any other Lucide name
 * comes from the lazily loaded library.
 */
export { LibIcon as Icon } from './icon-library';

export type IconName = string;
