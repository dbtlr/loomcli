import { formatterAnswer, markdownResponse } from '../../../../formatter-markdown.ts';

export async function GET() {
  return markdownResponse(await formatterAnswer());
}
