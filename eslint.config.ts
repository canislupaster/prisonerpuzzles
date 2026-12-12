import eslintReact from "@eslint-react/eslint-plugin";
import { fixupPluginRules } from "@eslint/compat";
import pluginJs from "@eslint/js";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import jsxA11yX from "eslint-plugin-jsx-a11y-x";
import noRelativeImportPaths from "eslint-plugin-no-relative-import-paths";
import { type ConfigObject, defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";
import {
	danglingDisposableRule,
	unnecessaryAssertionRule,
} from "./eslint-rules.ts";

const preactConfig = {
	settings: { "react-x": { version: "16.0" } },
	rules: {
		"no-caller": "error",
		"no-duplicate-imports": "error",
		"no-else-return": "warn",
		"no-iterator": "error",
		"no-lonely-if": "error",
		"no-multi-str": "warn",
		"no-new-wrappers": "error",
		"no-proto": "error",
		"no-shadow": "off",
		"no-undef-init": "error",
		"no-unneeded-ternary": "error",
		"no-useless-call": "warn",
		"no-useless-computed-key": "warn",
		"no-useless-concat": "warn",
		"no-useless-constructor": "warn",
		"no-useless-rename": "warn",
		"no-var": "warn",
		strict: ["error", "never"],
		"object-shorthand": "warn",
		"prefer-arrow-callback": "warn",
		"prefer-rest-params": "warn",
		"prefer-spread": "warn",
		"prefer-template": "warn",
		quotes: ["off", "single", {
			avoidEscape: true,
			allowTemplateLiterals: true,
		}],
		radix: "warn",
		"unicode-bom": "error",
		"valid-jsdoc": "off",
	},
} as const satisfies ConfigObject;

const common = {
	plugins: {
		"no-relative-import-paths": fixupPluginRules(noRelativeImportPaths),
		local: {
			rules: {
				"unused-disposable": danglingDisposableRule,
				"unnecessary-assertion": unnecessaryAssertionRule,
			},
		} as unknown as NonNullable<ConfigObject["plugins"]>[string],
	},
	rules: {
		"local/unused-disposable": "error",
		"local/unnecessary-assertion": "error",
		"@typescript-eslint/ban-ts-comment": "off",
		"@typescript-eslint/no-unnecessary-condition": ["error", {
			allowConstantLoopConditions: "only-allowed-literals",
		}],
		"@typescript-eslint/naming-convention": [
			"error",
			{
				selector: "default",
				format: ["camelCase"],
				leadingUnderscore: "forbid",
				trailingUnderscore: "forbid",
			},
			{ selector: "import", format: ["camelCase", "PascalCase", "UPPER_CASE"] },
			{
				selector: "variable",
				modifiers: ["const", "global"],
				format: ["UPPER_CASE"],
			},
			{
				selector: "variable",
				types: ["function"],
				format: ["camelCase", "PascalCase"],
			},
			{ selector: "function", format: ["camelCase", "PascalCase"] },
			{
				selector: "parameter",
				modifiers: ["unused"],
				format: ["camelCase", "PascalCase"],
				leadingUnderscore: "allow",
				trailingUnderscore: "forbid",
			},
			{
				selector: "parameter",
				format: ["camelCase", "PascalCase"],
				leadingUnderscore: "forbid",
				trailingUnderscore: "forbid",
			},
			{
				selector: "classProperty",
				modifiers: ["static", "readonly"],
				format: ["camelCase", "UPPER_CASE"],
			},
			{
				selector: [
					"objectLiteralProperty",
					"typeProperty",
					"objectLiteralMethod",
					"typeMethod",
				],
				format: null,
			},
			{ selector: "typeLike", format: ["PascalCase"] },
			{ selector: "enumMember", format: ["UPPER_CASE"] },
		],
		"@typescript-eslint/require-await": "off",
		"@typescript-eslint/restrict-template-expressions": ["error", {
			allow: [],
			allowAny: false,
			allowArray: false,
			allowBoolean: false,
			allowNever: false,
			allowNullish: false,
			allowNumber: true,
			allowRegExp: false,
		}],
		"@typescript-eslint/strict-boolean-expressions": "error",
		"@typescript-eslint/consistent-type-imports": ["error", {
			prefer: "type-imports",
			fixStyle: "inline-type-imports",
			disallowTypeAnnotations: true,
		}],
		"@typescript-eslint/consistent-type-exports": ["error", {
			fixMixedExportsWithInlineTypeSpecifier: true,
		}],
		"@typescript-eslint/no-import-type-side-effects": "error",
		"no-useless-rename": "error",
		"no-useless-constructor": "off",
		"object-shorthand": ["error", "always"],
		"@typescript-eslint/require-array-sort-compare": "warn",
		"@typescript-eslint/no-unused-vars": ["error", {
			args: "all",
			argsIgnorePattern: "^_",
			caughtErrors: "all",
			caughtErrorsIgnorePattern: "^_",
			destructuredArrayIgnorePattern: "^_",
			varsIgnorePattern: "^_",
		}],
		"no-relative-import-paths/no-relative-import-paths": ["error", {
			allowSameFolder: true,
			prefix: "@",
		}],
		"no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }],
	},
} as const satisfies ConfigObject;

export default defineConfig([{
	ignores: [
		"dist",
		"node_modules",
		"**/*-generated.ts",
		"**/*-generated*.js",
		"**/*-generated.d.ts",
		"tests",
		"pyright/**/*.js",
	],
}, {
	files: ["client/src/**/*", "client/vite.config.ts", "shared/**/*"],
	extends: [
		pluginJs.configs.recommended,
		preactConfig,
		eslintReact.configs["recommended-type-checked"],
		jsxA11yX.configs.recommended,
		betterTailwindcss.configs["recommended-error"],
		...tseslint.configs.strictTypeChecked as ConfigObject[],
		common,
	],
	languageOptions: {
		globals: { ...globals.browser },
		parserOptions: { projectService: true },
	},
	settings: {
		...preactConfig.settings,
		"better-tailwindcss": { entryPoint: "./client/src/style.css" },
	},
	rules: {
		"@eslint-react/exhaustive-deps": ["warn", {
			additionalHooks: "^(useImmediateAction)$",
		}],
		"better-tailwindcss/enforce-consistent-line-wrapping": "off",
		"better-tailwindcss/no-unknown-classes": "off",
		"jsx-a11y-x/label-has-associated-control": ["warn", {
			assert: "either",
			controlComponents: ["Input"],
		}],
	},
}, {
	files: ["server/**/*", "shared/**/*", "tests/**/*"],
	extends: [
		pluginJs.configs.recommended,
		...tseslint.configs.strictTypeChecked,
		common,
	],
	languageOptions: {
		globals: { ...globals.node },
		parserOptions: { projectService: true },
	},
}]);
