function buildDependencyHealth(index = {}) {
  const deps = index?.dependencies?.dependencies || {};
  const devDeps = index?.dependencies?.devDependencies || {};
  const items = [];
  for (const [name, version] of Object.entries({ ...deps, ...devDeps })) {
    const pinned = /^\d+\./.test(String(version).replace(/^[^0-9]*/, ''));
    items.push({
      name,
      version,
      pinned,
      risk: pinned ? 'low' : 'unknown',
      note: pinned ? 'Version appears pinned; verify against latest security advisories.' : 'Version range or non-semver pin; confirm upgrade policy.',
    });
  }
  return {
    total: items.length,
    items: items.slice(0, 100),
    summary: `Detected ${items.length} declared dependencies from indexed manifests.`,
  };
}

module.exports = { buildDependencyHealth };

