const EXTENSION_LANGUAGES = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  java: 'java',
  go: 'go',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  scala: 'scala',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  sql: 'sql',
  xml: 'xml',
};

export function getLanguageFromPath(filePath = '') {
  const fileName = String(filePath).split('/').pop() || '';
  const lowerName = fileName.toLowerCase();

  if (lowerName === 'dockerfile') return 'docker';
  if (lowerName === 'makefile') return 'makefile';

  const extension = lowerName.includes('.') ? lowerName.split('.').pop() : '';
  return EXTENSION_LANGUAGES[extension] || 'javascript';
}
