package com.qwenmate.handler.context;

import com.google.gson.JsonArray;
import com.intellij.psi.PsiFile;
import org.junit.Test;

import java.lang.reflect.Array;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Verifies the cached reflection bridge resolves the Java PSI APIs and still
 * preserves package/import extraction without compile-time Java PSI types.
 */
public class JavaPsiReflectionTest {

    @Test
    public void bridgeResolvesJavaPsiClassesAndMethods() {
        assertTrue("Java PSI bridge should be available under the Java plugin",
                JavaPsiBridge.isAvailable());
        assertNotNull(JavaPsiBridge.FACADE_GET_INSTANCE);
        assertNotNull(JavaPsiBridge.FACADE_FIND_CLASS);
        assertNotNull(JavaPsiBridge.CLASS_GET_SUPER_CLASS);
        assertNotNull(JavaPsiBridge.CLASS_GET_FIELDS);
        assertNotNull(JavaPsiBridge.CLASS_GET_METHODS);
        assertNotNull(JavaPsiBridge.METHOD_CALL_RESOLVE_METHOD);
        assertNotNull(JavaPsiBridge.REFERENCE_EXPRESSION_GET_REFERENCE_NAME);
        assertNotNull(JavaPsiBridge.PSI_UTIL_RESOLVE_CLASS_IN_TYPE);
        assertNotNull(JavaPsiBridge.ANNOTATION_OWNER_GET_ANNOTATIONS);
        assertNotNull(JavaPsiBridge.CLASS_GET_SUPER_CLASS);
        assertNotNull(JavaPsiBridge.CLASS_GET_IMPLEMENTS_LIST_TYPES);
        assertNotNull(JavaPsiBridge.CLASS_GET_ANNOTATIONS);
        assertNotNull(JavaPsiBridge.CLASS_GET_QUALIFIED_NAME);
        assertNotNull(JavaPsiBridge.MODIFIER_OWNER_GET_MODIFIER_LIST);
        assertNotNull(JavaPsiBridge.MODIFIER_OWNER_HAS_MODIFIER_PROPERTY);
        assertNotNull(JavaPsiBridge.ANNOTATION_GET_QUALIFIED_NAME);
        assertNotNull(JavaPsiBridge.METHOD_GET_PARAMETER_LIST);
        assertNotNull(JavaPsiBridge.METHOD_IS_CONSTRUCTOR);
        assertNotNull(JavaPsiBridge.MEMBER_GET_CONTAINING_CLASS);
        assertNotNull(JavaPsiBridge.PARAMETER_LIST_GET_PARAMETERS);
        assertNotNull(JavaPsiBridge.VARIABLE_GET_TYPE);
        assertNotNull(JavaPsiBridge.EXPRESSION_GET_TYPE);
        assertNotNull(JavaPsiBridge.TYPE_GET_PRESENTABLE_TEXT);
        assertNotNull(JavaPsiBridge.TYPE_GET_CANONICAL_TEXT);
        assertNotNull(JavaPsiBridge.REFERENCE_EXPRESSION_GET_QUALIFIER);
        assertNotNull(JavaPsiBridge.JAVA_FILE_GET_PACKAGE_NAME);
        assertNotNull(JavaPsiBridge.JAVA_FILE_GET_IMPORT_LIST);
        assertNotNull(JavaPsiBridge.IMPORT_LIST_GET_IMPORT_STATEMENTS);
        assertNotNull(JavaPsiBridge.IMPORT_STATEMENT_GET_QUALIFIED_NAME);
    }

    @Test
    public void pythonBridgeResolvesWhenPythonPluginIsOnClasspath() {
        if (PythonPsiBridge.PY_FILE == null) {
            return;
        }
        assertNotNull(PythonPsiBridge.FUNCTION_GET_STATEMENT_LIST);
        assertNotNull(PythonPsiBridge.FUNCTION_GET_PARAMETER_LIST);
        assertNotNull(PythonPsiBridge.STATEMENT_LIST_GET_STATEMENTS);
        assertNotNull(PythonPsiBridge.EXPRESSION_STATEMENT_GET_EXPRESSION);
        assertNotNull(PythonPsiBridge.PARAMETER_LIST_GET_PARAMETERS);
        assertNotNull(PythonPsiBridge.PARAMETER_GET_NAME);
        assertNotNull(PythonPsiBridge.CLASS_GET_SUPER_CLASS_EXPRESSIONS);
    }

    @Test
    public void extractsPackageNameAndImportsThroughCachedReflectionHandles() throws Exception {
        Class<?> javaFileClass = Class.forName("com.intellij.psi.PsiJavaFile");
        Class<?> importListClass = Class.forName("com.intellij.psi.PsiImportList");
        Class<?> importStatementClass = Class.forName("com.intellij.psi.PsiImportStatement");

        Object importStatement = Proxy.newProxyInstance(
                javaFileClass.getClassLoader(),
                new Class<?>[]{importStatementClass},
                (proxy, method, args) -> {
                    if ("getQualifiedName".equals(method.getName())) {
                        return "java.util.List";
                    }
                    return defaultValue(method.getReturnType());
                });
        Object statements = Array.newInstance(importStatementClass, 1);
        Array.set(statements, 0, importStatement);

        Object importList = Proxy.newProxyInstance(
                javaFileClass.getClassLoader(),
                new Class<?>[]{importListClass},
                (proxy, method, args) -> {
                    if ("getImportStatements".equals(method.getName())) {
                        return statements;
                    }
                    return defaultValue(method.getReturnType());
                });

        Object javaFile = Proxy.newProxyInstance(
                javaFileClass.getClassLoader(),
                new Class<?>[]{javaFileClass},
                (proxy, method, args) -> switch (method.getName()) {
                    case "getPackageName" -> "com.example.service";
                    case "getImportList" -> importList;
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> 1;
                    case "toString" -> "javaFile";
                    default -> defaultValue(method.getReturnType());
                });

        Method getPackageName = JavaContextCollector.class.getDeclaredMethod(
                "getPackageName", PsiFile.class);
        getPackageName.setAccessible(true);
        assertEquals("com.example.service", getPackageName.invoke(null, javaFile));

        Method getImports = JavaContextCollector.class.getDeclaredMethod(
                "getImports", PsiFile.class);
        getImports.setAccessible(true);
        JsonArray imports = (JsonArray) getImports.invoke(null, javaFile);
        assertEquals(1, imports.size());
        assertEquals("java.util.List", imports.get(0).getAsString());
    }

    private static Object defaultValue(Class<?> returnType) {
        if (!returnType.isPrimitive()) {
            return null;
        }
        if (boolean.class.equals(returnType)) {
            return false;
        }
        if (int.class.equals(returnType)) {
            return 0;
        }
        if (long.class.equals(returnType)) {
            return 0L;
        }
        if (double.class.equals(returnType)) {
            return 0D;
        }
        if (float.class.equals(returnType)) {
            return 0F;
        }
        if (short.class.equals(returnType)) {
            return (short) 0;
        }
        if (byte.class.equals(returnType)) {
            return (byte) 0;
        }
        if (char.class.equals(returnType)) {
            return (char) 0;
        }
        return null;
    }
}
