import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    // three отдельным файлом: после правок игры браузер берёт его из кэша
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three/ }] } } },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 30_000 }, // круги считаются долго, если компьютер занят
});
