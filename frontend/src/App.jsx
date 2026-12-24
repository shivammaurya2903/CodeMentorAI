import React, { Component } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';

import { HomePage } from './pages/HomePage';
import { ReviewPage } from './pages/ReviewPage';
import { WorkspacePage } from './pages/WorkspacePage';
import { HealthDashboardPage } from './pages/HealthDashboardPage';
import { SecurityPage } from './pages/SecurityPage';
import { ImprovementPlanPage } from './pages/ImprovementPlanPage';
import { PullRequestReviewPage } from './pages/PullRequestReviewPage';
import { ArchitecturePage } from './pages/ArchitecturePage';
import { PerformancePage } from './pages/PerformancePage';
import { FixesPage } from './pages/FixesPage';
import { MentorPage } from './pages/MentorPage';
import { LearningPage } from './pages/LearningPage';
import { DebtPage } from './pages/DebtPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SettingsPage } from './pages/SettingsPage';
import { GithubCallbackPage } from './pages/GithubCallbackPage';
import { GithubSuccessPage } from './pages/GithubSuccessPage';
import { GithubErrorPage } from './pages/GithubErrorPage';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    if (import.meta.env.DEV) {
      console.error('Uncaught React UI error:', error, errorInfo);
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', backgroundColor: '#090d16', color: '#f3f4f6', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1rem', color: '#ef4444' }}>
            Something went wrong
          </h1>
          <p style={{ color: '#9ca3af', maxWidth: '50ch', marginBottom: '1.5rem' }}>
            An unhandled UI error occurred. Please refresh the browser or click below to return home.
          </p>
          <button
            type="button"
            onClick={() => { window.location.href = '/'; }}
            style={{ padding: '0.6rem 1.25rem', backgroundColor: '#38bdf8', color: '#090d16', borderRadius: '8px', fontWeight: 600, border: 'none', cursor: 'pointer' }}
          >
            Reload Workspace
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function Shell({ title, children }) {
  return <AppShell pageTitle={title}>{children}</AppShell>;
}

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Shell title="Overview"><HomePage /></Shell>} />
          <Route path="/workspace" element={<Shell title="Repository Workbench"><WorkspacePage /></Shell>} />
          <Route path="/review" element={<Shell title="AI Code Review"><ReviewPage /></Shell>} />
          <Route path="/pulls" element={<Shell title="Pull Request Review"><PullRequestReviewPage /></Shell>} />
          <Route path="/security" element={<Shell title="Security Center"><SecurityPage /></Shell>} />
          <Route path="/architecture" element={<Shell title="Architecture Intelligence"><ArchitecturePage /></Shell>} />
          <Route path="/performance" element={<Shell title="Performance Intelligence"><PerformancePage /></Shell>} />
          <Route path="/fixes" element={<Shell title="Fix & Verification Center"><FixesPage /></Shell>} />
          <Route path="/mentor" element={<Shell title="AI Mentor"><MentorPage /></Shell>} />
          <Route path="/learning" element={<Shell title="Developer Learning"><LearningPage /></Shell>} />
          <Route path="/debt" element={<Shell title="Technical Debt"><DebtPage /></Shell>} />
          <Route path="/analytics" element={<Shell title="Usage Analytics"><AnalyticsPage /></Shell>} />
          <Route path="/settings" element={<Shell title="Settings"><SettingsPage /></Shell>} />

          {/* Preserved legacy routes */}
          <Route path="/health" element={<Shell title="Project Health Scorecard"><HealthDashboardPage /></Shell>} />
          <Route path="/improve-plan" element={<Shell title="Improvement Plan"><ImprovementPlanPage /></Shell>} />
          <Route path="/auth/github/callback" element={<GithubCallbackPage />} />
          <Route path="/auth/github/success" element={<GithubSuccessPage />} />
          <Route path="/auth/github/error" element={<GithubErrorPage />} />
          <Route path="/auth/github/404" element={<GithubErrorPage />} />

          <Route path="/index.html" element={<Navigate to="/" replace />} />
          <Route path="/review.html" element={<Navigate to="/review" replace />} />
          <Route path="/repo-review.html" element={<Navigate to="/workspace" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
