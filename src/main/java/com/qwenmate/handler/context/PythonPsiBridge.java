package com.qwenmate.handler.context;

import com.intellij.psi.PsiElement;
import com.intellij.psi.util.PsiTreeUtil;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;

/**
 * Cached reflection bridge for the optional Python PSI plugin. Keeps
 * {@code com.jetbrains.python.*} out of this plugin's constant pool.
 */
final class PythonPsiBridge {

    static final Class<?> PY_FILE = loadClass("com.jetbrains.python.psi.PyFile");
    static final Class<?> PY_FUNCTION = loadClass("com.jetbrains.python.psi.PyFunction");
    static final Class<?> PY_CLASS = loadClass("com.jetbrains.python.psi.PyClass");
    static final Class<?> PY_STATEMENT_LIST = loadClass("com.jetbrains.python.psi.PyStatementList");
    static final Class<?> PY_EXPRESSION_STATEMENT = loadClass("com.jetbrains.python.psi.PyExpressionStatement");
    static final Class<?> PY_STRING_LITERAL_EXPRESSION =
            loadClass("com.jetbrains.python.psi.PyStringLiteralExpression");
    static final Class<?> PY_PARAMETER_LIST = loadClass("com.jetbrains.python.psi.PyParameterList");
    static final Class<?> PY_PARAMETER = loadClass("com.jetbrains.python.psi.PyParameter");
    static final Class<?> PY_IMPORT_STATEMENT = loadClass("com.jetbrains.python.psi.PyImportStatement");
    static final Class<?> PY_FROM_IMPORT_STATEMENT = loadClass("com.jetbrains.python.psi.PyFromImportStatement");

    static final Method FUNCTION_GET_STATEMENT_LIST = method(PY_FUNCTION, "getStatementList");
    static final Method FUNCTION_GET_PARAMETER_LIST = method(PY_FUNCTION, "getParameterList");
    static final Method STATEMENT_LIST_GET_STATEMENTS = method(PY_STATEMENT_LIST, "getStatements");
    static final Method EXPRESSION_STATEMENT_GET_EXPRESSION = method(PY_EXPRESSION_STATEMENT, "getExpression");
    static final Method PARAMETER_LIST_GET_PARAMETERS = method(PY_PARAMETER_LIST, "getParameters");
    static final Method PARAMETER_GET_NAME = method(PY_PARAMETER, "getName");
    static final Method CLASS_GET_SUPER_CLASS_EXPRESSIONS = method(PY_CLASS, "getSuperClassExpressions");

    private PythonPsiBridge() {
    }

    private static Class<?> loadClass(String name) {
        try {
            return Class.forName(name);
        } catch (Throwable t) {
            return null;
        }
    }

    private static Method method(Class<?> owner, String name) {
        if (owner == null) {
            return null;
        }
        try {
            return owner.getMethod(name);
        } catch (Throwable t) {
            return null;
        }
    }

    static boolean isPythonFile(Object value) {
        return PY_FILE != null && PY_FILE.isInstance(value);
    }

    static boolean isInstance(Object value, Class<?> type) {
        return type != null && type.isInstance(value);
    }

    static Object invoke(Object target, Method method, Object... args) {
        if (method == null) {
            return null;
        }
        if (target == null && !Modifier.isStatic(method.getModifiers())) {
            return null;
        }
        try {
            return method.invoke(target, args);
        } catch (IllegalAccessException | InvocationTargetException e) {
            Throwable cause = e instanceof InvocationTargetException && e.getCause() != null
                    ? e.getCause()
                    : e;
            throw new IllegalStateException("Python PSI reflection call failed: "
                    + method.getName() + ": " + cause.getMessage(), cause);
        }
    }

    static Object[] invokeArray(Object target, Method method) {
        Object value = invoke(target, method);
        return value instanceof Object[] ? (Object[]) value : new Object[0];
    }

    static String invokeString(Object target, Method method) {
        Object value = invoke(target, method);
        return value instanceof String ? (String) value : null;
    }

    static PsiElement parentOfType(PsiElement element, Class<?> type) {
        if (element == null || type == null) {
            return null;
        }
        Object parent = PsiTreeUtil.getParentOfType(element, asPsiType(type));
        return parent instanceof PsiElement ? (PsiElement) parent : null;
    }

    static Object[] findChildrenOfType(PsiElement scope, Class<?> type) {
        if (scope == null || type == null) {
            return new Object[0];
        }
        return PsiTreeUtil.findChildrenOfType(scope, asPsiType(type)).toArray();
    }

    @SuppressWarnings("unchecked")
    private static <T extends PsiElement> Class<T> asPsiType(Class<?> type) {
        return (Class<T>) type;
    }
}
