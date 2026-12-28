import favicon from '../../../brand/favicon-32.svg?raw';

export function GET() {
  return new Response(favicon, { headers: { 'content-type': 'image/svg+xml' } });
}
