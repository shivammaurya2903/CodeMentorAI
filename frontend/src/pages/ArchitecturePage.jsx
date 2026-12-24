import React, { useEffect, useMemo, useState } from 'react';
import { Boxes, RefreshCw, GitBranch, Database, Route, AlertTriangle } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

export function ArchitecturePage() {
  return (
    <V2Page
      title="Architecture Intelligence"
      description="Dependency and module graph derived from indexed repository evidence: imports, circular dependencies, coupling hotspots, API routes and data models."
      badge={<Badge variant="info" size="sm" icon={Boxes}>Evidence-derived graph</Badge>}
    >
      {(repoState) => <ArchitectureBody repository={repoState.repository} />}
    </V2Page>
  );
}

function layoutGraph(nodes = [], edges = []) {
  const fileNodes = nodes.filter((node) => node.type === 'file');
  const moduleNodes = nodes.filter((node) => node.type === 'module');
  const byModule = new Map();
  for (const node of fileNodes) {
    const key = node.module || '(root)';
    if (!byModule.has(key)) byModule.set(key, []);
    byModule.get(key).push(node);
  }
  const modules = Array.from(byModule.keys()).sort();
  const positions = new Map();
  const columnWidth = 190;
  let maxRows = 0;
  modules.forEach((moduleName, moduleIndex) => {
    const group = byModule.get(moduleName);
    maxRows = Math.max(maxRows, group.length);
    group.forEach((node, rowIndex) => {
      positions.set(node.id, { x: 48 + moduleIndex * columnWidth, y: 54 + rowIndex * 26, module: moduleName });
    });
  });
  const modulePositions = new Map();
  modules.forEach((moduleName, moduleIndex) => {
    modulePositions.set(`module:${moduleName}`, { x: 48 + moduleIndex * columnWidth, y: 18 });
  });
  const width = Math.max(640, modules.length * columnWidth + 80);
  const height = Math.max(360, maxRows * 26 + 90);
  const visibleEdges = edges
    .map((edge) => ({ ...edge, fromPos: positions.get(edge.from) || modulePositions.get(edge.from), toPos: positions.get(edge.to) || modulePositions.get(edge.to) }))
    .filter((edge) => edge.fromPos && edge.toPos);
  return { positions, modulePositions, width, height, visibleEdges, modules, fileNodes, moduleNodes };
}

