export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      ['api', 'console', 'runner', 'shared', 'infra', 'ci', 'deps', 'docs', 'progress', 'repo'],
    ],
    'subject-case': [0],
  },
};
