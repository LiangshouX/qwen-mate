package com.qwenmate.handler.context;

import com.intellij.openapi.project.Project;
import com.intellij.psi.PsiElement;
import com.intellij.psi.search.GlobalSearchScope;
import com.intellij.psi.util.PsiTreeUtil;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;

/**
 * Cached reflection bridge for Java-plugin-only PSI classes.
 *
 * <p>Only class names are referenced as strings so this class (and its callers)
 * compile and verify without {@code com.intellij.java} in the constant pool.
 * All lookups happen once during class initialization.</p>
 */
public final class JavaPsiBridge {

    public static final Class<?> PSI_CLASS = loadClass("com.intellij.psi.PsiClass");
    public static final Class<?> PSI_METHOD = loadClass("com.intellij.psi.PsiMethod");
    public static final Class<?> PSI_FIELD = loadClass("com.intellij.psi.PsiField");
    public static final Class<?> PSI_TYPE = loadClass("com.intellij.psi.PsiType");
    public static final Class<?> PSI_PARAMETER_LIST = loadClass("com.intellij.psi.PsiParameterList");
    public static final Class<?> PSI_ANNOTATION = loadClass("com.intellij.psi.PsiAnnotation");
    public static final Class<?> PSI_JAVA_FILE = loadClass("com.intellij.psi.PsiJavaFile");
    public static final Class<?> PSI_IMPORT_LIST = loadClass("com.intellij.psi.PsiImportList");
    public static final Class<?> PSI_IMPORT_STATEMENT = loadClass("com.intellij.psi.PsiImportStatement");
    public static final Class<?> PSI_METHOD_CALL_EXPRESSION = loadClass("com.intellij.psi.PsiMethodCallExpression");
    public static final Class<?> PSI_REFERENCE_EXPRESSION = loadClass("com.intellij.psi.PsiReferenceExpression");
    public static final Class<?> PSI_MODIFIER_LIST_OWNER = loadClass("com.intellij.psi.PsiModifierListOwner");
    public static final Class<?> PSI_ANNOTATION_OWNER = loadClass("com.intellij.psi.PsiAnnotationOwner");
    public static final Class<?> PSI_MEMBER = loadClass("com.intellij.psi.PsiMember");
    public static final Class<?> PSI_VARIABLE = loadClass("com.intellij.psi.PsiVariable");
    public static final Class<?> PSI_CODE_BLOCK = loadClass("com.intellij.psi.PsiCodeBlock");
    public static final Class<?> PSI_EXPRESSION = loadClass("com.intellij.psi.PsiExpression");

    private static final Class<?> JAVA_PSI_FACADE = loadClass("com.intellij.psi.JavaPsiFacade");
    private static final Class<?> PSI_UTIL = loadClass("com.intellij.psi.util.PsiUtil");

    public static final Method FACADE_GET_INSTANCE = method(JAVA_PSI_FACADE, "getInstance", Project.class);
    public static final Method FACADE_FIND_CLASS = method(JAVA_PSI_FACADE, "findClass",
            String.class, GlobalSearchScope.class);
    public static final Method PSI_UTIL_RESOLVE_CLASS_IN_TYPE = method(PSI_UTIL, "resolveClassInType",
            PSI_TYPE);

    public static final Method JAVA_FILE_GET_PACKAGE_NAME = method(PSI_JAVA_FILE, "getPackageName");
    public static final Method JAVA_FILE_GET_IMPORT_LIST = method(PSI_JAVA_FILE, "getImportList");
    public static final Method IMPORT_LIST_GET_IMPORT_STATEMENTS = method(PSI_IMPORT_LIST, "getImportStatements");
    public static final Method IMPORT_STATEMENT_GET_QUALIFIED_NAME = method(PSI_IMPORT_STATEMENT, "getQualifiedName");

    public static final Method CLASS_GET_SUPER_CLASS = method(PSI_CLASS, "getSuperClass");
    public static final Method CLASS_GET_IMPLEMENTS_LIST_TYPES = method(PSI_CLASS, "getImplementsListTypes");
    public static final Method CLASS_GET_FIELDS = method(PSI_CLASS, "getFields");
    public static final Method CLASS_GET_ANNOTATIONS = method(PSI_CLASS, "getAnnotations");
    public static final Method CLASS_GET_METHODS = method(PSI_CLASS, "getMethods");
    public static final Method CLASS_GET_QUALIFIED_NAME = method(PSI_CLASS, "getQualifiedName");

