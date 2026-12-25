/**
 * A stand-in for the vscode module, so code that imports it can be unit tested
 * without launching VS Code. Shared, because Node caches the modules that got it.
 */

const Module = require('module');

export class Position { constructor(public line: number, public character: number) {} }
export class Location { constructor(public uri: { fsPath: string }, public range: Position) {} }
class MarkdownString {
    value = '';
    isTrusted = false;
    appendMarkdown(text: string) { this.value += text; return this; }
}
class Hover { constructor(public contents: MarkdownString) {} }

/** Warnings shown since the test last emptied this. */
export const warnings: string[] = [];

const stub = {
    Position, Location, MarkdownString, Hover,
    Uri: { file: (fsPath: string) => ({ fsPath }), parse: (text: string) => text },
    window: {
        createOutputChannel: () => ({ appendLine() { /* quiet */ }, show() { /* quiet */ } }),
        showWarningMessage(text: string) { warnings.push(text); },
        showErrorMessage(text: string) { warnings.push(text); },
        showInformationMessage() { /* quiet */ },
    },
    workspace: {
        workspaceFolders: [],
        getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    },
};

/** Serve the stand-in to every `require('vscode')`; returns how to undo it. */
export function installVscodeStub(): () => void {
    const load = Module._load;
    Module._load = function (request: string, ...rest: unknown[]) {
        return request === 'vscode' ? stub : load.call(this, request, ...rest);
    };
    return () => { Module._load = load; };
}
