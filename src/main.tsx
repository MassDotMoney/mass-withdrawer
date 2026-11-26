import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { Toaster } from 'sonner';

import { App } from '@/App';
import '@/index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Toaster
      theme="dark"
      position="bottom-center"
      toastOptions={{ className: '!bg-surface-elevated !border-2 !border-border !text-font' }}
    />
  </StrictMode>,
);
