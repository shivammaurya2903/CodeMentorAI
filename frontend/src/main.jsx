import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ThemeProvider } from './context/ThemeContext';
import { GithubAuthProvider } from './context/GithubAuthContext';
import { queryClient } from './lib/queryClient';
import './styles/globals.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <GithubAuthProvider>
          <App />
        </GithubAuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </React.StrictMode>
);
