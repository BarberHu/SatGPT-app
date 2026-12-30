import { parse } from '@babel/parser';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const packageJson = JSON.parse(readFileSync(path.join(root, '../package.json'), 'utf8'));
// These modules use a detached anchor for file downloads, never a visible control.
const downloads = new Set(['aoi/AreaControls.jsx', 'utils/mapSnapshot.js', 'harness/echarts/ChartBlock.jsx']);
const control = /^(?:button|input|textarea|select|option|label|form|fieldset|dialog|details|summary|progress|meter|a|img|table|hr|menu|output|datalist)$/;
const previousUI = /^(?:@radix-ui\/|react-resizable-panels$|lucide-react(?:\/|$)|class-variance-authority$|clsx$|tailwind-merge$|tailwindcss(?:\/|$))|\/ui\/(?:button|dialog|resizable)(?:\.jsx?)?$/;
const retiredStyles = /(?:bootstrap(?:\.min)?\.css|@tailwind\b|tailwindcss|font-awesome|fontawesome|fonts\.googleapis\.com)/i;
const violations = [];
function checkImport(file, source) {
  if (previousUI.test(source)) {
    violations.push(`${file}: ${source}`);
  }
}
let files = 0;

function inspect(file) {
  const source = readFileSync(path.join(root, file), 'utf8');
  const record = type => violations.push(`${file}: ${type}`);
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXOpeningElement') {
      const tag = node.name.name;
      if (control.test(tag)) record(tag);
      else if (/^[a-z]/.test(tag) && node.attributes.some(attr =>
        attr.name?.name === 'onClick' ||
        (attr.name?.name === 'role' && /^(button|checkbox|radio|switch|slider|dialog|alertdialog|menu|menuitem|menuitemradio|combobox|listbox|option|tab|tablist|tabpanel|tooltip|progressbar)$/.test(attr.value?.value))
      )) record('custom interactive element');
    }
    if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      checkImport(file, node.source?.value);
    }
    if (node.type === 'CallExpression') {
      const name = node.callee.property?.name || node.callee.name;
      const tag = node.arguments[0]?.value;
      if (name === 'createElement' && control.test(tag) && !(tag === 'a' && downloads.has(file))) record(tag);
      if (node.callee.type === 'Import' || name === 'require') checkImport(file, tag);
    }
    if (node.type === 'AssignmentExpression' && node.left.property?.name === 'innerHTML') record('innerHTML');
    if (node.type === 'StringLiteral' && retiredStyles.test(node.value)) record('retired CSS');
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type) visit(child);
    }
  }
  visit(parse(source, { sourceType: 'module', plugins: ['jsx'] }).program);
  files++;
}

function scan(folder = '') {
  for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
    const file = path.posix.join(folder, entry.name);
    if (entry.isDirectory() && entry.name !== 'tests') scan(file);
    if (entry.isFile() && file.endsWith('.css') && retiredStyles.test(readFileSync(path.join(root, file), 'utf8'))) {
      violations.push(`${file}: retired CSS`);
    }
    if (entry.isFile() && /\.[cm]?jsx?$/.test(file) && !/\.test[.-]/.test(file)) inspect(file);
  }
}
scan();

if (retiredStyles.test(readFileSync(path.join(root, '../index.html'), 'utf8'))) violations.push('index.html: retired CSS');
for (const name of Object.keys({ ...packageJson.dependencies, ...packageJson.devDependencies })) {
  if (previousUI.test(name)) violations.push(`package.json: ${name}`);
}
if (violations.length) {
  console.error('Use Spectrum 2 for shared controls. Found:\n' + violations.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Spectrum UI check passed for ${files} files. No legacy controls or direct dependencies found.`);
}
