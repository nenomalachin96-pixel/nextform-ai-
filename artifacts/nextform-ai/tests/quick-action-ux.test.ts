import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { createSubmissionGate } from '../src/lib/quick-action-guard';

const gate = createSubmissionGate();
assert.equal(gate.begin(), true, 'first submit should start');
assert.equal(gate.begin(), false, 'a second submit while pending must be blocked');
gate.finish();
assert.equal(gate.begin(), true, 'a new submit should start after completion');
gate.finish();

const uiFiles = [
  '../src/components/quick-action-center.tsx',
  '../src/components/shell.tsx',
  '../src/pages/dashboard.tsx',
  '../src/components/document-archive.tsx',
];
const translations: Array<[string, string]> = [];

for (const relativePath of uiFiles) {
  const path = fileURLToPath(new URL(relativePath, import.meta.url));
  const sourceText = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === 't' && node.arguments.length === 2) {
      const [italian, spanish] = node.arguments;
      const textOf = (argument: ts.Expression): string | null => {
        if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) return argument.text;
        if (ts.isTemplateExpression(argument)) {
          return argument.head.text + argument.templateSpans.map((span) => `${span.literal.text}{value}`).join('');
        }
        return null;
      };
      const it = textOf(italian);
      const es = textOf(spanish);
      if (it !== null || es !== null) {
        assert.ok(it?.trim(), `Italian copy missing for t() in ${relativePath}: ${node.getText(source)}`);
        assert.ok(es?.trim(), `Spanish copy missing for t() in ${relativePath}: ${node.getText(source)}`);
        translations.push([it, es]);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  if (relativePath.includes('quick-action-center')) {
    assert.ok(sourceText.includes('quick-tab-${id}'), 'quick action buttons should keep stable test hooks');
    assert.ok(sourceText.includes('grid-cols-2') && sourceText.includes('sm:grid-cols-5'), 'quick action tabs should wrap on narrow screens');
  } else if (relativePath.includes('shell')) {
    assert.ok(sourceText.includes('data-testid="global-quick-create"'));
  } else if (relativePath.includes('dashboard')) {
    assert.ok(sourceText.includes('dashboard-action-${id}'));
  } else {
    assert.ok(sourceText.includes('data-testid="input-document-file"'));
  }
}

const expectedPairs = [
  ['Nuovo lead', 'Nuevo lead'],
  ['Nuova opportunità', 'Nueva oportunidad'],
  ['Nuova attività', 'Nueva actividad'],
  ['Carica documento', 'Subir documento'],
  ['Formato file non supportato. Scegli PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV.', 'Formato de archivo no compatible. Elige PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV.'],
  ['Il contenuto del file non corrisponde al formato dichiarato.', 'El contenido del archivo no coincide con el formato indicado.'],
  ['Il file non può superare 20 MB.', 'El archivo no puede superar los 20 MB.'],
  ['Nuovo prompt', 'Nuevo prompt'],
  ['Apri esistente', 'Abrir existente'],
  ['Riprova', 'Reintentar'],
  ['Salvataggio…', 'Guardando…'],
  ['Non è stato possibile creare il prompt.', 'No se pudo crear el prompt.'],
];
for (const pair of expectedPairs) {
  assert.ok(translations.some(([it, es]) => it === pair[0] && es === pair[1]), `missing bilingual copy: ${pair.join(' / ')}`);
}

const quickActionSource = readFileSync(
  fileURLToPath(new URL('../src/components/quick-action-center.tsx', import.meta.url)),
  'utf8',
);
assert.match(quickActionSource, /role="alert"/, 'validation and submission errors should be announced');
assert.match(quickActionSource, /disabled=\{pending/, 'save actions should disable while a request is pending');
assert.match(quickActionSource, /if \(pending\) return;/, 'quick actions cannot switch while a request or upload is pending');
assert.match(quickActionSource, /autoFocus/, 'each quick form should focus its first field');
assert.match(quickActionSource, /max-h-\[92dvh\] overflow-y-auto/, 'the dialog should scroll within a mobile viewport');
assert.doesNotMatch(quickActionSource, /\bDUPLICATE\b/, 'technical duplicate codes must not be rendered in UI copy');

console.log(`PASS: double-submit gate and ${translations.length} Italian/Spanish UI translation pairs`);
