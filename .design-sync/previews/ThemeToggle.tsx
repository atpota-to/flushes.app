import { ThemeToggle } from 'im-flushing';

/**
 * The light/dark control. It takes no props — the theme lives in
 * ThemeProvider's context and the toggle both reads and writes it there, so
 * this is the whole component. It shows the theme it is currently in, which
 * is the one the preview stamps: light.
 */
export const Default = () => <ThemeToggle />;
