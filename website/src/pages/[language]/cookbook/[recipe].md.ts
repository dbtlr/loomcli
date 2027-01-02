import type { InferGetStaticPropsType } from 'astro';

import { recipe, recipeMarkdown } from '../../../cookbook/recipes.ts';
import { recipePaths } from '../../../cookbook/tasks.ts';
import { markdownResponse } from '../../../formatter-markdown.ts';

export const getStaticPaths = recipePaths;

export function GET({ props }: { props: InferGetStaticPropsType<typeof getStaticPaths> }) {
  return markdownResponse(recipeMarkdown(recipe(props.language, props.task)));
}
