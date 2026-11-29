import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['node_modules/', '.claude-plugin/types/'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      // `const { dropped, ...rest } = x` is how a field is left out
      '@typescript-eslint/no-unused-vars': [
        'error',
        { ignoreRestSiblings: true },
      ],
    },
  },
)
