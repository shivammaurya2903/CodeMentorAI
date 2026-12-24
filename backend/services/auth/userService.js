const { getPrisma } = require('../../db/prisma');

function toPublicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    githubUserId: user.githubUserId ? String(user.githubUserId) : null,
    login: user.login,
    name: user.name,
    email: user.email || null,
    avatarUrl: user.avatarUrl || null,
    htmlUrl: user.htmlUrl || null,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
  };
}

async function upsertGitHubUser(profile) {
  if (!profile || profile.id === undefined || profile.id === null) {
    throw new Error('GitHub profile id is required');
  }
  const prisma = getPrisma();
  const githubUserId = BigInt(profile.id);
  const data = {
    login: profile.login,
    name: profile.name || profile.login,
    email: profile.email || null,
    avatarUrl: profile.avatar_url || profile.avatarUrl || null,
    htmlUrl: profile.html_url || profile.htmlUrl || null,
    lastLoginAt: new Date(),
  };

  const user = await prisma.user.upsert({
    where: { githubUserId },
    create: { githubUserId, ...data },
    update: data,
  });

  await prisma.authAccount.upsert({
    where: {
      provider_providerAccountId: {
        provider: 'github-app-user',
        providerAccountId: String(profile.id),
      },
    },
    create: {
      userId: user.id,
      provider: 'github-app-user',
      providerAccountId: String(profile.id),
    },
    update: {},
  });

  return user;
}

async function getUserById(userId) {
  return getPrisma().user.findUnique({ where: { id: userId } });
}

async function deleteUserAccount(userId) {
  return getPrisma().user.delete({ where: { id: userId } });
}

module.exports = { toPublicUser, upsertGitHubUser, getUserById, deleteUserAccount };
