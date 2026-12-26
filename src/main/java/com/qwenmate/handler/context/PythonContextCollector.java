package com.qwenmate.handler.context;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.intellij.openapi.editor.Document;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.project.Project;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiFile;
import com.intellij.psi.PsiNameIdentifierOwner;
import com.intellij.psi.PsiNamedElement;

/**
 * Python-specific context collection.
 * This class is only loaded when com.intellij.modules.python is available.
 * Python PSI types are accessed through {@link PythonPsiBridge} reflection
 * handles so the compiled class contains no cross-plugin constant-pool refs.
 */
public class PythonContextCollector {

    public static void collectPythonContext(
            JsonObject semanticData,
            Editor editor,
            Project project,
            PsiFile psiFile,
            Document document) {

        if (!PythonPsiBridge.isPythonFile(psiFile)) {
            return;
        }

        int offset = editor.getCaretModel().getOffset();

        // 1. Current Scope (Function/Class)
        try {
            JsonObject scopeInfo = getCurrentScope(psiFile, offset);
            if (scopeInfo != null && scopeInfo.size() > 0) {
                semanticData.add("scope", scopeInfo);
            }
        } catch (Exception e) {
            // ignore - optional context collection
        }

        // 2. Imports
        try {
            JsonArray imports = getImports(psiFile);
            if (imports.size() > 0) {
                semanticData.add("imports", imports);
            }
        } catch (Exception e) {
            // ignore - optional context collection
        }
    }

    private static JsonObject getCurrentScope(PsiFile psiFile, int offset) {
        JsonObject scope = new JsonObject();
        PsiElement element = psiFile.findElementAt(offset);
        if (element == null) {
            return null;
        }

        PsiElement pyFunction = PythonPsiBridge.parentOfType(element, PythonPsiBridge.PY_FUNCTION);
        PsiElement pyClass = PythonPsiBridge.parentOfType(element, PythonPsiBridge.PY_CLASS);

        if (pyFunction != null) {
            // Use stable PsiNamedElement/PsiNameIdentifierOwner interfaces
            // to avoid experimental API warnings from PyAstFunction
            if (pyFunction instanceof PsiNamedElement) {
                String funcName = ((PsiNamedElement) pyFunction).getName();
                if (funcName != null) {
                    scope.addProperty("function", funcName);
                }
            } else if (pyFunction instanceof PsiNameIdentifierOwner) {
                PsiElement nameId = ((PsiNameIdentifierOwner) pyFunction).getNameIdentifier();
                if (nameId != null) {
                    scope.addProperty("function", nameId.getText());
                }
            }

            // Extract docstring via PSI tree traversal to avoid experimental API
            try {
                Object statementList = PythonPsiBridge.invoke(
                        pyFunction, PythonPsiBridge.FUNCTION_GET_STATEMENT_LIST);
                if (statementList != null) {
                    Object[] statements = PythonPsiBridge.invokeArray(
                            statementList, PythonPsiBridge.STATEMENT_LIST_GET_STATEMENTS);
                    if (statements.length > 0
                            && PythonPsiBridge.isInstance(statements[0], PythonPsiBridge.PY_EXPRESSION_STATEMENT)) {
                        Object expr = PythonPsiBridge.invoke(
                                statements[0], PythonPsiBridge.EXPRESSION_STATEMENT_GET_EXPRESSION);
                        if (PythonPsiBridge.isInstance(expr, PythonPsiBridge.PY_STRING_LITERAL_EXPRESSION)
                                && expr instanceof PsiElement) {
                            String docString = extractStringLiteralText((PsiElement) expr);
                            if (docString != null) {
                                scope.addProperty("docstring", docString);
                            }
                        }
                    }
                }
            } catch (Exception e) {
                // ignore - docstring is optional
            }

            // Args
            try {
                JsonArray args = new JsonArray();
                Object parameterList = PythonPsiBridge.invoke(
                        pyFunction, PythonPsiBridge.FUNCTION_GET_PARAMETER_LIST);
                Object[] params = PythonPsiBridge.invokeArray(
                        parameterList, PythonPsiBridge.PARAMETER_LIST_GET_PARAMETERS);
                for (Object param : params) {
                    String paramName = PythonPsiBridge.invokeString(
                            param, PythonPsiBridge.PARAMETER_GET_NAME);
                    if (paramName != null) {
                        args.add(paramName);
                    }
                }
                scope.add("args", args);
            } catch (Exception e) {
                // ignore - args extraction may fail with experimental API
            }
        }

        if (pyClass != null) {
            // Use stable PsiNamedElement/PsiNameIdentifierOwner interfaces
            // to avoid experimental API warnings from PyAstClass
            if (pyClass instanceof PsiNamedElement) {
                String className = ((PsiNamedElement) pyClass).getName();
                if (className != null) {
                    scope.addProperty("class", className);
                }
            } else if (pyClass instanceof PsiNameIdentifierOwner) {
                PsiElement nameId = ((PsiNameIdentifierOwner) pyClass).getNameIdentifier();
                if (nameId != null) {
                    scope.addProperty("class", nameId.getText());
                }
            }

            // Parent classes
            JsonArray parents = new JsonArray();
            for (Object parent : PythonPsiBridge.invokeArray(
                    pyClass, PythonPsiBridge.CLASS_GET_SUPER_CLASS_EXPRESSIONS)) {
                if (parent instanceof PsiElement) {
                    parents.add(((PsiElement) parent).getText());
                }
            }
            if (parents.size() > 0) {
                scope.add("superClasses", parents);
            }
        }

        return scope.size() > 0 ? scope : null;
    }

    private static String extractStringLiteralText(PsiElement expression) {
        // Both PyAstStringElement#getContent() (experimental) and getStringValue()
        // (Marketplace-flagged) are off limits, and the verifier cannot resolve Python
        // APIs locally (IU bundles no Python plugin). Derive the value from the stable
        // PsiElement#getText() and strip the Python string prefix/quotes manually.
        String raw = expression.getText();
        if (raw == null) {
            return null;
        }
        String content = stripPythonStringLiteral(raw.trim());
        return content.isEmpty() ? null : content;
    }

    /**
     * Strip an optional Python string prefix (r/b/f/u and combinations) and the
     * surrounding single or triple quotes from a string literal's raw source text.
     */
    private static String stripPythonStringLiteral(String text) {
        int start = 0;
        while (start < text.length() && "rbfuRBFU".indexOf(text.charAt(start)) >= 0) {
            start++;
        }
        String body = text.substring(start);
        for (String quote : new String[] {"\"\"\"", "'''", "\"", "'"}) {
            int len = quote.length();
            if (body.length() >= 2 * len && body.startsWith(quote) && body.endsWith(quote)) {
                return body.substring(len, body.length() - len);
            }
        }
        return body;
    }

    private static JsonArray getImports(PsiFile pyFile) {
        JsonArray imports = new JsonArray();

        for (Object imp : PythonPsiBridge.findChildrenOfType(pyFile, PythonPsiBridge.PY_IMPORT_STATEMENT)) {
            if (imp instanceof PsiElement) {
                imports.add(((PsiElement) imp).getText());
            }
        }

        for (Object imp : PythonPsiBridge.findChildrenOfType(pyFile, PythonPsiBridge.PY_FROM_IMPORT_STATEMENT)) {
            if (imp instanceof PsiElement) {
                imports.add(((PsiElement) imp).getText());
            }
        }

        return imports;
    }
}
