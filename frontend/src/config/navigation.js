import {
  LayoutDashboard,
  FolderGit2,
  Code,
  GitPullRequest,
  Shield,
  Boxes,
  Gauge,
  Wrench,
  MessageSquareText,
  GraduationCap,
  Scale,
  BarChart3,
  Settings,
} from 'lucide-react';

export const V2_NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/workspace', label: 'Repository Workbench', icon: FolderGit2 },
  { to: '/review', label: 'AI Code Review', icon: Code },
  { to: '/pulls', label: 'Pull Request Review', icon: GitPullRequest },
  { to: '/security', label: 'Security Center', icon: Shield },
  { to: '/architecture', label: 'Architecture Intelligence', icon: Boxes },
  { to: '/performance', label: 'Performance Intelligence', icon: Gauge },
  { to: '/fixes', label: 'Fix & Verification Center', icon: Wrench },
  { to: '/mentor', label: 'AI Mentor', icon: MessageSquareText },
  { to: '/learning', label: 'Developer Learning', icon: GraduationCap },
  { to: '/debt', label: 'Technical Debt', icon: Scale },
  { to: '/analytics', label: 'Usage Analytics', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export default V2_NAV_ITEMS;