function ArchitectureBody({ repository }) {
  const [graph, setGraph] = useState(null);
  const [apiMap, setApiMap] = useState(null);
  const [database, setDatabase] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [showModules, setShowModules] = useState(true);
  const [impactPath, setImpactPath] = useState('');
  const [impact, setImpact] = useState(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [graphData, apiData, dbData] = await Promise.all([
        v2.repositories.graph(repository.id),
        v2.repositories.apiMap(repository.id).catch(() => null),
        v2.repositories.database(repository.id).catch(() => null),
      ]);
      setGraph(graphData);
      setApiMap(apiData);
      setDatabase(dbData);
      setSelectedNode(null);
      setImpact(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [repository.id]);

  const layout = useMemo(() => (graph ? layoutGraph(graph.nodes || [], graph.edges || []) : null), [graph]);
  const connectedIds = useMemo(() => {
    if (!graph || !selectedNode) return null;
    const set = new Set([selectedNode.id]);
    for (const edge of graph.edges || []) {
      if (edge.from === selectedNode.id || edge.to === selectedNode.id) {
        set.add(edge.from);
        set.add(edge.to);
      }
    }
    return set;
  }, [graph, selectedNode]);

  const runImpact = async (event) => {
    event.preventDefault();
    if (!impactPath.trim()) return;
    setImpactLoading(true);
    setImpactError(null);
    setImpact(null);
    try {
      const data = await v2.repositories.impact(repository.id, impactPath.trim());
      setImpact(data);
    } catch (err) {
      setImpactError(errorText(err));
    } finally {
      setImpactLoading(false);
    }
  };

  if (loading && !graph) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="120px" /><Skeleton height="420px" /></div>;
  }

  if (error) {
    return (
      <EmptyState
        icon={Boxes}
        title="Repository must be indexed before architecture analysis"
        description={`${error}. Open the Repository Workbench and index this repository first. Graph data is generated only from stored snapshot edges.`}
        action={<Button variant="primary" size="sm" icon={RefreshCw} onClick={load}>Retry</Button>}
      />
    );
  }

  if (!graph) return null;
  const summary = graph.summary || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={load}>Refresh graph</Button>
        <label style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          <input type="checkbox" checked={showModules} onChange={(event) => setShowModules(event.target.checked)} />
          Show module edges
        </label>
        {graph.commitSha && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>snapshot {String(graph.commitSha).slice(0, 10)} · truncated: {String(graph.truncated)}</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
        {[
          ['Files', summary.files],
          ['Modules', summary.modules],
          ['Import edges', summary.edges],
          ['Circular groups', summary.circularDependencyGroups],
          ['API routes', summary.routes],
          ['Data models', summary.dbModels],
        ].map(([label, value]) => (
          <Card key={label} style={{ padding: '0.75rem 1rem' }}>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
            <div style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, color: 'var(--text)' }}>{value ?? 0}</div>
          </Card>
        ))}
      </div>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>Dependency graph</strong>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
            Click a node to inspect connected edges. Columns represent top-level modules.
          </span>
        </div>
        {layout && layout.fileNodes.length === 0 ? (
          <EmptyState icon={GitBranch} title="No file graph nodes" description="The snapshot contained no indexed source files to graph." />
        ) : layout && (
          <div style={{ overflow: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-subtle)' }}>
            <svg width={layout.width} height={layout.height} role="img" aria-label="Repository dependency graph" style={{ display: 'block', minWidth: '100%' }}>
              {showModules && layout.visibleEdges.filter((edge) => edge.from.startsWith('module:') || edge.to.startsWith('module:')).map((edge, index) => {
                const active = !connectedIds || (connectedIds.has(edge.from) && connectedIds.has(edge.to));
                return (
                  <line key={`m-${index}`} x1={edge.fromPos.x} y1={edge.fromPos.y} x2={edge.toPos.x} y2={edge.toPos.y}
                    stroke={active ? 'var(--accent)' : 'var(--border)'} strokeOpacity={active ? 0.7 : 0.2} strokeWidth={active ? 1.5 : 1} strokeDasharray="4 4" />
                );
              })}
              {layout.visibleEdges.filter((edge) => !edge.from.startsWith('module:') && !edge.to.startsWith('module:')).map((edge, index) => {
                const active = !connectedIds || (edge.from === selectedNode?.id || edge.to === selectedNode?.id);
                return (
                  <line key={`f-${index}`} x1={edge.fromPos.x + 4} y1={edge.fromPos.y} x2={edge.toPos.x + 4} y2={edge.toPos.y}
                    stroke={active ? 'var(--primary)' : 'var(--text-dim)'} strokeOpacity={active ? 0.85 : 0.18} strokeWidth={active ? 1.4 : 0.8} />
                );
              })}
              {layout.modules.map((moduleName) => {
                const pos = layout.modulePositions.get(`module:${moduleName}`);
                if (!pos) return null;
                const node = layout.moduleNodes.find((item) => item.id === `module:${moduleName}`);
                return (
                  <g key={`label-${moduleName}`} onClick={() => setSelectedNode(node || null)} style={{ cursor: 'pointer' }}>
                    <text x={pos.x} y={pos.y} fill="var(--accent)" fontSize="11" fontWeight="700">{moduleName}</text>
                  </g>
                );
              })}
              {layout.fileNodes.map((node) => {
                const pos = layout.positions.get(node.id);
                if (!pos) return null;
                const selected = selectedNode?.id === node.id;
                const dimmed = connectedIds && !connectedIds.has(node.id);
                return (
                  <g key={node.id} onClick={() => setSelectedNode(node)} style={{ cursor: 'pointer', opacity: dimmed ? 0.25 : 1 }}>
                    <circle cx={pos.x} cy={pos.y} r={selected ? 6 : 4.5} fill={node.isTest ? 'var(--success)' : 'var(--primary)'} stroke={selected ? 'var(--text)' : 'none'} strokeWidth={2} />
                    <text x={pos.x + 10} y={pos.y + 3.5} fill="var(--text)" fontSize="10" fontFamily="var(--font-mono)">
                      {(node.id || '').split('/').slice(-1)[0].slice(0, 22)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
        {selectedNode && (
          <div style={{ padding: '0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: 'var(--text-sm)' }}>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
              <Badge variant="primary" size="sm">{selectedNode.type}</Badge>
              <code style={{ color: 'var(--text)' }}>{selectedNode.id}</code>
              <Button variant="ghost" size="sm" onClick={() => setSelectedNode(null)}>Clear</Button>
            </div>
            <div style={{ color: 'var(--text-muted)' }}>
              Outgoing: {(graph.fileEdges || graph.edges || []).filter((edge) => edge.from === selectedNode.id).map((edge) => edge.to).join(', ') || 'none'}
            </div>
            <div style={{ color: 'var(--text-muted)' }}>
              Incoming: {(graph.fileEdges || graph.edges || []).filter((edge) => edge.to === selectedNode.id).map((edge) => edge.from).join(', ') || 'none'}
            </div>
          </div>
        )}
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><AlertTriangle size={16} style={{ color: 'var(--warning)' }} /> Circular dependencies</strong>
          {(graph.circularDependencies || []).length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No circular dependency chains detected in indexed import edges.</span>
          ) : (
            graph.circularDependencies.map((cycle, index) => (
              <div key={index} style={{ fontSize: 'var(--text-xs)', color: 'var(--text)', fontFamily: 'var(--font-mono)', padding: '0.4rem', backgroundColor: 'var(--surface-subtle)', borderRadius: 'var(--radius-sm)' }}>
                {cycle.join(' → ')}
              </div>
            ))
          )}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>High-coupling files</strong>
          {(graph.coupling || []).length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No cross-file edges detected.</span>
          ) : (
            (graph.coupling || []).slice(0, 10).map((item) => (
              <div key={item.path} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: 'var(--text-xs)' }}>
                <code style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.path}</code>
                <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>in {item.inbound} / out {item.outbound}</span>
              </div>
            ))
          )}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><Route size={16} style={{ color: 'var(--primary)' }} /> API routes ({graph.routes?.length || 0})</strong>
          {(graph.routes || []).length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No Express-style route definitions detected in indexed excerpts.</span>
          ) : (
            (graph.routes || []).slice(0, 20).map((route) => (
              <div key={`${route.method}-${route.path}-${route.filePath}`} style={{ fontSize: 'var(--text-xs)' }}>
                <Badge variant="neutral" size="sm">{route.method}</Badge>{' '}
                <code style={{ color: 'var(--text)' }}>{route.path}</code>{' '}
                <span style={{ color: 'var(--text-dim)' }}>{route.filePath}:{route.line}</span>
              </div>
            ))
          )}
          {apiMap?.outboundApiCalls?.length > 0 && (
            <div style={{ marginTop: '0.5rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Outbound API calls: {apiMap.outboundApiCalls.slice(0, 10).map((call) => call.url).join(', ')}
            </div>
          )}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><Database size={16} style={{ color: 'var(--success)' }} /> Data models ({graph.dbModels?.length || 0})</strong>
          {(graph.dbModels || []).length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No database models detected in indexed excerpts.</span>
          ) : (
            graph.dbModels.slice(0, 25).map((model) => (
              <div key={`${model.name}-${model.filePath}`} style={{ fontSize: 'var(--text-xs)' }}>
                <strong style={{ color: 'var(--text)' }}>{model.name}</strong> <span style={{ color: 'var(--text-dim)' }}>{model.orm} · {model.filePath}:{model.line}</span>
              </div>
            ))
          )}
          {database?.schemaFiles?.length > 0 && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Schema files: {database.schemaFiles.slice(0, 8).join(', ')}
            </div>
          )}
        </Card>
      </div>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <strong style={{ color: 'var(--text)' }}>Change impact analysis</strong>
        <form onSubmit={runImpact} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            value={impactPath}
            onChange={(event) => setImpactPath(event.target.value)}
            placeholder="File path in the indexed snapshot, e.g. backend/app.js"
            aria-label="Impact target file path"
            style={{ flex: 1, minWidth: '240px', padding: '0.5rem 0.7rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
          />
          <Button type="submit" variant="primary" size="sm" isLoading={impactLoading}>Analyze impact</Button>
        </form>
        {impactError && <InlineNotice variant="warning" title="Impact analysis failed">{impactError}</InlineNotice>}
        {impact && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', fontSize: 'var(--text-sm)' }}>
            <p style={{ color: 'var(--text)' }}>{impact.summary}</p>
            <div style={{ color: 'var(--text-muted)' }}>Direct dependents: {impact.directDependents?.length ? impact.directDependents.join(', ') : 'none'}</div>
            <div style={{ color: 'var(--text-muted)' }}>Transitive dependents: {impact.transitiveDependents?.length ? impact.transitiveDependents.slice(0, 20).join(', ') : 'none'}</div>
            <div style={{ color: 'var(--text-muted)' }}>Related tests ({impact.testCoverage}): {impact.relatedTests?.length ? impact.relatedTests.join(', ') : 'none detected'}</div>
          </div>
        )}
      </Card>
    </div>
  );
}

export default ArchitecturePage;
