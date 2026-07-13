import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(() => {
  return {
    plugins: [vue()],
    server: {
      host: '0.0.0.0',
      allowedHosts: ['localhost', '127.0.0.1', 'terminal.local'],
      proxy: {
        '/api': {
          target: process.env.MEDICATION_API_ORIGIN || 'http://127.0.0.1:3000',
          changeOrigin: false
        }
      },
      fs: {
        allow: ['..']
      }
    }
  };
});
