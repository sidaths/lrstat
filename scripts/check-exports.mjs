import path from 'node:path';
import ts from 'typescript';

// noUnusedLocals exempts exports. Use the editor's Find All References on
// named declarations, including uses in the declaring module and in tests.
// Vite serves /src imports to the Playwright scripts from the project root.
function failConfig(error) {
  throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
}

const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {
  allowJs: true, paths: { '/src/*': ['./src/*'] },
}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: failConfig });
if (config.errors.length) failConfig(config.errors[0]);
const scripts = ts.sys.readDirectory(path.resolve('scripts'), ['.mjs']);
const service = ts.createLanguageService({
  ...ts.sys,
  useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  getCompilationSettings: () => config.options,
  getScriptFileNames: () => [...config.fileNames, ...scripts],
  getScriptVersion: () => '1',
  getDefaultLibFileName: ts.getDefaultLibFilePath,
  getScriptSnapshot(name) {
    const text = ts.sys.readFile(name);
    return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
  },
});

const program = service.getProgram();
const checker = program.getTypeChecker();
let checked = 0;
for (const fileName of config.fileNames) {
  const file = program.getSourceFile(fileName);
  if (file.isDeclarationFile || !ts.isExternalModule(file)) continue;
  for (const symbol of checker.getExportsOfModule(checker.getSymbolAtLocation(file))) {
    // Check the declaration once, even when other modules re-export it.
    const declaration = symbol.declarations?.find(d => d.getSourceFile() === file);
    if (!declaration?.name || ts.isExportSpecifier(declaration)) continue;
    const pos = declaration.name.getStart();
    const refs = service.getReferencesAtPosition(fileName, pos);
    checked++;
    if (refs?.some(r => r.fileName !== fileName || r.textSpan.start !== pos)) continue;
    const { line } = file.getLineAndCharacterOfPosition(pos);
    console.error(`${path.relative('.', fileName)}:${line + 1} Unused export ${symbol.name}`);
    process.exitCode = 1;
  }
}
console.log(`Checked ${checked} exported declarations.`);
