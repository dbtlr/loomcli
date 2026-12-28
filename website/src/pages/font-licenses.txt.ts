import jetBrainsMono from '@fontsource-variable/jetbrains-mono/LICENSE?raw';
import onest from '@fontsource-variable/onest/LICENSE?raw';

/** The Open Font License requires its text to travel with the font files the build ships. */
export function GET() {
  return new Response(`Onest\n\n${onest}\n\nJetBrains Mono\n\n${jetBrainsMono}`, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
