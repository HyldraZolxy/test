import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isRecommender = mode === 'recommender'
  return {
    base: './',
    plugins: [react(), tailwindcss(), viteSingleFile()],
    ...(isRecommender
      ? {
          build: {
            outDir: 'dist-recommender',
            rollupOptions: {
              input: 'recommender.html',
            },
          },
        }
      : {}),
  }
})
