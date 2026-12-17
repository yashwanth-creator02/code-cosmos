// Minimal `vscode` stand-in for unit tests that import extension modules
// which reference the vscode API at module scope. Pure functions under test
// must not call into these.

export const workspace = {
  workspaceFolders: [],
  fs: {},
};

export const Uri = {
  file: (fsPath: string) => ({ fsPath, scheme: 'file' }),
};

export const extensions = {
  getExtension: () => undefined,
};

export const window = {
  showInformationMessage: () => undefined,
};

export enum ExtensionMode {
  Production = 1,
  Development = 2,
  Test = 3,
}
