/**
 * Theme constants, deliberately in a module with NO 'use client' directive.
 *
 * layout.tsx is a Server Component and inlines these into the blocking script
 * that applies the theme before first paint. When a Server Component imports a
 * plain value from a 'use client' module — which is where these used to live —
 * it does not get the value: it gets a client reference proxy standing in for
 * it. Interpolated into the script that came out as
 *
 *   localStorage.getItem({})
 *   setAttribute('data-theme', '[object Object]')
 *
 * so the stored preference was never read and the attribute was always
 * garbage. It went unnoticed for as long as it did because the old default was
 * "system": with no valid attribute the prefers-color-scheme arm supplied a
 * palette anyway, and only removing that arm made the failure visible.
 *
 * Keeping them here means both sides import the same real strings.
 */

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'theme';

export const DEFAULT_THEME: Theme = 'light';
