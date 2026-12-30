import fs from 'node:fs';
import postcss from 'postcss';

test('Agent layout rules stay scoped to the Harness app', () => {
  const source = fs.readFileSync('src/harness/app.css', 'utf8');
  const unscoped = [];
  postcss.parse(source).walkRules(rule => {
    if (rule.parent.type === 'atrule' && rule.parent.name.includes('keyframes')) return;
    unscoped.push(...rule.selectors.filter(selector => !selector.trim().startsWith('.harness-app')));
  });
  expect(unscoped).toEqual([]);
  expect(source).not.toMatch(/@tailwind|--tw-/);
});
