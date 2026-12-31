import js from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const FACETS = [
	"plugins/tom/server.ts",
	"plugins/tom/worker.ts",
	"plugins/tom/web.tsx",
	"plugins/tom-audio/server.ts",
	"plugins/tom-audio/worker.ts",
];

const PLUGIN_IMPORTS = {
	patterns: [
		{
			regex: "^@earendil-works/(?!(pi-roam/v1(/.*)?|chord/plugins|elanor-react|elanor-icons-react|elanor-markdown/react)$)",
			message:
				"Plugins import Pi Roam only through @earendil-works/pi-roam/v1/* and the host packages (elanor-react, elanor-icons-react, elanor-markdown/react).",
		},
	],
};

export default tseslint.config(
	{ ignores: ["**/node_modules/", "**/vendor/", "scripts/"] },
	js.configs.recommended,
	tseslint.configs.strictTypeChecked,
	tseslint.configs.stylisticTypeChecked,
	reactHooks.configs.flat["recommended-latest"],
	{
		languageOptions: {
			parserOptions: {
				projectService: { allowDefaultProject: ["eslint.config.js"] },
				tsconfigRootDir: import.meta.dirname,
			},
		},
		plugins: { "@stylistic": stylistic },
		linterOptions: { reportUnusedDisableDirectives: "error" },
		rules: {
			"@stylistic/padding-line-between-statements": [
				"error",
				{ blankLine: "always", prev: "*", next: "return" },
				{ blankLine: "always", prev: "block-like", next: "*" },
				{ blankLine: "always", prev: ["multiline-const", "multiline-let", "multiline-expression"], next: "*" },
				{ blankLine: "always", prev: "*", next: ["multiline-const", "multiline-let", "multiline-expression"] },
				{ blankLine: "always", prev: "*", next: ["function", "class"] },
			],
			curly: "error",
			eqeqeq: "error",
			"no-else-return": ["error", { allowElseIf: false }],
			"no-implicit-coercion": "error",
			"no-lonely-if": "error",
			"no-nested-ternary": "error",
			"object-shorthand": "error",
			"no-console": "error",
			"no-param-reassign": "error",
			"prefer-const": "error",
			"@typescript-eslint/consistent-type-imports": "error",
			"@typescript-eslint/consistent-type-exports": "error",
			"@typescript-eslint/explicit-module-boundary-types": "error",
			"@typescript-eslint/no-import-type-side-effects": "error",
			"@typescript-eslint/no-shadow": "error",
			"@typescript-eslint/naming-convention": [
				"error",
				{ selector: "typeLike", format: ["PascalCase"] },
				{ selector: "interface", format: ["PascalCase"], custom: { regex: "^I[A-Z]", match: false } },
			],
			"@typescript-eslint/switch-exhaustiveness-check": "error",
			"@typescript-eslint/strict-boolean-expressions": "error",
			"@typescript-eslint/prefer-readonly": "error",
			"@typescript-eslint/require-array-sort-compare": "error",
			"@typescript-eslint/promise-function-async": "error",
			"@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": "allow-with-description" }],
			"@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
		},
	},
	{
		files: ["**/*.ts", "**/*.tsx"],
		ignores: FACETS,
		rules: {
			"no-restricted-exports": [
				"error",
				{
					restrictDefaultExports: {
						direct: true,
						named: true,
						defaultFrom: true,
						namedFrom: true,
						namespaceFrom: true,
					},
				},
			],
		},
	},
	{
		files: ["**/*.ts", "**/*.tsx"],
		rules: { "no-restricted-imports": ["error", PLUGIN_IMPORTS] },
	},
	{
		files: ["plugins/*/src/web/**/*", "**/*.tsx"],
		ignores: ["plugins/*/test/**/*"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						...PLUGIN_IMPORTS.patterns,
						{ regex: "^node:", message: "Page code runs in a browser: no Node built-ins." },
						{
							regex: "(^|/)(server|store)(\\.ts)?$",
							message: "Page code reaches the server through contracts only.",
						},
					],
				},
			],
		},
	},
	{
		files: ["plugins/*/test/**/*"],
		rules: {
			"@typescript-eslint/no-floating-promises": [
				"error",
				{ allowForKnownSafeCalls: [{ from: "package", name: ["describe", "it", "test"], package: "node:test" }] },
			],
		},
	},
	{
		files: ["**/*.js", "**/*.mjs"],
		extends: [tseslint.configs.disableTypeChecked],
	},
);
