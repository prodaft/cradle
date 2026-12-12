import eslintReact from '@eslint-react/eslint-plugin';
import pluginJs from '@eslint/js';
import pluginReactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default [
    {
        ignores: [
            'src/services/openapi/schema.ts',
            'src/routeTree.gen.ts',
            'src/components/ui/**',
        ],
    },
    { languageOptions: { globals: globals.browser } },
    pluginJs.configs.recommended,
    ...tseslint.configs.recommended,
    {
        plugins: {
            '@eslint-react': eslintReact,
            'react-hooks': pluginReactHooks,
        },
        rules: {
            // --- Unused code detection ---
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': [
                'warn',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                },
            ],

            // --- React hooks ---
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'warn',

            // --- Import hygiene ---
            'no-duplicate-imports': 'warn',

            // --- Code quality ---
            eqeqeq: ['warn', 'always', { null: 'ignore' }],
            'no-console': ['warn', { allow: ['warn', 'error'] }],
            'prefer-const': 'warn',

            // --- TypeScript (relax noisy rules) ---
            '@typescript-eslint/no-explicit-any': 'off',
            // Avoid `interface Props extends Foo {}` / `{}` aliases with no members (use `Foo` or `type Props = Foo & { … }`).
            '@typescript-eslint/no-empty-object-type': 'warn',
            '@typescript-eslint/ban-ts-comment': 'off',

            // --- React (TypeScript rejects duplicate props, unknown components and APIs React 19 removed) ---
            '@eslint-react/no-missing-key': 'error',
            '@eslint-react/jsx-no-comment-textnodes': 'error',
            '@eslint-react/jsx-no-children-prop': 'error',
            '@eslint-react/dom-no-dangerously-set-innerhtml-with-children': 'error',
            '@eslint-react/dom-no-unsafe-target-blank': 'error',
            '@eslint-react/no-direct-mutation-state': 'error',
            '@eslint-react/no-component-will-mount': 'error',
            '@eslint-react/no-component-will-receive-props': 'error',
            '@eslint-react/no-component-will-update': 'error',

            // --- Disabled (handled by TypeScript) ---
            'no-undef': 'off',
        },
    },
];
