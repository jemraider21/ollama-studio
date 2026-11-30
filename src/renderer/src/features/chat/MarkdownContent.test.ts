import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MarkdownContent } from './MarkdownContent';

it('renders inline and display math while preserving literal formulas in code', () => {
  const markup = renderToStaticMarkup(createElement(MarkdownContent, {
    content: 'Inline $x^2$.\n\n$$\n\\frac{1}{2}\n$$\n\n```text\n$x^2$\n```'
  }));

  expect(markup.match(/<math\b/g)).toHaveLength(2);
  expect(markup).toContain('katex-display');
  expect(markup).toContain('<code>$x^2$</code>');
});
