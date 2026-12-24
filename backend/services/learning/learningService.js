const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');
const { AppError, forbidden, notFound, validationError } = require('../../lib/errors');

const CONFIRMED_FINDING_STATUSES = ['ACKNOWLEDGED', 'RESOLVED'];
const TASK_STATUSES = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'];

function bounded(value, max = 240) {
  return String(value || '').trim().slice(0, max);
}

async function getPreference(userId) {
  const user = await getPrisma().user.findUnique({
    where: { id: userId },
    select: { learningOptIn: true },
  });
  if (!user) throw notFound('User not found');
  return { learningOptIn: Boolean(user.learningOptIn) };
}

async function setPreference(userId, enabled) {
  if (typeof enabled !== 'boolean') throw validationError('learningOptIn must be a boolean');
  const user = await getPrisma().user.update({
    where: { id: userId },
    data: { learningOptIn: enabled },
    select: { learningOptIn: true },
  });
  return { learningOptIn: Boolean(user.learningOptIn) };
}

async function requireOptIn(userId) {
  const preference = await getPreference(userId);
  if (!preference.learningOptIn) {
    throw forbidden('Learning analytics are opt-in. Enable learningOptIn before deriving patterns.');
  }
}

async function derivePatterns(userId, options = {}) {
  await requireOptIn(userId);
  const prisma = getPrisma();
  const repositoryId = options.repositoryId ? String(options.repositoryId) : null;
  if (repositoryId) await getAccessibleRepository(userId, repositoryId);

  const findings = await prisma.finding.findMany({
    where: {
      ...(repositoryId ? { repositoryId } : { repository: { grants: { some: { userId, revokedAt: null } } } }),
      status: { in: CONFIRMED_FINDING_STATUSES },
    },
    select: {
      id: true,
      repositoryId: true,
      snapshotId: true,
      category: true,
      title: true,
      severity: true,
      status: true,
      verificationStatus: true,
      filePath: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
    take: 200,
  });

  const created = [];
  for (const finding of findings) {
    const category = bounded(finding.category || 'quality', 60);
    const concept = bounded(finding.title || finding.category || 'improvement', 160);
    if (!category || !concept) continue;
    const pattern = await prisma.developerPattern.upsert({
      where: { userId_category_concept: { userId, category, concept } },
      update: {
        occurrences: { increment: 1 },
        lastSeenAt: new Date(),
        status: 'ACTIVE',
        confidence: finding.verificationStatus === 'PASSED' ? 'high' : 'medium',
        metadata: {
          source: 'confirmed_finding',
          findingId: finding.id,
          repositoryId: finding.repositoryId,
          snapshotId: finding.snapshotId,
          severity: finding.severity,
          filePath: finding.filePath || null,
        },
      },
      create: {
        userId,
        category,
        concept,
        occurrences: 1,
        status: 'ACTIVE',
        confidence: finding.verificationStatus === 'PASSED' ? 'high' : 'medium',
        metadata: {
          source: 'confirmed_finding',
          findingId: finding.id,
          repositoryId: finding.repositoryId,
          snapshotId: finding.snapshotId,
          severity: finding.severity,
          filePath: finding.filePath || null,
        },
      },
    });

    const taskKey = `pattern:${pattern.id}`;
    await prisma.learningTask.upsert({
      where: { userId_taskKey: { userId, taskKey } },
      update: {
        title: bounded(`Review: ${concept}`, 240),
        description: bounded(`Address recurring ${category.toLowerCase()} finding: ${concept}`, 1000),
        type: category,
        status: 'PENDING',
        metadata: { patternId: pattern.id, findingId: finding.id, source: 'confirmed_finding' },
      },
      create: {
        userId,
        patternId: pattern.id,
        taskKey,
        title: bounded(`Review: ${concept}`, 240),
        description: bounded(`Address recurring ${category.toLowerCase()} finding: ${concept}`, 1000),
        type: category,
        status: 'PENDING',
        metadata: { patternId: pattern.id, findingId: finding.id, source: 'confirmed_finding' },
      },
    });
    created.push({ patternId: pattern.id, taskKey, findingId: finding.id });
  }

  return { scannedFindings: findings.length, created };
}

async function listPatterns(userId, status = 'ACTIVE') {
  const patterns = await getPrisma().developerPattern.findMany({
    where: { userId, status: status === 'RESOLVED' ? 'RESOLVED' : 'ACTIVE' },
    orderBy: { lastSeenAt: 'desc' },
    take: 100,
  });
  return patterns;
}

async function dismissPattern(userId, patternId) {
  const pattern = await getPrisma().developerPattern.findFirst({ where: { id: String(patternId), userId } });
  if (!pattern) throw notFound('Pattern not found');
  const result = await getPrisma().developerPattern.update({
    where: { id: pattern.id },
    data: { status: 'RESOLVED' },
  });
  await getPrisma().learningTask.updateMany({
    where: { userId, patternId: pattern.id, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    data: { status: 'SKIPPED' },
  });
  return result;
}

async function deletePattern(userId, patternId) {
  const pattern = await getPrisma().developerPattern.findFirst({ where: { id: String(patternId), userId } });
  if (!pattern) throw notFound('Pattern not found');
  await getPrisma().developerPattern.delete({ where: { id: pattern.id } });
  return { id: pattern.id, deleted: true };
}

async function listTasks(userId, status = null) {
  return getPrisma().learningTask.findMany({
    where: { userId, ...(TASK_STATUSES.includes(status) ? { status } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
}

async function updateTask(userId, taskId, status) {
  if (!TASK_STATUSES.includes(status)) throw validationError('status is invalid');
  const task = await getPrisma().learningTask.findFirst({ where: { id: String(taskId), userId } });
  if (!task) throw notFound('Learning task not found');
  return getPrisma().learningTask.update({
    where: { id: task.id },
    data: { status, completedAt: status === 'COMPLETED' ? new Date() : null },
  });
}

async function deleteTask(userId, taskId) {
  const task = await getPrisma().learningTask.findFirst({ where: { id: String(taskId), userId } });
  if (!task) throw notFound('Learning task not found');
  await getPrisma().learningTask.delete({ where: { id: task.id } });
  return { id: task.id, deleted: true };
}

async function challengeResult(challengeId, code) {
  const hasFunction = /\bfunction\b|=>/.test(code);
  const hasValidation = /if\s*\(|throw|return\s+null|return\s+false/.test(code);
  const passed = hasFunction && hasValidation;
  return {
    challengeId,
    passed,
    checks: [
      { name: 'Contains executable logic', passed: hasFunction },
      { name: 'Contains basic guard/validation', passed: hasValidation },
    ],
    feedback: passed ? 'Good baseline. Add tests for edge cases.' : 'Add a concrete implementation and input validation.',
  };
}

async function submitChallenge(userId, challengeId, code) {
  if (typeof code !== 'string' || !code.trim()) throw validationError('code is required');
  const result = await challengeResult(String(challengeId), code.slice(0, 20000));
  const taskKey = `challenge:${challengeId}`;
  const task = await getPrisma().learningTask.upsert({
    where: { userId_taskKey: { userId, taskKey } },
    update: {
      status: 'COMPLETED',
      completedAt: new Date(),
      metadata: { challengeId, checks: result.checks, passed: result.passed, source: 'challenge' },
    },
    create: {
      userId,
      taskKey,
      title: bounded(`Challenge ${challengeId}`, 240),
      description: 'Deterministic challenge checks completed.',
      type: 'CHALLENGE',
      status: 'COMPLETED',
      completedAt: new Date(),
      metadata: { challengeId, checks: result.checks, passed: result.passed, source: 'challenge' },
    },
  });
  return { ...result, taskId: task.id };
}

function streakDays(dates) {
  const days = new Set(dates.filter(Boolean).map((date) => new Date(date).toISOString().slice(0, 10)));
  if (!days.size) return 0;
  const cursor = new Date();
  let streak = 0;
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

async function getProgress(userId) {
  const [tasks, patterns, preference] = await Promise.all([
    getPrisma().learningTask.findMany({ where: { userId }, select: { status: true, completedAt: true }, take: 500 }),
    getPrisma().developerPattern.count({ where: { userId, status: 'ACTIVE' } }),
    getPreference(userId),
  ]);
  const completedChallenges = tasks.filter((task) => task.status === 'COMPLETED').length;
  const topics = [...new Set(tasks.map((task) => task.type).filter(Boolean))].slice(0, 20);
  return {
    learningOptIn: preference.learningOptIn,
    completedChallenges,
    streakDays: streakDays(tasks.map((task) => task.completedAt)),
    topics,
    activePatterns: patterns,
  };
}

function levelForScore(score) {
  if (score >= 80) return 'advanced';
  if (score >= 55) return 'intermediate';
  return 'beginner';
}

const SKILL_AREAS = [
  { key: 'security', label: 'Security practices', categories: ['security', 'secret'] },
  { key: 'performance', label: 'Performance', categories: ['performance'] },
  { key: 'testing', label: 'Testing & reliability', categories: ['testing', 'reliability'] },
  { key: 'maintainability', label: 'Maintainability', categories: ['quality', 'maintainability', 'maintenance'] },
  { key: 'architecture', label: 'Architecture', categories: ['architecture', 'dependency'] },
];

const EXERCISE_CATALOG = [
  {
    id: 'ch-1',
    title: 'Refactor readability without behavior change',
    concept: 'Naming, small functions and early returns make code easier to reason about and test.',
    difficulty: 'beginner',
    goals: ['Rename unclear identifiers', 'Add an explicit guard for invalid input'],
    starterCode: 'function process(v) { if (!v) return null; return v; }',
    explanation: 'Refactoring should preserve observable behavior. Start by extracting intent-revealing names and simplifying branches.',
  },
  {
    id: 'ch-2',
    title: 'Add boundary validation',
    concept: 'Validate inputs at boundaries and return structured errors instead of crashing.',
    difficulty: 'intermediate',
    goals: ['Validate type and range', 'Return or throw a clear error'],
    starterCode: 'function createUser(name, age) { return { name, age }; }',
    explanation: 'Boundary validation prevents invalid data from propagating into core logic and reduces defensive checks elsewhere.',
  },
  {
    id: 'ch-3',
    title: 'Write a regression test for a bug fix',
    concept: 'A regression test reproduces the defect before the fix and fails if the defect returns.',
    difficulty: 'intermediate',
    goals: ['Write a failing test first', 'Assert the fixed behavior explicitly'],
    starterCode: "test('rejects negative quantity', () => { expect(() => total(-1)).toThrow(); });",
    explanation: 'Regression tests protect against re-introducing known defects and document expected behavior for future maintainers.',
  },
  {
    id: 'ch-4',
    title: 'Handle errors explicitly',
    concept: 'Catch expected failures, preserve context, and never swallow errors silently.',
    difficulty: 'intermediate',
    goals: ['Use try/catch around fallible work', 'Rethrow or return a typed error with context'],
    starterCode: "async function load() { try { return await fetchData(); } catch (e) { throw e; } }",
    explanation: 'Error handling should give callers enough context to act. Silent catches hide outages and corrupt state.',
  },
  {
    id: 'ch-5',
    title: 'Guard an authorization boundary',
    concept: 'Every repository-scoped operation must verify the caller has an active grant.',
    difficulty: 'advanced',
    goals: ['Check ownership before data access', 'Deny by default when authorization fails'],
    starterCode: "async function getRepo(userId, repoId) { if (!userId) throw new Error('unauthorized'); return repoId; }",
    explanation: 'Authorization must be enforced in the service layer using internal identifiers, never trusting client-supplied ownership.',
  },
];

function exercisesForPatterns(patterns = []) {
  const personalized = [];
  for (const pattern of patterns.slice(0, 10)) {
    const category = String(pattern.category || 'quality').toLowerCase();
    const template = category.includes('security') || category.includes('secret')
      ? EXERCISE_CATALOG.find((item) => item.id === 'ch-5')
      : category.includes('performance')
        ? EXERCISE_CATALOG[1]
        : category.includes('test')
          ? EXERCISE_CATALOG[2]
          : EXERCISE_CATALOG[4];
    personalized.push({
      ...template,
      id: `pattern-${pattern.id}`,
      personalizedFor: pattern.concept,
      recurrenceCount: pattern.occurrences,
      recommendation: `Practice this concept because "${pattern.concept}" recurred ${pattern.occurrences} time(s) in confirmed findings.`,
    });
  }
  const seen = new Set();
  return [...personalized, ...EXERCISE_CATALOG].filter((exercise) => {
    if (seen.has(exercise.id)) return false;
    seen.add(exercise.id);
    return true;
  });
}

async function getProfile(userId) {
  const prisma = getPrisma();
  const preference = await getPreference(userId);
  if (!preference.learningOptIn) {
    return {
      learningOptIn: false,
      skills: [],
      weaknessAreas: [],
      recurringMistakes: [],
      recommendations: ['Enable learning analytics to derive a profile from your confirmed findings.'],
      note: 'No learning data is analyzed without explicit opt-in.',
    };
  }
  const [patterns, tasks, findings] = await Promise.all([
    prisma.developerPattern.findMany({ where: { userId, status: { in: ['ACTIVE', 'IMPROVING'] } }, orderBy: { occurrences: 'desc' }, take: 100 }),
    prisma.learningTask.findMany({ where: { userId }, select: { type: true, status: true, completedAt: true }, take: 500 }),
    prisma.finding.findMany({
      where: { repository: { grants: { some: { userId, revokedAt: null } } }, status: { in: CONFIRMED_FINDING_STATUSES } },
      select: { category: true, severity: true },
      take: 1000,
    }),
  ]);
  const completedByType = {};
  for (const task of tasks) {
    if (task.status === 'COMPLETED') completedByType[task.type || 'general'] = (completedByType[task.type || 'general'] || 0) + 1;
  }
  const skills = SKILL_AREAS.map((area) => {
    const findingCount = findings.filter((finding) => area.categories.includes(String(finding.category || '').toLowerCase())).length;
    const patternCount = patterns.filter((pattern) => area.categories.includes(String(pattern.category || '').toLowerCase())).length;
    const completedCount = area.categories.reduce((acc, category) => acc + (completedByType[category] || 0), 0);
    const score = Math.max(0, Math.min(100, Math.round(70 - findingCount * 4 - patternCount * 5 + completedCount * 6)));
    return {
      area: area.key,
      label: area.label,
      score,
      level: levelForScore(score),
      evidence: { confirmedFindings: findingCount, activePatterns: patternCount, completedExercises: completedCount },
    };
  });
  const weaknessAreas = skills.filter((skill) => skill.score < 60).sort((a, b) => a.score - b.score);
  return {
    learningOptIn: true,
    skills,
    weaknessAreas: weaknessAreas.map((skill) => ({ area: skill.area, label: skill.label, score: skill.score, level: skill.level })),
    recurringMistakes: patterns.slice(0, 20).map((pattern) => ({
      id: pattern.id,
      category: pattern.category,
      concept: pattern.concept,
      occurrences: pattern.occurrences,
      status: pattern.status,
      confidence: pattern.confidence,
      lastSeenAt: pattern.lastSeenAt,
    })),
    recommendations: [
      weaknessAreas.length ? `Focus practice on ${weaknessAreas.slice(0, 2).map((item) => item.label).join(' and ')}.` : 'Maintain your current practice cadence.',
      patterns.length ? `Revisit recurring mistake "${patterns[0].concept}".` : 'No recurring confirmed mistakes recorded yet.',
    ],
    note: 'Profile is derived only from confirmed findings and learning activity you opted into. It is not a performance review.',
    generatedAt: new Date().toISOString(),
  };
}

async function listExercises(userId) {
  const prisma = getPrisma();
  let patterns = [];
  try {
    const preference = await getPreference(userId);
    if (preference.learningOptIn) {
      patterns = await prisma.developerPattern.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: { occurrences: 'desc' }, take: 10 });
    }
  } catch {
    patterns = [];
  }
  return { exercises: exercisesForPatterns(patterns) };
}

async function getExercise(userId, exerciseId) {
  const { exercises } = await listExercises(userId);
  const exercise = exercises.find((item) => item.id === String(exerciseId));
  if (!exercise) throw notFound('Exercise not found');
  return { exercise };
}

async function deleteLearningData(userId) {
  const prisma = getPrisma();
  const [tasks, patterns] = await prisma.$transaction([
    prisma.learningTask.deleteMany({ where: { userId } }),
    prisma.developerPattern.deleteMany({ where: { userId } }),
    prisma.user.update({ where: { id: userId }, data: { learningOptIn: false }, select: { learningOptIn: true } }),
  ]);
  return { learningOptIn: false, deletedTasks: tasks.count, deletedPatterns: patterns.count };
}

module.exports = {
  getPreference,
  setPreference,
  derivePatterns,
  listPatterns,
  dismissPattern,
  deletePattern,
  listTasks,
  updateTask,
  deleteTask,
  submitChallenge,
  getProgress,
  getProfile,
  listExercises,
  getExercise,
  deleteLearningData,
  EXERCISE_CATALOG,
};
