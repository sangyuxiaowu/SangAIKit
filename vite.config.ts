import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({ plugins: [react()], build: { outDir: 'dist/demo' }, server: { port: 4174 }, resolve: { dedupe: ['react', 'react-dom'] } });