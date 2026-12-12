/** wacky eslint rules. come in handy a couple times.
 *
 * disposable one probably has too many false positives tho. */

import {
	AST_NODE_TYPES,
	ESLintUtils,
	TSESTree,
} from "@typescript-eslint/utils";
import { getParserServices } from "@typescript-eslint/utils/eslint-utils";
import esquery from "esquery";
import type ESTree from "estree";
import ts from "typescript";

const EXPRESSION_NODES = [
	"Literal",
	"ArrayExpression",
	"ArrayPattern",
	"ArrowFunctionExpression",
	"AssignmentExpression",
	"AwaitExpression",
	"BinaryExpression",
	"CallExpression",
	"ChainExpression",
	"ClassExpression",
	"ConditionalExpression",
	"FunctionExpression",
	"Identifier",
	"ImportExpression",
	"JSXElement",
	"JSXFragment",
	"LiteralExpression",
	"LogicalExpression",
	"MemberExpression",
	"MetaProperty",
	"NewExpression",
	"ObjectExpression",
	"ObjectPattern",
	"SequenceExpression",
	"Super",
	"TaggedTemplateExpression",
	"TemplateLiteral",
	"ThisExpression",
	"TSAsExpression",
	"TSInstantiationExpression",
	"TSNonNullExpression",
	"TSSatisfiesExpression",
	"TSTypeAssertion",
	"UnaryExpression",
	"UpdateExpression",
	"YieldExpression",
] as const;

const DISPOSE_CALL_ALLOWLIST = new Set(["DisposableStack.use"]);
const CALL_DECLARATION_SELECTOR =
	"VariableDeclarator[init.type=\"CallExpression\"] > CallExpression";
// match escaped names directly
const DISPOSE_PROPERTY_NAME = new Set([
	"dispose",
	"[Symbol.dispose]",
	"[Symbol.asyncDispose]",
]);

function resolveSymbol(checker: ts.TypeChecker, path: string) {
	let cur: ts.Symbol | undefined;
	for (const part of path.split(".")) {
		cur = cur == null
			? checker.resolveName(part, undefined, ts.SymbolFlags.All, false)
			: cur.members?.get(part as ts.__String);
		if (!cur) return null;
	}
	return cur ?? null;
}

const createRule = ESLintUtils.RuleCreator.withoutDocs;

export const unnecessaryAssertionRule = createRule({
	create(context) {
		const services = getParserServices(context);
		const checker = services.program.getTypeChecker();
		return {
			CallExpression(node) {
				if (
					services.getSymbolAtLocation(node.callee)?.getName().match(
							/^assert([^a-z]|\b)/,
						) != null && node.arguments[0]
				) {
					const arg = node.arguments[0];
					const returnType = services.getResolvedSignature(node)
						?.getReturnType();
					const astType = EXPRESSION_NODES.find(x => x == arg.type);

					if (arg.type == astType && returnType) {
						if (
							(returnType
								?.getFlags()&(ts.TypeFlags.Undefined|ts.TypeFlags.Void)) != 0
						) {
							return;
						}

						const ty = services.getTypeAtLocation(arg);
						if (ty && checker.isTypeAssignableTo(ty, returnType)) {
							context.report({
								node,
								messageId: "remove",
								fix: fixer => {
									return fixer.replaceText(
										node,
										context.sourceCode.getText(arg),
									);
								},
							});
						}
					}
				}
			},
		};
	},
	name: "unnecessary-assertion",
	meta: {
		docs: {
			description: "Function name matching assert does not transform type",
		},
		fixable: "code",
		messages: { remove: "Remove this assertion, or make it return void" },
		type: "suggestion",
		schema: [],
	},
	defaultOptions: [],
});

export const danglingDisposableRule = createRule({
	create(context) {
		const services = getParserServices(context);
		const checker = services.program.getTypeChecker();

		const disposerSymbols = new Set(
			DISPOSE_CALL_ALLOWLIST.values().map(v => resolveSymbol(checker, v)),
		);
		const isDisposable = (node: TSESTree.Node) => {
			const type = services.getTypeAtLocation(node);
			if ((type.getFlags()&ts.TypeFlags.Object) == 0) return;
			return checker.getPropertiesOfType(type).find(x => {
				const d = checker.symbolToEntityName(
					x,
					ts.SymbolFlags.All,
					undefined,
					undefined,
				);
				const name = d && ts.isIdentifier(d) ? d.text : null;
				return name && DISPOSE_PROPERTY_NAME.has(name) ? x : null;
			});
		};

		const allRefs = new WeakSet<TSESTree.Node>();
		context.sourceCode.scopeManager?.scopes.forEach(scope =>
			scope.variables.forEach(x =>
				x.references.forEach(ref => {
					allRefs.add(ref.identifier);
				})
			)
		);

		// if node has a disposable type, whether the way its used doesn't guarantee
		// its disposed (null if unknown / not enough type info)
		const isBad = (node: TSESTree.Node) => {
			const disposeProperty = isDisposable(node);
			if (disposeProperty == null) return null;
			const astType = EXPRESSION_NODES.find(x => x == node.type);
			const contextual = node.type == astType
				? services.getContextualType(node)
				: checker.getVoidType();

			// probably a reference, not creating anything new.
			if (node.type == AST_NODE_TYPES.MemberExpression) return;

			const parent = node.parent;
			// good if calling dispose(), which could be only usage etc. here, accessing
			// is good enough
			if (
				parent?.type == AST_NODE_TYPES.MemberExpression
				&& parent.object == node
				&& services.getSymbolAtLocation(parent.property)?.escapedName
					== disposeProperty.escapedName
			) {
				return false;
			}

			if (
				parent?.type == AST_NODE_TYPES.VariableDeclaration
				&& parent.kind == "using"
			) return false;

			if (allRefs.has(node) || !contextual) {
				return;
			}

			if (parent?.type == AST_NODE_TYPES.CallExpression) {
				const sym = services.getSymbolAtLocation(parent.callee);
				if (sym && disposerSymbols.has(sym)) {
					return false;
				}
			}

			return true;
		};

		const handleDecls = (node: TSESTree.Node) => {
			const declared = context.sourceCode.scopeManager?.getDeclaredVariables(
				node,
			);
			for (const variable of declared ?? []) {
				const found = variable.defs.some(x => isDisposable(x.name) != null);
				if (!found) continue;

				const good = variable.references.some(ref =>
					isBad(ref.identifier) == false
				) || variable.defs.some(x => isBad(x.node) == false);
				if (!good) {
					context.report({ node, messageId: "varDispose" });
				}
			}
		};

		return {
			MemberExpression(node) {
				handleDecls(node);
			},
			VariableDeclaration(node) {
				const hasDisposableCall = esquery(
					node as unknown as ESTree.Node,
					CALL_DECLARATION_SELECTOR,
				).some(callNode => {
					const call = callNode as TSESTree.CallExpression;
					return call.arguments.some(v => isBad(v) == false);
				});
				if (hasDisposableCall) return;
				handleDecls(node);
			},
		};
	},
	name: "unused-disposable",
	meta: {
		docs: {
			description:
				"Disposable is used in a place where it doesn't need its dispose property",
		},
		messages: {
			varDispose: "This variable is never disposed silly goose.",
			dispose: "Dispose of this at once, fool!",
		},
		type: "problem",
		schema: [],
	},
	defaultOptions: [],
});
