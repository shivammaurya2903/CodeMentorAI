const vscode = require('vscode');
const { CodeMentorClient, formatReviewMarkdown, formatExplainMarkdown } = require('./src/client');

// Storage key (not a credential value). The actual cookie is entered by the
// user and kept in VS Code SecretStorage.
const SESSION_STORAGE_SLOT = 'codementorai.sessionCookie';

let output;
let panel;

function getClient(context) {
  const config = vscode.workspace.getConfiguration('codementorai');
  return Promise.resolve(context.secrets.get(SESSION_STORAGE_SLOT)).then((sessionCookie) => new CodeMentorClient({
    baseUrl: config.get('apiBaseUrl') || 'http://localhost:5000',
    sessionCookie,
  }));
}

function showResult(title, markdown) {
  if (!panel) {
    panel = vscode.window.createWebviewPanel('codementorai.result', 'CodeMentorAI', vscode.ViewColumn.Beside, { enableScripts: false });
    panel.onDidDispose(() => { panel = undefined; });
  }
  panel.title = title;
  const escaped = String(markdown || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  panel.webview.html = `<!doctype html><html><body style="font-family: var(--vscode-font-family); padding: 1rem; white-space: pre-wrap;">${escaped}</body></html>`;
}

function errorMessage(error) {
  return `${error.message || 'Request failed'}${error.code ? ` (${error.code})` : ''}${error.state ? ` [state: ${error.state}]` : ''}`;
}

function getSelectionOrThrow() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new Error('Open a file and select code first.');
  const selection = editor.document.getText(editor.selection);
  if (!selection || !selection.trim()) throw new Error('Select some code first.');
  return {
    code: selection,
    language: editor.document.languageId || 'plaintext',
    filePath: editor.document.fileName ? vscode.workspace.asRelativePath(editor.document.fileName) : '',
  };
}

async function activate(context) {
  output = vscode.window.createOutputChannel('CodeMentorAI');
  context.subscriptions.push(output);

  context.subscriptions.push(vscode.commands.registerCommand('codementorai.login', async () => {
    const cookie = await vscode.window.showInputBox({
      prompt: 'Paste the CodeMentorAI session cookie (cm_session=...; connect.sid=...). Stored in VS Code SecretStorage; never logged.',
      password: true,
      ignoreFocusOut: true,
    });
    if (!cookie) return;
    await context.secrets.store(SESSION_STORAGE_SLOT, cookie.trim());
    vscode.window.showInformationMessage('CodeMentorAI session cookie stored securely in VS Code SecretStorage.');
  }));

  context.subscriptions.push(vscode.commands.registerCommand('codementorai.reviewSelection', async () => {
    try {
      const target = getSelectionOrThrow();
      const client = await getClient(context);
      const result = await client.reviewSelection(target);
      showResult('CodeMentorAI Review', formatReviewMarkdown(result));
    } catch (error) {
      const message = errorMessage(error);
      output.appendLine(`[review] ${message}`);
      vscode.window.showWarningMessage(`CodeMentorAI review not completed: ${message}`);
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('codementorai.explainSelection', async () => {
    try {
      const target = getSelectionOrThrow();
      const client = await getClient(context);
      const result = await client.explainSelection(target);
      showResult('CodeMentorAI Explain', formatExplainMarkdown(result));
    } catch (error) {
      const message = errorMessage(error);
      output.appendLine(`[explain] ${message}`);
      vscode.window.showWarningMessage(`CodeMentorAI explanation not completed: ${message}`);
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('codementorai.askMentor', async () => {
    try {
      const question = await vscode.window.showInputBox({ prompt: 'Ask CodeMentorAI (repository-aware when defaultRepositoryId is set)' });
      if (!question) return;
      const config = vscode.workspace.getConfiguration('codementorai');
      const repositoryId = String(config.get('defaultRepositoryId') || '').trim() || null;
      const client = await getClient(context);
      const result = await client.askMentor({ repositoryId, message: question });
      const citations = Array.isArray(result.citations) ? result.citations.map((c) => `${c.filePath}${c.lineStart ? `:${c.lineStart}` : ''}`).join(', ') : '';
      showResult('CodeMentorAI Mentor', `${result.answer || 'No answer returned.'}\n\n${citations ? `Citations: ${citations}` : ''}\nState: ${result.provenance?.state || 'unknown'}`);
    } catch (error) {
      const message = errorMessage(error);
      output.appendLine(`[mentor] ${message}`);
      vscode.window.showWarningMessage(`CodeMentorAI mentor not available: ${message}`);
    }
  }));
}

function deactivate() {
  if (panel) panel.dispose();
  if (output) output.dispose();
}

module.exports = { activate, deactivate };