    public static final Method MODIFIER_OWNER_GET_MODIFIER_LIST = method(PSI_MODIFIER_LIST_OWNER, "getModifierList");
    public static final Method MODIFIER_OWNER_HAS_MODIFIER_PROPERTY = method(PSI_MODIFIER_LIST_OWNER,
            "hasModifierProperty", String.class);
    public static final Method ANNOTATION_OWNER_GET_ANNOTATIONS = method(PSI_ANNOTATION_OWNER, "getAnnotations");
    public static final Method ANNOTATION_GET_QUALIFIED_NAME = method(PSI_ANNOTATION, "getQualifiedName");

    public static final Method METHOD_GET_PARAMETER_LIST = method(PSI_METHOD, "getParameterList");
    public static final Method METHOD_IS_CONSTRUCTOR = method(PSI_METHOD, "isConstructor");
    public static final Method MEMBER_GET_CONTAINING_CLASS = method(PSI_MEMBER, "getContainingClass");
    public static final Method METHOD_CALL_RESOLVE_METHOD = method(PSI_METHOD_CALL_EXPRESSION, "resolveMethod");
    public static final Method PARAMETER_LIST_GET_PARAMETERS = method(PSI_PARAMETER_LIST, "getParameters");
    public static final Method VARIABLE_GET_TYPE = method(PSI_VARIABLE, "getType");
    public static final Method EXPRESSION_GET_TYPE = method(PSI_EXPRESSION, "getType");
    public static final Method TYPE_GET_PRESENTABLE_TEXT = method(PSI_TYPE, "getPresentableText");
    public static final Method TYPE_GET_CANONICAL_TEXT = method(PSI_TYPE, "getCanonicalText");
    public static final Method REFERENCE_EXPRESSION_GET_REFERENCE_NAME = method(PSI_REFERENCE_EXPRESSION,
            "getReferenceName");
    public static final Method REFERENCE_EXPRESSION_GET_QUALIFIER = method(PSI_REFERENCE_EXPRESSION,
            "getQualifierExpression");

    private JavaPsiBridge() {
    }

    private static Class<?> loadClass(String name) {
        try {
            return Class.forName(name);
        } catch (Throwable t) {
            return null;
        }
    }

    private static Method method(Class<?> owner, String name, Class<?>... parameterTypes) {
        if (owner == null) {
            return null;
        }
        try {
            return owner.getMethod(name, parameterTypes);
        } catch (Throwable t) {
            return null;
        }
    }

    public static boolean isAvailable() {
        return PSI_CLASS != null && PSI_METHOD != null && JAVA_PSI_FACADE != null && PSI_UTIL != null;
    }

    public static boolean isInstance(Object value, Class<?> type) {
        return type != null && type.isInstance(value);
    }

    public static Object invoke(Object target, Method method, Object... args) {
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
            throw new IllegalStateException("Java PSI reflection call failed: "
                    + method.getName() + ": " + cause.getMessage(), cause);
        }
    }

    public static String invokeString(Object target, Method method, Object... args) {
        Object value = invoke(target, method, args);
        return value instanceof String ? (String) value : null;
    }

    public static boolean invokeBoolean(Object target, Method method, Object... args) {
        Object value = invoke(target, method, args);
        return Boolean.TRUE.equals(value);
    }

    public static Object[] invokeArray(Object target, Method method, Object... args) {
        Object value = invoke(target, method, args);
        return value instanceof Object[] ? (Object[]) value : new Object[0];
    }

    public static Object findJavaClass(Project project, String fqcn, GlobalSearchScope scope) {
        Object facade = invoke(null, FACADE_GET_INSTANCE, project);
        if (facade == null) {
            return null;
        }
        return invoke(facade, FACADE_FIND_CLASS, fqcn, scope);
    }

    public static PsiElement parentOfType(PsiElement element, Class<?> type) {
        if (element == null || type == null) {
            return null;
        }
        return castToPsiElement(PsiTreeUtil.getParentOfType(element, asPsiElementClass(type)));
    }

    public static Collection<PsiElement> childrenOfType(PsiElement scope, Class<?> type) {
        if (scope == null || type == null) {
            return Collections.emptyList();
        }
        Collection<? extends PsiElement> result =
                PsiTreeUtil.findChildrenOfType(scope, asPsiElementClass(type));
        if (result == null || result.isEmpty()) {
            return Collections.emptyList();
        }
        return new ArrayList<>(result);
    }

    public static PsiElement castToPsiElement(Object value) {
        return value instanceof PsiElement ? (PsiElement) value : null;
    }

    @SuppressWarnings("unchecked")
    private static <T extends PsiElement> Class<T> asPsiElementClass(Class<?> type) {
        return (Class<T>) type;
    }
}
