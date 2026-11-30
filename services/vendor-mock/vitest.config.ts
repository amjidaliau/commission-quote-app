import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'vendor-mock',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
