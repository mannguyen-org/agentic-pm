export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'api',
        'console',
        'runner',
        'shared',
        'infra',
        'ci',
        'deps',
        'docs',
        'progress',
        'repo',
        'github',
      ],
    ],
    'subject-case': [0],
  },
};
