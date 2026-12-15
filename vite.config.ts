import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Preview must opt in with a dedicated test database. Never inherit shared credentials.
if (process.env.VERCEL_ENV === 'preview' &&
    (!process.env.PREVIEW_TEST_SUPABASE_URL ||
     process.env.PREVIEW_TEST_SUPABASE_URL !== process.env.VITE_SUPABASE_URL)) {
  throw new Error('Preview requires an isolated test database.');
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-icons': ['lucide-react'],
        },
      },
    },
  },
});
