import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { buildAcquisitionLandingPrompt } from "../src/lib/acquisition-prompt";

const pagePath = new URL("../src/pages/acquisition-strategy.tsx", import.meta.url);
const simulatorPath = new URL("../src/components/acquisition-simulator-panel.tsx", import.meta.url);
const recordsPath = new URL("../src/lib/records.ts", import.meta.url);
const pageText = readFileSync(pagePath, "utf8");
const simulatorText = readFileSync(simulatorPath, "utf8");
const recordsText = readFileSync(recordsPath, "utf8");
const pageSource = ts.createSourceFile(String(pagePath), pageText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const simulatorSource = ts.createSourceFile(String(simulatorPath), simulatorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const recordsSource = ts.createSourceFile(String(recordsPath), recordsText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const untranslatedTerms = /\b(?:AI|B2B|CRM|landing page|follow[- ]?up|upsell|cross[- ]sell|deliverables?|setup|workbench|prompt lab|brief|CTA|FAQ|leads?)\b/i;

function assertLocalizedCopy(text: string, where: string) {
  assert.ok(text.trim(), `${where}: translation cannot be empty`);
  assert.doesNotMatch(text, untranslatedTerms, `${where}: replace untranslated user-facing term "${text}"`);
}

function findVariable(source: ts.SourceFile, name: string): ts.Expression {
  let initializer: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      initializer = node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(initializer, `Missing translation catalog ${name}`);
  return initializer;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isParenthesizedExpression(current)
    || ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function stringValue(node: ts.Expression | undefined): string {
  assert.ok(node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)), "Expected a fixed translation string");
  return node.text;
}

function objectProperty(node: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const property = node.properties.find((item) =>
    ts.isPropertyAssignment(item)
    && ((ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name),
  );
  return property && ts.isPropertyAssignment(property) ? property.initializer : undefined;
}

function assertTranslatedPairs(source: ts.SourceFile, name: string) {
  const visibleStrings: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") {
      assert.equal(node.arguments.length, 2, `${name}: every t() call must supply Italian and Spanish`);
      for (const argument of node.arguments) {
        if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) {
          assert.ok(argument.text.trim(), `${name}: translation strings cannot be empty`);
          visibleStrings.push(argument.text);
        }
      }
    }
    if (ts.isJsxText(node)) {
      const text = node.text.trim();
      if (/[A-Za-zÀ-ÿ]/.test(text)) {
        assert.ok(["Italiano", "Español"].includes(text), `${name}: visible JSX text must use the translation system: ${text}`);
      }
    }
    if (ts.isJsxAttribute(node) && ["placeholder", "aria-label", "title", "alt"].includes(node.name.getText(source))) {
      if (node.initializer && ts.isStringLiteral(node.initializer)) {
        assert.ok(["Italiano", "Español"].includes(node.initializer.text), `${name}: user-facing attributes must use the translation system`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  for (const text of visibleStrings) assertLocalizedCopy(text, name);
}

assertTranslatedPairs(pageSource, "Acquisition strategy");
assertTranslatedPairs(simulatorSource, "Acquisition simulator");

const steps = unwrap(findVariable(pageSource, "STEPS"));
assert.ok(ts.isArrayLiteralExpression(steps));
for (const step of steps.elements) {
  assert.ok(ts.isArrayLiteralExpression(step) && step.elements.length === 2, "Every wizard step needs both languages");
  assertLocalizedCopy(stringValue(step.elements[0]), "Wizard step (Italian)");
  assertLocalizedCopy(stringValue(step.elements[1]), "Wizard step (Spanish)");
}

const problems = unwrap(findVariable(pageSource, "PROBLEMS"));
assert.ok(ts.isArrayLiteralExpression(problems));
assert.ok(problems.elements.length > 0);
for (const problem of problems.elements) {
  assert.ok(ts.isObjectLiteralExpression(problem));
  for (const key of ["it", "es", "hint", "hintEs"]) {
    assertLocalizedCopy(stringValue(objectProperty(problem, key)), `Problem category requires ${key}`);
  }
}

const controls = unwrap(findVariable(simulatorSource, "controls"));
assert.ok(ts.isArrayLiteralExpression(controls));
for (const control of controls.elements) {
  assert.ok(ts.isObjectLiteralExpression(control));
  const labels = objectProperty(control, "label");
  assert.ok(labels && ts.isArrayLiteralExpression(labels) && labels.elements.length === 2, "Every simulator control needs both labels");
  assertLocalizedCopy(stringValue(labels.elements[0]), "Simulator control (Italian)");
  assertLocalizedCopy(stringValue(labels.elements[1]), "Simulator control (Spanish)");
}
for (const scenarioLabel of ["Prudente", "Conservador", "Base", "Favorevole", "Favorable"]) {
  assert.ok(simulatorText.includes(`'${scenarioLabel}'`), `Missing scenario translation ${scenarioLabel}`);
  assertLocalizedCopy(scenarioLabel, "Economic scenario");
}

const requiredErrorTranslations = new Set([
  "AI_OUTPUT_SCHEMA_INVALID",
  "AI_OUTPUT_LANGUAGE_INVALID",
  "AI_PROVIDER_ERROR",
  "AI_TIMEOUT",
  "AI_INPUT_LIMIT",
  "PROJECT_REQUIRED",
  "PROMPT_REQUIRED",
  "STRATEGY_FINALIZATION_REQUIRED",
  "AUDIENCE_SOURCE_REQUIRED",
]);
const foundErrorTranslations = new Set<string>();
const visitErrorMessages = (node: ts.Node) => {
  if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && requiredErrorTranslations.has(node.name.text)) {
    assert.ok(ts.isArrayLiteralExpression(node.initializer), `${node.name.text} requires an Italian/Spanish message pair`);
    assert.equal(node.initializer.elements.length, 2, `${node.name.text} requires both languages`);
    assertLocalizedCopy(stringValue(node.initializer.elements[0]), `${node.name.text} (Italian)`);
    assertLocalizedCopy(stringValue(node.initializer.elements[1]), `${node.name.text} (Spanish)`);
    foundErrorTranslations.add(node.name.text);
  }
  ts.forEachChild(node, visitErrorMessages);
};
visitErrorMessages(recordsSource);
assert.deepEqual([...foundErrorTranslations].sort(), [...requiredErrorTranslations].sort(), "All acquisition and AI errors need both translations");

const offerInput = {
  title: "Percorso di acquisizione",
  solution: "Organizzazione delle richieste commerciali",
  expectedResult: "Riduzione ipotetica dei tempi di risposta",
  deliverables: ["Analisi del flusso", "Configurazione iniziale"],
};
const italianPrompt = buildAcquisitionLandingPrompt({
  agencyName: "NEXTFORM AI",
  language: "it",
  mode: "service",
  niche: "Studi dentistici indipendenti",
  problems: ["Promemoria commerciali manuali"],
  customProblem: "I contatti non ricevono risposta entro un giorno",
  offer: offerInput,
});
const spanishPrompt = buildAcquisitionLandingPrompt({
  agencyName: "NEXTFORM AI",
  language: "es",
  mode: "lead_capture",
  niche: "Clínicas dentales independientes",
  problems: ["Seguimientos comerciales manuales"],
  customProblem: "Los contactos esperan más de un día",
  offer: offerInput,
});
assert.match(italianPrompt, /Guida per creare una pagina di acquisizione/);
assert.match(italianPrompt, /Studi dentistici indipendenti/);
assert.match(italianPrompt, /I contatti non ricevono risposta entro un giorno/);
assert.match(spanishPrompt, /Guía para crear una página de captación/);
assert.match(spanishPrompt, /Clínicas dentales independientes/);
assert.match(spanishPrompt, /Los contactos esperan más de un día/);
for (const generated of [italianPrompt, spanishPrompt]) {
  assert.doesNotMatch(generated, /\b(?:landing page|brief|CTA|FAQ|deliverables?|setup)\b/i);
  assert.match(generated, /NEXTFORM AI/);
}

process.stdout.write("PASS: wizard, problem categories, simulator, error states and generated page instructions have complete Italian/Spanish coverage\n");
