import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './KernelApp';
import './kernel-styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
