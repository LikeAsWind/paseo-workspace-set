import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

it("RouterScreen calls hooks before conditional rendering returns", () => {
  const source = ts.createSourceFile("RouterScreen.tsx", readFileSync("client/RouterScreen.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "RouterScreen") as ts.FunctionDeclaration;
  let returned = false;
  for (const statement of component.body!.statements) {
    const visit = (node: ts.Node) => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node)) returned = true;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use[A-Z]/.test(node.expression.text)) {
        expect(returned, `${node.expression.text} follows a conditional return`).toBe(false);
      }
      ts.forEachChild(node, visit);
    };
    visit(statement);
  }
});
