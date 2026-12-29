import { formatterPage, markdownResponse } from '../../../formatter-markdown.ts';

export async function GET() {
  return markdownResponse(await formatterPage());
}
